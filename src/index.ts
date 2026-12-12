/**
 * 参考了谁：corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照；dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dsh-connect-doubao（MIT, Wahwayhale）——路由护栏旁证
 * 参考了什么：宿主插件入口的 registerAdapter / registerConfigurableProviders / registerModelDiscovery / ctx.effect 释放链，
 *             经 ctx.inject(["webServer"]) 注册回环目录/状态/保存路由的装配顺序，以及 adapter handle 的 replace 发布 llm/adapters-updated 的做法
 * 改动了什么：0.3.0起删除本机 DuMate 回环代理与独立网关两套连接，只保留云端账号池：账号明文 Cookie 落盘插件设置文件（mode 0600）、
 *             自动向 DuMate 云端换发模型 token；账号页通过 LOGIN_ROUTE 弹浏览器完成百度账号登录后自动抓 Cookie 入池，
 *             失败可回退手动粘贴 Cookie；调度模式（手动选号/自动轮询）与活跃账号由账号页即时写入；
 *             目录恒为云端 model-text 单模型；保存路由仍只持久化启用清单、逐模型预算与账号刷新频率；
 *             回环 Origin + 写专用头护栏不变，任何路由响应都不含 Cookie/token。
 */
import z from "@deepseek-ai/schemastery";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  PLUGIN_ID, PLUGIN_NAME, CORDIS_ROW_ID, DUMATE_PROVIDER,
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, DRAW_ROUTE, LOGIN_ROUTE, POINTS_ROUTE,
  CLOUD_GATEWAY_BASE_URL, CLOUD_MODEL, type CatalogSource, type CloudCatalogResult,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNT_REFRESH_OPTIONS, DEFAULT_ACCOUNT_REFRESH, ACCOUNTS_FIELD,
  SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD,
  AUTO_MODEL_FIELD, levelsOf, roundPoints,
  type AutoLevels, type DumateModel, type DumateCatalogSnapshot,
  type CloudAccount, type CloudAccountPublic, type CloudLoginState,
  type CloudConnectionSnapshot, type ScheduleMode, type PointsSnapshot,
} from "./contract";
import { parseCloudModels, parseUpstreamConfig, summariseCatalog, toDiscoveredModels } from "./catalog";
import { normaliseContextBudgets, strictContextBudgets } from "./context-budget";
import { DumateAdapter, type AttachmentImageReader } from "./provider";
import { LOOPBACK_HOSTS } from "./connection";
import {
  readStoredSettings, patchStoredSettings, settingsFilePath,
  normaliseAccountCookie, normaliseScheduleMode, normaliseAutoLevels, bdussTail, MAX_ACCOUNTS,
} from "./settings-store";
import { createCloudTokenPool, type WebUserInfo } from "./web-session";
import { readPoints, readPointsSummary, checkIn, draw, type PointsSummary } from "./points-api";
import { readPointsCache, writePointsCache } from "./points-cache";
import { createCheckInFlow, createDrawFlow, startDailyCheckIn, startDailyDraw } from "./points-service";
import { createLoginManager, idleLoginState, hasDisplay } from "./login-service";

/** 宿主面按本机已安装 SDK 声明建模；registerAdapter 返回的句柄可 replace 以发布 adapters-updated。 */
interface AdapterHandle {
  (): void;
  replace?: (providers: string[]) => void;
}

interface LlmLike {
  registerAdapter(providers: string[], adapter: DumateAdapter): AdapterHandle;
  registerConfigurableProviders(entries: readonly {
    provider: string; displayName: string; settingsNs: string;
    settingsPath: readonly string[]; declared: boolean;
  }[]): () => void;
  registerModelDiscovery(
    settingsNs: string,
    discover: (request: { provider?: string }, signal?: AbortSignal) => Promise<readonly unknown[]>
  ): () => void;
}

interface WebServerLike {
  register(route: {
    kind: "exact" | "prefix";
    path: string;
    handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;
  }): () => void;
}

interface HostContext {
  llm: LlmLike;
  webServer?: WebServerLike;
  effect(execute: () => () => void, label?: string): unknown;
  inject(deps: string[], callback: (ctx: HostContext) => void): unknown;
  on?(event: string, listener: (value: unknown) => void): unknown;
  /**
   * 缺省服务安全读取。attachments 只在 mm 档需要（把 image 块解成 base64 上行），
   * 未安装时返回 undefined，图片降级为占位文本而不是让整条请求失败。
   */
  get?(name: string): unknown;
  /** Loader 条目 id 刻意不参与 settingsNs：Cordis 行 id 恒为独立的 CORDIS_ROW_ID。 */
  logger?: { error(...args: unknown[]): void; warn(...args: unknown[]): void };
}

export const name = PLUGIN_ID;
export const inject = ["llm"];

/** Cordis 会对此调用 .validate()；字段标记为 volatile，缺省即「尚未配置」。 */
// 显式注解，避免 rolldown-plugin-dts 生成声明时把推断类型落到 pnpm 深层的 cosmokit 路径（TS2742）。
export const Config: ReturnType<typeof z.object> = z.object({
  [ENABLED_MODEL_IDS_FIELD]: z.array(z.string()).default([]).volatile()
    .description("Enabled DuMate model ids. An explicitly saved empty selection offers no models."),
  [CONTEXT_BUDGETS_FIELD]: z.dict(z.number().step(1).min(1)).default({}).volatile()
    .description("Per-model local DSH context budget. Absent means the default 200K tier; the model's native maximum is the only alternative."),
  [ACCOUNT_REFRESH_FIELD]: z.number().step(1).min(0).default(DEFAULT_ACCOUNT_REFRESH).volatile()
    .description("Account pool refresh interval in seconds; zero disables polling."),
});

function json(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  res.end(body);
}

function loopbackHostHeader(req: IncomingMessage): boolean {
  const host = req.headers.host;
  if (typeof host !== "string" || host.trim() === "") return false;
  try {
    return LOOPBACK_HOSTS.has(new URL("http://" + host).hostname);
  } catch {
    return false;
  }
}

function loopbackOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (typeof origin !== "string" || origin.trim() === "") return true;
  try {
    return LOOPBACK_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/** 与参照实现同口径的回环护栏：Host、Origin、跨站标记，写操作另需专用头。 */
function guard(req: IncomingMessage, res: ServerResponse, write: boolean): boolean {
  if (!loopbackHostHeader(req)) {
    json(res, 403, { error: "host-not-loopback" });
    return false;
  }
  if (req.headers["sec-fetch-site"] === "cross-site") {
    json(res, 403, { error: "origin-not-trusted" });
    return false;
  }
  if (!loopbackOrigin(req)) {
    json(res, 403, { error: "origin-not-trusted" });
    return false;
  }
  if (write && req.headers["x-dsh-dumate-write"] === undefined) {
    json(res, 403, { error: "missing-write-header" });
    return false;
  }
  return true;
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 131072) throw new Error("body too large");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export interface ApplyOptions {
  /** 仅供测试与自托管时覆盖默认 ~/.dsh 设置文件路径，避免测试写入真实宿主目录。 */
  settingsFile?: string;
}

export function apply(ctx: HostContext, config: unknown = {}, options: ApplyOptions = {}): void {
  // 独立的 Cordis 行 id：绝不从 Loader 条目 id 或其它插件名派生。
  const settingsNs = CORDIS_ROW_ID;
  const storePath = options.settingsFile ?? settingsFilePath();

  // 文件优先于 Loader 传入的配置：它是唯一可落盘的副本。
  const stored = readStoredSettings(storePath);
  let accounts: CloudAccount[] = [...(stored.accounts ?? [])];
  let scheduleMode: ScheduleMode = stored.scheduleMode ?? "manual";
  let activeAccountId: string | null = stored.activeAccountId ?? null;
  const supplied = (config as Record<string, unknown> | null) ?? {};
  let enabledIds: readonly string[] = stored.enabledModelIds ?? [];
  let contextBudgets: Readonly<Record<string, number>> | undefined = stored.contextBudgets;
  let autoLevels: AutoLevels = levelsOf(stored.autoLevels);
  if (contextBudgets === undefined) {
    contextBudgets = normaliseContextBudgets(supplied[CONTEXT_BUDGETS_FIELD]);
  }
  let accountRefresh: number = stored.accountRefreshSeconds
    ?? (typeof supplied[ACCOUNT_REFRESH_FIELD] === "number"
      ? supplied[ACCOUNT_REFRESH_FIELD] as number
      : DEFAULT_ACCOUNT_REFRESH);
  if (!(ACCOUNT_REFRESH_OPTIONS as readonly number[]).includes(accountRefresh)) {
    accountRefresh = DEFAULT_ACCOUNT_REFRESH;
  }

  const pool = createCloudTokenPool();
  // 签到与抽奖各自独立的持久化目录与流程，互不读写对方状态。
  const checkInFlow = createCheckInFlow(storePath + ".checkins", checkIn);
  const drawFlow = createDrawFlow(storePath + ".draws", draw);
  // 积分是派生缓存：单独落盘，避免刷新频率改动时重写含 Cookie 的设置文件。
  const pointsCacheFile = storePath + ".points.json";
  let pointsCache: Record<string, PointsSnapshot> = readPointsCache(pointsCacheFile);
  const cloudModels = parseUpstreamConfig({ models: [{ id: CLOUD_MODEL }] });
  let loginState: CloudLoginState = idleLoginState();
  let rotationCursor = 0;

  /** 账号池落盘：Cookie 只进设置文件（mode 0600），任何响应都不回显。 */
  const persistAccounts = (): void => {
    try {
      patchStoredSettings({
        accounts,
        scheduleMode,
        activeAccountId: activeAccountId ?? undefined,
      }, storePath);
    } catch {
      // 落盘失败不影响本次内存中的账号池。
    }
  };

  const persistPointsCache = (): void => {
    try { writePointsCache(pointsCacheFile, pointsCache); }
    catch { /* 派生缓存写失败不阻断积分查询或返回。 */ }
  };

  /** 落盘即取整：内存与磁盘同口径，展示层不再二次换算；未知余额不落盘（null 不是 0）。 */
  const snapshotOf = (summary: PointsSummary): PointsSnapshot | null => summary.balance === null ? null : {
    balance: roundPoints(summary.balance),
    expiring: summary.expiring === null ? null : { ...summary.expiring, amount: roundPoints(summary.expiring.amount) },
    updatedAt: Date.now(),
  };

  const rememberPoints = (id: string, summary: PointsSummary): void => {
    const snapshot = snapshotOf(summary);
    if (snapshot === null) return;
    pointsCache = { ...pointsCache, [id]: snapshot };
    persistPointsCache();
  };

  const forgetPoints = (id: string): void => {
    if (pointsCache[id] === undefined) return;
    const next = { ...pointsCache };
    delete next[id];
    pointsCache = next;
    persistPointsCache();
  };

  let pointsRefreshInFlight: Promise<void> | null = null;

  /** 按账号刷新频率并发刷新已启用账号的余额与最近到期积分；单个失败保留旧值。 */
  const refreshPoints = (): Promise<void> => {
    if (pointsRefreshInFlight !== null) return pointsRefreshInFlight;
    const pending = (async () => {
      const enabled = accounts.filter((account) => account.enabled);
      const updates = await Promise.all(enabled.map(async (account): Promise<readonly [string, PointsSummary] | null> => {
        try { return [account.id, await readPointsSummary(account)] as const; }
        catch { return null; }
      }));
      let next = pointsCache;
      let changed = false;
      for (const update of updates) {
        const snapshot = update === null ? null : snapshotOf(update[1]);
        if (update === null || snapshot === null) continue;
        next = { ...next, [update[0]]: snapshot };
        changed = true;
      }
      if (!changed) return;
      pointsCache = next;
      persistPointsCache();
    })().finally(() => { pointsRefreshInFlight = null; });
    pointsRefreshInFlight = pending;
    return pending;
  };

  let pointsTimer: ReturnType<typeof setInterval> | null = null;
  const schedulePointsRefresh = (): void => {
    if (pointsTimer !== null) {
      clearInterval(pointsTimer);
      pointsTimer = null;
    }
    if (accountRefresh <= 0) return;
    pointsTimer = setInterval(() => { void refreshPoints(); }, accountRefresh * 1000);
    pointsTimer.unref?.();
  };

  /** 调度选号：manual 固定活跃账号（缺省回退第一个可用账号），auto 从活跃账号起轮询。 */
  const pickAccount = (): CloudAccount | null => {
    const enabled = accounts.filter((account) => account.enabled);
    if (enabled.length === 0) return null;
    if (scheduleMode === "manual") {
      const active = activeAccountId !== null
        ? enabled.find((account) => account.id === activeAccountId)
        : undefined;
      return active ?? enabled[0];
    }
    if (activeAccountId !== null) {
      const active = enabled.find((account) => account.id === activeAccountId);
      if (active) return active;
    }
    const picked = enabled[rotationCursor % enabled.length];
    rotationCursor = (rotationCursor + 1) % enabled.length;
    return picked;
  };

  const adapter = new DumateAdapter({
    enabledModelIds: () => enabledIds,
    autoLevels: () => autoLevels,
    // 附件服务按需延迟读取：插件装配期宿主不一定已挂上 attachments，取不到就走占位文本降级。
    attachments: () => ctx.get?.("attachments") as AttachmentImageReader | undefined,
    cloudTicket: async () => {
      const account = pickAccount();
      if (account === null) return null;
      const result = await pool.exchangeToken(account);
      // 登录态失效要用户重新登录，和「暂时不可用/无账号」是两种处置，不能混报成 NOT_CONFIGURED。
      if (result.kind === "session-expired") {
        markSessionExpired(account.id);
        return { sessionExpired: true } as const;
      }
      if (result.kind !== "ok") {
        if (!accounts.some((entry) => entry.id === account.id && entry.lastError === "token-exchange-failed")) {
          accounts = accounts.map((entry) => entry.id === account.id
            ? { ...entry, lastError: "token-exchange-failed" }
            : entry);
          persistAccounts();
        }
        return null;
      }
      const token = result.token;
      accounts = accounts.map((entry) => entry.id === account.id
        ? { ...entry, lastUsedAt: Date.now(), lastError: null }
        : entry);
      return { accountId: account.id, token };
    },
    invalidateAccount: (accountId: string) => {
      pool.invalidate(accountId);
    },
  });

  // 目录只来自云端：启动时先用单模型回退占位，随后由云端拉取（或「从 DuMate 刷新」）替换。
  let models: readonly DumateModel[] = cloudModels;
  adapter.setCatalog(models);
  let discoveredAt: number | null = Date.now();
  let catalogFromCache = false;
  let catalogError: string | null = null;
  let adapterHandle: AdapterHandle | undefined;
  let catalogSource: CatalogSource = "fallback";

  const configuredState = (): boolean => accounts.some((account) => account.enabled);

  /** 登录态失效：账号级标记，账号列表据此显示「登录已失效」并给出重新登录入口。 */
  const markSessionExpired = (id: string): void => {
    if (accounts.some((entry) => entry.id === id && entry.lastError === "session-expired")) return;
    accounts = accounts.map((entry) => entry.id === id ? { ...entry, lastError: "session-expired" } : entry);
    persistAccounts();
  };

  const connectionState = (): CloudConnectionSnapshot => ({
    mode: "cloud",
    baseUrl: CLOUD_GATEWAY_BASE_URL,
    configured: configuredState(),
    accountCount: accounts.length,
    activeAccountId,
  });

  /** STATUS/CATALOG 共享的公开快照：账号只含公开投影（uid/nickname/状态），绝不含 Cookie。 */
  const statusExtras = () => ({
    configured: configuredState(),
    connection: connectionState(),
    accounts: accounts.map((account) => ({
      ...pool.toPublic(account, activeAccountId),
      lastDraw: drawFlow.lastDraw(account.id),
      points: pointsCache[account.id] ?? null,
    })),
    source: catalogSource,
  });

  const snapshot = (): DumateCatalogSnapshot => ({
    provider: DUMATE_PROVIDER,
    ...summariseCatalog(models),
    models,
    discoveredAt,
  });

  const modelSignature = (list: readonly DumateModel[]): string =>
    JSON.stringify(list.map((m) => [m.id, m.name]));

  /** 目录变化后发布 llm/adapters-updated，GUI 模型选择器才会丢弃旧缓存重新 listModels。 */
  const publishCatalog = (): void => {
    try {
      adapterHandle?.replace?.([DUMATE_PROVIDER]);
    } catch {
      // 事件是宿主扩展；缺失或抛错不应影响 provider。
    }
  };

  let accountInfoInFlight: Promise<void> | null = null;

  /** 只读刷新已启用账号的公开用户信息（uid/nickname）；不触碰 token，失败保留旧值。 */
  const refreshAccountInfo = (): Promise<void> => {
    if (accountInfoInFlight !== null) return accountInfoInFlight;
    const pending = (async () => {
      let changed = false;
      const enabled = accounts.filter((account) => account.enabled);
      for (const account of enabled) {
        const info = await pool.readUserInfo(account);
        if (info === undefined) continue;
        const current = accounts.find((entry) => entry.id === account.id);
        if (current !== undefined && (current.uid !== info.uid || current.nickname !== info.nickname)) {
          accounts = accounts.map((entry) => entry.id === account.id
            ? { ...entry, uid: info.uid, nickname: info.nickname, lastError: null }
            : entry);
          changed = true;
        }
      }
      if (changed) persistAccounts();
    })().finally(() => { accountInfoInFlight = null; });
    accountInfoInFlight = pending;
    return pending;
  };

  let cloudCatalogInFlight: Promise<CloudCatalogResult> | null = null;

  /**
   * 目录的唯一来源：用当前调度选中的账号换一次模型 token，读云端网关的 /models 实时目录。
   * 成功即替换目录并发布 adapters-updated；失败保留现有目录并说明原因（无账号 / 会话失效 / 其它），
   * 不写盘、不回显凭据。启动时自动跑一次，「从 DuMate 刷新」按钮与宿主发现目录都复用它。
   */
  const refreshCloudCatalog = (): Promise<CloudCatalogResult> => {
    if (cloudCatalogInFlight !== null) return cloudCatalogInFlight;
    const pending = (async (): Promise<CloudCatalogResult> => {
      const account = pickAccount();
      if (account === null) return { ok: false, reason: "no-account" };
      try {
        const ticket = await pool.exchangeToken(account);
        if (ticket.kind !== "ok") {
          if (ticket.kind === "session-expired") markSessionExpired(account.id);
          return { ok: false, reason: ticket.kind === "session-expired" ? "session-expired" : "unavailable" };
        }
        const response = await fetch(CLOUD_GATEWAY_BASE_URL + "/models", {
          method: "GET",
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
          headers: {
            authorization: "Bearer " + ticket.token,
            accept: "application/json",
            "x-dumate-client-type": "web",
            "x-dumate-account-id": "global",
          },
        });
        if (!response.ok) {
          // 网关 401 = 刚换到的 token 不被接受，等价于登录态失效。
          if (response.status === 401) {
            pool.invalidate(account.id);
            markSessionExpired(account.id);
            return { ok: false, reason: "session-expired" };
          }
          return { ok: false, reason: "unavailable" };
        }
        const next = parseCloudModels(await response.json());
        if (next === undefined || next.length === 0) return { ok: false, reason: "unavailable" };
        models = next;
        catalogSource = "cloud";
        catalogError = null;
        discoveredAt = Date.now();
        adapter.setCatalog(models);
        publishCatalog();
        return { ok: true };
      } catch {
        return { ok: false, reason: "unavailable" };
      }
    })().finally(() => { cloudCatalogInFlight = null; });
    cloudCatalogInFlight = pending;
    return pending;
  };

  /** 宿主发现目录：不读本机配置；云端目录尚未取到时触发一次拉取（失败即用回退项）。 */
  const syncCatalog = async (): Promise<void> => {
    if (catalogSource === "cloud") return;
    await refreshCloudCatalog();
  };

  let directoryRelease: (() => void) | undefined;
  let discoveryRelease: (() => void) | undefined;
  try {
    adapterHandle = ctx.llm.registerAdapter([DUMATE_PROVIDER], adapter);
    directoryRelease = ctx.llm.registerConfigurableProviders([{
      provider: DUMATE_PROVIDER,
      displayName: PLUGIN_NAME,
      settingsNs,
      settingsPath: [],
      declared: false,
    }]);
    ctx.effect(() => () => {
      adapterHandle?.();
      directoryRelease?.();
      discoveryRelease?.();
    }, "dsh-connect-dumate: dispose");
    discoveryRelease = ctx.llm.registerModelDiscovery(settingsNs, async (request) => {
      if (request.provider !== undefined && request.provider !== DUMATE_PROVIDER) return [];
      await syncCatalog();
      return toDiscoveredModels(models, enabledIds, contextBudgets);
    });
  } catch (error) {
    adapterHandle?.();
    directoryRelease?.();
    discoveryRelease?.();
    ctx.logger?.error("dsh-connect-dumate: provider registration failed", error);
    return;
  }

  try {
    ctx.on?.("loader/volatile-update", (next: unknown) => {
      const value = (next as Record<string, unknown> | null) ?? {};
      if (CONTEXT_BUDGETS_FIELD in value) {
        const budgets = strictContextBudgets(value[CONTEXT_BUDGETS_FIELD]);
        if (budgets !== null) contextBudgets = budgets;
      }
    });
  } catch {
    // 事件名是宿主扩展；缺失不应阻断 provider。
  }

  const catalogHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET" && req.method !== "POST") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    // POST = 「从 DuMate 刷新」，强制重取云端目录；GET 只在尚未取到云端目录时补拉一次。
    const write = req.method === "POST";
    if (!guard(req, res, write)) return;
    const result: CloudCatalogResult = write ? await refreshCloudCatalog() : { ok: true };
    if (!write) await syncCatalog();
    json(res, 200, {
      ok: catalogError === null,
      error: catalogError,
      fromCache: catalogFromCache,
      refreshed: write && result.ok,
      refreshFailure: write && !result.ok ? result.reason : null,
      ...snapshot(),
      ...statusExtras(),
    });
  };

  const pointsHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET") { json(res, 405, { error: "method not allowed" }); return; }
    if (!guard(req, res, false)) return;
    let params: URLSearchParams;
    try { params = new URL(req.url ?? "", "http://localhost").searchParams; }
    catch { json(res, 400, { ok: false, error: "invalid query" }); return; }
    const ids = params.getAll("accountId");
    const account = ids.length === 1 ? accounts.find(entry => entry.id === ids[0]) : undefined;
    if (!account) { json(res, 400, { ok: false, error: "unknown account" }); return; }
    const digits = (key: string) => {
      const raw = params.get(key);
      return raw !== null && /^\d+$/.test(raw) ? Number(raw) : undefined;
    };
    const query = {
      from: params.get("from") ?? undefined,
      to: params.get("to") ?? undefined,
      page: digits("page"),
      limit: digits("limit"),
    };
    try {
      const { balance, expiring, records, total } = await readPoints(account, query);
      rememberPoints(account.id, { balance, expiring });
      json(res, 200, { ok: true, balance, expiring, records, total });
    } catch {
      json(res, 502, { ok: false, error: "points unavailable" });
    }
  };

  const statusHandler = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== "GET") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    if (!guard(req, res, false)) return;
    // 卡片会周期性轮询 STATUS；借此顺带刷新账号公开昵称，不阻塞响应。
    void refreshAccountInfo();
    json(res, 200, {
      ok: true,
      [ENABLED_MODEL_IDS_FIELD]: enabledIds,
      [CONTEXT_BUDGETS_FIELD]: contextBudgets ?? {},
      [ACCOUNT_REFRESH_FIELD]: accountRefresh,
      [SCHEDULE_MODE_FIELD]: scheduleMode,
      [ACTIVE_ACCOUNT_ID_FIELD]: activeAccountId,
      [AUTO_MODEL_FIELD]: autoLevels,
      provider: DUMATE_PROVIDER,
      catalogFromCache,
      login: loginState,
      ...statusExtras(),
    });
  };

  /** 登录或粘贴 Cookie 共用：校验 → 去重 → 入池 → 补读公开用户信息。 */
  const addAccountFromCookie = async (cookie: string, verified = false): Promise<CloudAccountPublic | null> => {
    const normalised = normaliseAccountCookie(cookie);
    if (normalised === undefined) return null;
    const tail = bdussTail(normalised);
    const existing = accounts.find((account) => bdussTail(account.cookie) === tail);
    if (!existing && accounts.length >= MAX_ACCOUNTS) return null;
    const account: CloudAccount = existing ? { ...existing, enabled: true, lastError: null } : {
      id: "acc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
      cookie: normalised, enabled: true, lastUsedAt: null, lastError: null, createdAt: Date.now(),
    };
    if (verified) {
      account.cookie = normalised;
      account.consoleCookieVerified = true;
    }
    const id = account.id;
    const next = existing ? accounts.map(entry => entry.id === id ? account : entry) : [...accounts, account];
    const active = existing ? id : activeAccountId ?? id;
    const saved = patchStoredSettings({ accounts: next, activeAccountId: active, scheduleMode }, storePath);
    if (!saved.accounts?.some(entry => entry.id === id)) throw new Error("account not saved");
    accounts = [...saved.accounts];
    activeAccountId = active;
    if (existing) {
      if (verified) pool.invalidate(id);
      return pool.toPublic(account, active);
    }
    const info = await Promise.race([
      pool.readUserInfo(account),
      new Promise<WebUserInfo | undefined>((resolve) => setTimeout(() => resolve(undefined), 5000)),
    ]);
    if (info !== undefined) {
      accounts = accounts.map((entry) => entry.id === id
        ? { ...entry, uid: info.uid, nickname: info.nickname, lastError: null }
        : entry);
      persistAccounts();
    }
    return pool.toPublic(accounts.find((entry) => entry.id === id) ?? account, activeAccountId);
  };

  let loginBusy: Promise<void> | null = null;

  /** 幂等启动浏览器登录：成功把 Cookie 入池；同一次会话只跑一个登录流程。 */
  const startLoginFlow = (): Promise<void> => {
    if (loginBusy !== null) return loginBusy;
    const pending = (async () => {
      loginState = { phase: "running", error: null, account: null };
      let loginError = "login-failed";
      const cookie = await createLoginManager({ onError: code => { loginError = code; } }).start();
      if (cookie === null) {
        loginState = { phase: "failed", error: loginError, account: null };
        return;
      }
      const added = await addAccountFromCookie(cookie, true);
      if (added !== null) {
        loginState = { phase: "success", error: null, account: added };
      } else {
        loginState = { phase: "failed", error: "cookie-rejected", account: null };
      }
    })().catch(() => {
      loginState = { phase: "failed", error: "account-save-failed", account: null };
    }).finally(() => { loginBusy = null; });
    loginBusy = pending;
    return pending;
  };

  const loginHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET" && req.method !== "POST") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    const write = req.method === "POST";
    if (!guard(req, res, write)) return;
    if (!write) {
      json(res, 200, { ok: true, login: loginState });
      return;
    }
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      json(res, 400, { ok: false, error: "invalid body" });
      return;
    }
    const fields = (body as Record<string, unknown> | null) ?? {};
    if (fields["login"] !== true) {
      json(res, 400, { ok: false, error: "missing login flag" });
      return;
    }
    if (!hasDisplay()) {
      loginState = { phase: "failed", error: "no-display", account: null };
      json(res, 409, { ok: false, login: loginState, error: "no display available for browser login" });
      return;
    }
    void startLoginFlow();
    json(res, 200, { ok: true, login: loginState });
  };

  /** 账号池写操作：addAccount / removeAccount / setActive / setSchedule / enableAccount。 */
  const handleConnect = async (fields: Record<string, unknown>, res: ServerResponse): Promise<void> => {
    if (fields["addAccount"] === true) {
      const cookie = fields["cookie"];
      if (typeof cookie !== "string" || cookie.length === 0) {
        json(res, 400, { ok: false, error: "invalid cookie" });
        return;
      }
      let added: CloudAccountPublic | null;
      try { added = await addAccountFromCookie(cookie); }
      catch { json(res, 500, { ok: false, error: "account-save-failed" }); return; }
      if (added === null) {
        json(res, 400, { ok: false, error: "invalid cookie or account pool full" });
        return;
      }
      json(res, 200, { ok: true, account: added, ...statusExtras() });
      return;
    }

    if (fields["removeAccount"] === true) {
      const id = fields["id"];
      if (typeof id !== "string" || !accounts.some((account) => account.id === id)) {
        json(res, 400, { ok: false, error: "unknown account" });
        return;
      }
      accounts = accounts.filter((account) => account.id !== id);
      pool.invalidate(id);
      forgetPoints(id);
      if (activeAccountId === id) {
        activeAccountId = accounts.find((account) => account.enabled)?.id ?? null;
      }
      persistAccounts();
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    if (fields["setActive"] === true) {
      const id = fields["id"];
      if (typeof id !== "string" || !accounts.some((account) => account.id === id)) {
        json(res, 400, { ok: false, error: "unknown account" });
        return;
      }
      activeAccountId = id;
      persistAccounts();
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    if (fields["setSchedule"] === true) {
      const mode = normaliseScheduleMode(fields[SCHEDULE_MODE_FIELD]);
      if (mode === undefined) {
        json(res, 400, { ok: false, error: "invalid scheduleMode" });
        return;
      }
      scheduleMode = mode;
      persistAccounts();
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    if (fields["setAutoCheckIn"] === true) {
      const { id, enabled } = fields;
      if (typeof id !== "string" || !accounts.some(account => account.id === id)) {
        json(res, 400, { ok: false, error: "unknown account" }); return;
      }
      if (typeof enabled !== "boolean") {
        json(res, 400, { ok: false, error: "invalid enabled" }); return;
      }
      const next = accounts.map(account => account.id === id ? { ...account, autoCheckIn: enabled } : account);
      const saved = patchStoredSettings({ accounts: next }, storePath);
      if (!saved.accounts?.some(account => account.id === id && (account.autoCheckIn === true) === enabled)) {
        throw new Error("check-in preference not saved");
      }
      accounts = [...saved.accounts];
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    if (fields["setAutoDraw"] === true) {
      const { id, enabled } = fields;
      if (typeof id !== "string" || !accounts.some(account => account.id === id)) {
        json(res, 400, { ok: false, error: "unknown account" }); return;
      }
      if (typeof enabled !== "boolean") {
        json(res, 400, { ok: false, error: "invalid enabled" }); return;
      }
      const next = accounts.map(account => account.id === id ? { ...account, autoDraw: enabled } : account);
      const saved = patchStoredSettings({ accounts: next }, storePath);
      if (!saved.accounts?.some(account => account.id === id && (account.autoDraw === true) === enabled)) {
        throw new Error("draw preference not saved");
      }
      accounts = [...saved.accounts];
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    if (fields["enableAccount"] === true) {
      const id = fields["id"];
      const enabled = fields["enabled"] === true;
      if (typeof id !== "string" || !accounts.some((account) => account.id === id)) {
        json(res, 400, { ok: false, error: "unknown account" });
        return;
      }
      accounts = accounts.map((account) => account.id === id ? { ...account, enabled } : account);
      if (!enabled && activeAccountId === id) {
        activeAccountId = accounts.find((account) => account.enabled)?.id ?? null;
      }
      persistAccounts();
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    json(res, 400, { ok: false, error: "unknown action" });
  };

  let connectInFlight = false;
  const connectHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "POST") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    if (!guard(req, res, true)) return;
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      json(res, 400, { ok: false, error: "invalid body" });
      return;
    }
    const fields = (body as Record<string, unknown> | null) ?? {};

    if (fields["checkInNow"] === true) {
      const account = accounts.find(entry => entry.id === fields["id"]);
      if (!account) { json(res, 400, { ok: false, error: "unknown account" }); return; }
      try {
        await checkInFlow.run(account);
        json(res, 200, { ok: true });
      } catch {
        json(res, 502, { ok: false, error: "check-in unavailable" });
      }
      return;
    }

    // 打开设置页时的主动重查：只读上游、不写账号池，因此不占连接互斥。
    if (fields["refreshPoints"] === true) {
      await refreshPoints();
      json(res, 200, { ok: true, ...statusExtras() });
      return;
    }

    if (connectInFlight) {
      json(res, 409, { ok: false, error: "connection update in progress" });
      return;
    }
    connectInFlight = true;
    try { await handleConnect(fields, res); }
    catch { json(res, 500, { ok: false, error: "connection update failed" }); }
    finally { connectInFlight = false; }
  };

  /** 独立抽奖路由：只操作抽奖流程，与签到路由彻底分离。 */
  const drawHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "POST") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    if (!guard(req, res, true)) return;
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      json(res, 400, { ok: false, error: "invalid body" });
      return;
    }
    const fields = (body as Record<string, unknown> | null) ?? {};
    const account = accounts.find(entry => entry.id === fields["id"]);
    if (!account) { json(res, 400, { ok: false, error: "unknown account" }); return; }
    try {
      const result = await drawFlow.run(account);
      json(res, 200, { ok: true, draw: result });
    } catch {
      json(res, 502, { ok: false, error: "draw unavailable" });
    }
  };

  const saveHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "POST") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    if (!guard(req, res, true)) return;
    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch {
      json(res, 400, { ok: false, error: "invalid body" });
      return;
    }
    const fields = (body as Record<string, unknown> | null) ?? {};
    const value = fields[ENABLED_MODEL_IDS_FIELD];
    if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
      json(res, 400, { ok: false, error: "invalid enabledModelIds" });
      return;
    }
    const rawBudgets = fields[CONTEXT_BUDGETS_FIELD];
    const budgets = rawBudgets === undefined ? {} : strictContextBudgets(rawBudgets);
    if (budgets === null) {
      json(res, 400, { ok: false, error: "invalid contextBudgets" });
      return;
    }
    const rawRefresh = fields[ACCOUNT_REFRESH_FIELD];
    if (rawRefresh !== undefined && !(ACCOUNT_REFRESH_OPTIONS as readonly unknown[]).includes(rawRefresh)) {
      json(res, 400, { ok: false, error: "invalid accountRefreshSeconds" });
      return;
    }
    const refreshPatch = rawRefresh === undefined ? {} : { [ACCOUNT_REFRESH_FIELD]: rawRefresh as number };
    const rawAuto = fields[AUTO_MODEL_FIELD];
    const normalisedAuto = rawAuto === undefined ? undefined : normaliseAutoLevels(rawAuto);
    if (rawAuto !== undefined && normalisedAuto === undefined) {
      json(res, 400, { ok: false, error: "invalid autoLevels" });
      return;
    }
    const autoPatch = normalisedAuto === undefined ? {}
      : { [AUTO_MODEL_FIELD]: normalisedAuto };
    try {
      // 局部合并：保存启用清单/预算/刷新频率/自动档位时不擦掉已持久化的账号池。
      const committed = patchStoredSettings({
        [ENABLED_MODEL_IDS_FIELD]: value as string[],
        [CONTEXT_BUDGETS_FIELD]: budgets,
        ...refreshPatch,
        ...autoPatch,
      }, storePath);
      enabledIds = committed.enabledModelIds ?? [];
      contextBudgets = committed.contextBudgets;
      autoLevels = levelsOf(committed.autoLevels);
      if (committed.accountRefreshSeconds !== undefined) accountRefresh = committed.accountRefreshSeconds;
      schedulePointsRefresh();
      publishCatalog();
      json(res, 200, {
        ok: true,
        value: {
          [ENABLED_MODEL_IDS_FIELD]: committed.enabledModelIds ?? [],
          [CONTEXT_BUDGETS_FIELD]: committed.contextBudgets ?? {},
          [ACCOUNT_REFRESH_FIELD]: committed.accountRefreshSeconds ?? accountRefresh,
          [AUTO_MODEL_FIELD]: levelsOf(committed.autoLevels),
        },
      });
    } catch {
      json(res, 500, { ok: false, error: "write failed" });
    }
  };

  ctx.inject(["webServer"], (webCtx: HostContext) => {
    const server = webCtx.webServer;
    if (!server) return;
    const releases: (() => void)[] = [];
    try {
      releases.push(server.register({ kind: "exact", path: CATALOG_ROUTE, handler: catalogHandler }));
      releases.push(server.register({ kind: "exact", path: POINTS_ROUTE, handler: pointsHandler }));
      releases.push(server.register({ kind: "exact", path: STATUS_ROUTE, handler: statusHandler }));
      releases.push(server.register({ kind: "exact", path: SAVE_ROUTE, handler: saveHandler }));
      releases.push(server.register({ kind: "exact", path: CONNECT_ROUTE, handler: connectHandler }));
      releases.push(server.register({ kind: "exact", path: DRAW_ROUTE, handler: drawHandler }));
      releases.push(server.register({ kind: "exact", path: LOGIN_ROUTE, handler: loginHandler }));
      webCtx.effect(() => () => {
        for (const release of releases) {
          try {
            release();
          } catch {
            // 单个路由释放失败不应阻止其余释放。
          }
        }
      }, "dsh-connect-dumate: routes");
    } catch (error) {
      ctx.logger?.error("dsh-connect-dumate: web route registration failed", error);
    }
  });

  ctx.effect(() => {
    schedulePointsRefresh();
    return () => {
      if (pointsTimer !== null) clearInterval(pointsTimer);
      pointsTimer = null;
    };
  }, "dsh-connect-dumate: points refresh");

  // 启动即取一次云端目录：插件不再检测本机 DuMate 桌面应用，取不到就先展示 model-text 回退项。
  if (accounts.some((account) => account.enabled)) void refreshCloudCatalog();

  // 自动签到与自动抽奖各自独立调度，互不调用、互不依赖。
  ctx.effect(() => startDailyCheckIn(() => accounts, checkInFlow.run), "dsh-connect-dumate: daily check-in");
  ctx.effect(() => startDailyDraw(() => accounts, drawFlow.run), "dsh-connect-dumate: daily draw");

  // 启动即预读已启用账号的公开昵称；失败保持占位，不阻塞启动。
  if (accounts.some((account) => account.enabled)) void refreshAccountInfo();
}

export default { name, inject, apply };
