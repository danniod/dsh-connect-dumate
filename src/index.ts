/**
 * 参考了谁：corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照；dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dsh-connect-doubao（MIT, Wahwayhale）——路由护栏旁证
 * 参考了什么：宿主插件入口的 registerAdapter / registerConfigurableProviders / registerModelDiscovery / ctx.effect 释放链，
 *             经 ctx.inject(["webServer"]) 注册回环目录/状态/保存路由的装配顺序，以及 adapter handle 的 replace 发布 llm/adapters-updated 的做法
 * 改动了什么：settingsNs 固定为独立的 CORDIS_ROW_ID，不再读取 Loader 条目 id；Config 与状态/保存路由同时承载逐模型本地 DSH 上下文预算，
 *             发现目录用 effectiveContextWindow 换算 contextWindow；上游 /v3/config 仍只发 GET 且合并 attributionHeaders()；
 *             保存以插件自有文件为权威写入并读回确认，闭合字段白名单 + 回环 Origin + 写专用头；路由响应不含任何凭据值；
 *             新增 CONNECT_ROUTE：把回环基址与 Inapp Key 注入进程环境（Key 仅内存、绝不落盘/回显），持久化公开基址与模型目录缓存，
 *             使模型切换列表在宿主重启后首刻非空，并在目录变化时发布 llm/adapters-updated；刷新失败保留 last-good 缓存；
 *             webServer 未挂载期间由卡片按 404/503 自行退避重试；
 *             0.2.0 起启动即串行同步本机已登录 DuMate 的公开账号状态、实时积分与运行时模型目录，
 *             每次同步按 mtime 从新到旧扫描轮转日志、逐个回环验活当前 Inapp Key（仅内存），目录变化发布 adapters-updated；
 *             CONNECT_ROUTE 的 {auto:true} 可从手填回退恢复自动模式，同步失败一律保留 last-good 缓存。
 */
import z from "@deepseek-ai/schemastery";
import { attributionHeaders } from "@deepseek-ai/dsh-llm";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  PLUGIN_ID, PLUGIN_NAME, CORDIS_ROW_ID, DUMATE_PROVIDER,
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, REWARDS_ROUTE,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNT_REFRESH_OPTIONS, DEFAULT_ACCOUNT_REFRESH, AUTO_SIGNIN_FIELD, AUTO_DRAW_FIELD,
  type DumateModel, type DumateCatalogSnapshot,
  type DumateAccountSnapshot, type DumateCreditsSnapshot,
  type ConnectionSnapshot, type ConnectionMode, type CatalogSource,
  type RewardsSnapshot, type RewardsResponse,
} from "./contract";
import { parseUpstreamConfig, summariseCatalog, toDiscoveredModels } from "./catalog";
import { normaliseContextBudgets, strictContextBudgets } from "./context-budget";
import {
  DumateAdapter,
  DUMATE_BASE_URL_ENV, DUMATE_INAPP_KEY_ENV, DUMATE_CONFIG_PATH_ENV, DUMATE_CONFIG_TIMEOUT_ENV,
  DEFAULT_CONFIG_PATH, DEFAULT_CONFIG_TIMEOUT_MS,
} from "./provider";
import { assertReadOnlyPath, desensitiseIdentity } from "./credentials";
import { normaliseLoopbackBaseUrl, LOOPBACK_HOSTS } from "./connection";
import { readStoredSettings, patchStoredSettings, settingsFilePath } from "./settings-store";
import { rewardsFilePath, localDayKey } from "./rewards-state";
import { readRewardsSnapshot, runRewards } from "./rewards-service";
import {
  defaultDiscoveryIO, discoverLocalState, unconnectedAccount, emptyCredits,
  type DiscoveryIO, type DiscoveryResult,
} from "./local-discovery";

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
  /** Loader 条目 id 刻意不参与 settingsNs：Cordis 行 id 恒为独立的 CORDIS_ROW_ID。 */
  logger?: { error(...args: unknown[]): void; warn(...args: unknown[]): void };
}

export const name = PLUGIN_ID;
export const inject = ["llm"];

/** Cordis 会对此调用 .validate()；字段标记为 volatile，缺省即「尚未配置」。 */
// 显式注解，避免 rolldown-plugin-dts 生成声明时把推断类型落到 pnpm 深层的 cosmokit 路径（TS2742）。
export const Config: ReturnType<typeof z.object> = z.object({
  [ENABLED_MODEL_IDS_FIELD]: z.array(z.string()).default([]).volatile()
    .description("Enabled DuMate model ids. Empty or absent means the whole upstream catalog is offered."),
  [CONTEXT_BUDGETS_FIELD]: z.dict(z.number().step(1).min(1)).default({}).volatile()
    .description("Per-model local DSH context budget. Absent means the default 200K tier; the model's native maximum is the only alternative."),
  [ACCOUNT_REFRESH_FIELD]: z.number().step(1).min(0).default(DEFAULT_ACCOUNT_REFRESH).volatile()
    .description("Account active-detection interval in seconds; zero disables polling."),
  [AUTO_SIGNIN_FIELD]: z.boolean().default(false).volatile()
    .description("Auto daily sign-in using the local DuMate login session; opt-in, default off."),
  [AUTO_DRAW_FIELD]: z.boolean().default(false).volatile()
    .description("Auto daily growth-plan draw (points/virtual cards only); opt-in, default off."),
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
    if (size > 65536) throw new Error("body too large");
    chunks.push(buffer);
  }
  if (chunks.length === 0) return undefined;
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export interface ApplyOptions {
  /** 仅供测试与自托管时覆盖默认 ~/.dsh 设置文件路径，避免测试写入真实宿主目录。 */
  settingsFile?: string;
  /** 传 null 停用本机自动发现（单测/自托管），缺省启用默认只读 IO；可注入假 IO 做离线验证。 */
  discovery?: DiscoveryIO | null;
}

export function apply(ctx: HostContext, config: unknown = {}, options: ApplyOptions = {}): void {
  // 独立的 Cordis 行 id：绝不从 Loader 条目 id 或其它插件名派生。
  const settingsNs = CORDIS_ROW_ID;
  const storePath = options.settingsFile ?? settingsFilePath();
  const discovery = options.discovery === undefined ? defaultDiscoveryIO() : options.discovery;

  // 文件优先于 Loader 传入的配置：它是唯一可落盘的副本。
  const stored = readStoredSettings(storePath);
  const supplied = (config as Record<string, unknown> | null) ?? {};
  let enabledIds: readonly string[] | undefined = stored.enabledModelIds;
  if (enabledIds === undefined) {
    const value = supplied[ENABLED_MODEL_IDS_FIELD];
    enabledIds = Array.isArray(value) && value.every((x) => typeof x === "string")
      ? (value as string[])
      : undefined;
  }
  let contextBudgets: Readonly<Record<string, number>> | undefined = stored.contextBudgets;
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
  // 每日签到/抽奖开关：opt-in，文件优先，缺省关闭。
  let autoSignin = stored.autoSignin ?? (supplied[AUTO_SIGNIN_FIELD] === true);
  let autoDraw = stored.autoDraw ?? (supplied[AUTO_DRAW_FIELD] === true);

  /** 签到/抽奖的可注入选项：进度文件路径可覆盖（测试），凭据目录由调用方环境变量覆盖。 */
  const rewardsOpts = () => ({ progressFile: rewardsFilePath() });
  const rewardsConfig = () => ({ autoSignin, autoDraw });
  let rewardsSnapshot: RewardsSnapshot | null = null;
  let rewardsBusy: Promise<unknown> | null = null;
  /** 已尝试自动执行的本地日键；跨天后重置，使长期运行的宿主每天都能自动签到/抽奖。 */
  let rewardsRanDay: string | null = null;

  /** 刷新签到/抽奖的只读状态；失败时回退为不含凭据的最小快照。 */
  const refreshRewards = async (): Promise<RewardsSnapshot> => {
    try {
      rewardsSnapshot = await readRewardsSnapshot(rewardsConfig(), rewardsOpts());
    } catch {
      rewardsSnapshot = {
        day: "", signedToday: null, totalSigninTimes: null,
        signinDone: false, drawDone: false, remainingDraws: null,
        lastPrize: null, physicalPrizeNotice: null,
        autoSignin, autoDraw, lastError: "unavailable",
      };
    }
    return rewardsSnapshot;
  };

  /** 执行一次自动签到/抽奖（每天首次触发一次，按本地日键去重），串行去重。 */
  const autoRunRewards = async (): Promise<void> => {
    const today = localDayKey(Date.now());
    if (rewardsRanDay === today || (!autoSignin && !autoDraw)) return;
    if (rewardsBusy !== null) return;
    rewardsRanDay = today;
    const pending = (async () => {
      try { await runRewards(rewardsConfig(), rewardsOpts(), "auto"); }
      catch { /* 自动执行失败不改变配置，状态刷新会带上错误类别 */ }
      await refreshRewards();
    })().finally(() => { rewardsBusy = null; });
    rewardsBusy = pending;
    await pending;
  };

  const adapter = new DumateAdapter();
  // 缓存目录在 registerAdapter 之前写入 adapter，使宿主首刻 listModels 即非空。
  let models: readonly DumateModel[] = stored.cachedModels ?? [];
  adapter.setCatalog(models);
  let discoveredAt: number | null = stored.cachedAt ?? null;
  let catalogFromCache = stored.cachedModels !== undefined;
  let catalogError: string | null = null;
  let adapterHandle: AdapterHandle | undefined;
  let catalogSource: CatalogSource = stored.cachedModels !== undefined ? "cache" : "manual-upstream";
  let account: DumateAccountSnapshot = unconnectedAccount();
  let credits: DumateCreditsSnapshot = emptyCredits();
  let mainPort: number | null = null;
  let opencodePort: number | null = null;
  let manualConnection = false;
  let autoConnected = false;

  const configuredState = (): boolean =>
    Boolean(process.env[DUMATE_BASE_URL_ENV]) && Boolean(process.env[DUMATE_INAPP_KEY_ENV]);

  const connectionState = (): ConnectionSnapshot => {
    let mode: ConnectionMode;
    if (manualConnection) mode = "manual";
    else if (autoConnected) mode = "auto";
    else if (discovery === null) mode = configuredState() ? "manual" : "unconfigured";
    else mode = "unconfigured";
    return {
      mode,
      baseUrl: process.env[DUMATE_BASE_URL_ENV] ?? readStoredSettings(storePath).baseUrl ?? "",
      hasKey: Boolean(process.env[DUMATE_INAPP_KEY_ENV]),
      mainPort,
      opencodePort,
    };
  };

  /** STATUS/CATALOG 共享的公开快照：账号只含登录状态与占位身份，积分不含任何凭据。 */
  const statusExtras = () => ({
    account,
    credits,
    connection: connectionState(),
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

  /** 唯一的「读上游」动作：GET、只读路径闸门、归属头、超时、不打印任何值。 */
  const refreshCatalog = async (): Promise<void> => {
    const before = modelSignature(models);
    const baseUrl = process.env[DUMATE_BASE_URL_ENV];
    const inappKey = process.env[DUMATE_INAPP_KEY_ENV];
    const path = process.env[DUMATE_CONFIG_PATH_ENV] || DEFAULT_CONFIG_PATH;
    const rawTimeout = Number(process.env[DUMATE_CONFIG_TIMEOUT_ENV] ?? DEFAULT_CONFIG_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : DEFAULT_CONFIG_TIMEOUT_MS;
    if (!baseUrl) {
      // 不清空 models：保留缓存目录，让模型切换列表首刻非空。
      catalogError = "DUMATE_BASE_URL is not set";
    } else {
      try {
        assertReadOnlyPath(path);
        const root = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
        const response = await fetch(root + path, {
          method: "GET",
          redirect: "error",
          cache: "no-store",
          headers: {
            ...attributionHeaders(),
            accept: "application/json",
            ...(inappKey ? { "X-Dumate-Inapp-Key": inappKey } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) throw new Error("upstream not ok");
        models = parseUpstreamConfig(await response.json() as unknown);
        adapter.setCatalog(models);
        discoveredAt = Date.now();
        catalogFromCache = false;
        catalogError = null;
      } catch {
        // 只回一个类别，不把 URL / 头 / 响应体带回浏览器；保留 last-good 缓存。
        catalogError = "upstream catalog unavailable";
      }
    }
    if (before !== modelSignature(models)) publishCatalog();
  };

  let syncInFlight: Promise<void> | null = null;

  /** 只读取证本机 DuMate：账号公开状态、实时积分、当前 Key 与运行时模型目录；失败保留 last-good 缓存。 */
  const syncFromLocal = async (): Promise<void> => {
    let result: DiscoveryResult;
    try {
      result = await discoverLocalState(discovery as DiscoveryIO);
    } catch {
      catalogError = "local discovery failed";
      credits = { ...credits, stale: true, error: catalogError };
      return;
    }
    const before = modelSignature(models);
    account = result.account;
    if (!result.ok) {
      catalogError = result.error ?? "local discovery failed";
      credits = { ...credits, stale: true, error: catalogError };
      return;
    }
    // 每次同步都重新取证并验活 Key，DuMate 重启导致 Key 轮换后自动恢复。
    process.env[DUMATE_BASE_URL_ENV] = result.baseUrl;
    process.env[DUMATE_INAPP_KEY_ENV] = result.inappKey; // Key 仅写进程内存，绝不落盘 / 回显 / 打印。
    mainPort = result.mainPort;
    opencodePort = result.opencodePort;
    autoConnected = true;
    credits = result.credits;
    catalogError = null;
    if (result.models.length > 0) {
      models = result.models;
      adapter.setCatalog(models);
      discoveredAt = Date.now();
      catalogFromCache = false;
      catalogSource = result.source;
      try {
        patchStoredSettings({
          baseUrl: result.baseUrl, cachedModels: [...models], cachedAt: discoveredAt,
        }, storePath);
      } catch { /* 落盘失败不影响本次内存连接 */ }
    } else {
      catalogSource = "cache";
      catalogError = "local catalog unavailable";
      try { patchStoredSettings({ baseUrl: result.baseUrl }, storePath); } catch { /* 同上 */ }
    }
    if (before !== modelSignature(models)) publishCatalog();
  };

  /** 全局串行同步：自动模式读本机；手填模式沿用上游 GET；并发请求共享同一次结果。 */
  const sync = (): Promise<void> => {
    if (syncInFlight !== null) return syncInFlight;
    const run = async (): Promise<void> => {
      if (discovery !== null && !manualConnection) await syncFromLocal();
      else await refreshCatalog();
    };
    const pending = run().finally(() => { syncInFlight = null; });
    syncInFlight = pending;
    return pending;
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
      await sync();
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
      const ids = value[ENABLED_MODEL_IDS_FIELD];
      if (Array.isArray(ids) && ids.every((x) => typeof x === "string")) enabledIds = ids as string[];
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
    if (!guard(req, res, false)) return;
    await sync();
    json(res, 200, { ok: catalogError === null, error: catalogError, fromCache: catalogFromCache, ...snapshot(), ...statusExtras() });
  };

  const statusHandler = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== "GET") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    if (!guard(req, res, false)) return;
    // 卡片会周期性轮询 STATUS；借此检测跨天并触发当天首次自动签到/抽奖。
    void autoRunRewards();
    const current = readStoredSettings(storePath);
    const envBase = process.env[DUMATE_BASE_URL_ENV];
    json(res, 200, {
      ok: true,
      [ENABLED_MODEL_IDS_FIELD]: current.enabledModelIds ?? [],
      [CONTEXT_BUDGETS_FIELD]: current.contextBudgets ?? {},
      [ACCOUNT_REFRESH_FIELD]: current.accountRefreshSeconds ?? accountRefresh,
      [AUTO_SIGNIN_FIELD]: current.autoSignin ?? autoSignin,
      [AUTO_DRAW_FIELD]: current.autoDraw ?? autoDraw,
      rewards: rewardsSnapshot,
      provider: DUMATE_PROVIDER,
      configured: Boolean(envBase) && Boolean(process.env[DUMATE_INAPP_KEY_ENV]),
      baseUrl: current.baseUrl ?? (typeof envBase === "string" ? envBase : ""),
      hasKey: Boolean(process.env[DUMATE_INAPP_KEY_ENV]),
      catalogFromCache,
      identity: desensitiseIdentity(),
      ...statusExtras(),
    });
  };

  /** 连接表单：校验回环基址、把凭据注入进程环境（Key 仅内存）、持久化公开基址与目录缓存。 */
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
    if (fields["auto"] === true) {
      if (discovery === null) {
        json(res, 400, { ok: false, error: "auto discovery disabled" });
        return;
      }
      manualConnection = false;
      autoConnected = false;
      delete process.env[DUMATE_BASE_URL_ENV];
      delete process.env[DUMATE_INAPP_KEY_ENV];
      await sync();
      json(res, 200, {
        ok: catalogError === null,
        configured: configuredState(),
        baseUrl: process.env[DUMATE_BASE_URL_ENV] ?? "",
        totalModels: models.length,
        error: catalogError,
        ...statusExtras(),
      });
      return;
    }
    const baseUrl = normaliseLoopbackBaseUrl(fields["baseUrl"]);
    const inappKey = fields["inappKey"];
    if (baseUrl === null) {
      json(res, 400, { ok: false, error: "invalid baseUrl" });
      return;
    }
    if (typeof inappKey !== "string" || inappKey.length === 0 || inappKey.length > 4096) {
      json(res, 400, { ok: false, error: "invalid inappKey" });
      return;
    }
    // 手填连接优先于自动发现；{auto:true} 可随时恢复自动模式。
    manualConnection = true;
    autoConnected = false;
    process.env[DUMATE_BASE_URL_ENV] = baseUrl;
    process.env[DUMATE_INAPP_KEY_ENV] = inappKey;
    await refreshCatalog();
    if (catalogError === null) catalogSource = "manual-upstream";
    try {
      patchStoredSettings({
        baseUrl,
        ...(catalogError === null ? { cachedModels: [...models], cachedAt: Date.now() } : {}),
      }, storePath);
    } catch {
      // 落盘失败不影响本次内存中的连接；下一轮启动仍可用环境变量。
    }
    // 响应绝不含 inappKey，也不含任何凭据值。
    json(res, 200, {
      ok: catalogError === null,
      configured: true,
      baseUrl,
      totalModels: models.length,
      error: catalogError,
      ...statusExtras(),
    });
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
    const rawAutoSignin = fields[AUTO_SIGNIN_FIELD];
    const rawAutoDraw = fields[AUTO_DRAW_FIELD];
    if (rawAutoSignin !== undefined && typeof rawAutoSignin !== "boolean") {
      json(res, 400, { ok: false, error: "invalid autoSignin" });
      return;
    }
    if (rawAutoDraw !== undefined && typeof rawAutoDraw !== "boolean") {
      json(res, 400, { ok: false, error: "invalid autoDraw" });
      return;
    }
    const rewardsPatch = {
      ...(rawAutoSignin === undefined ? {} : { [AUTO_SIGNIN_FIELD]: rawAutoSignin as boolean }),
      ...(rawAutoDraw === undefined ? {} : { [AUTO_DRAW_FIELD]: rawAutoDraw as boolean }),
    };
    try {
      // 局部合并：保存启用清单/预算/刷新频率/签到抽奖开关时不擦掉已持久化的 baseUrl 与目录缓存。
      const committed = patchStoredSettings({
        [ENABLED_MODEL_IDS_FIELD]: value as string[],
        [CONTEXT_BUDGETS_FIELD]: budgets,
        ...refreshPatch,
        ...rewardsPatch,
      }, storePath);
      enabledIds = committed.enabledModelIds;
      contextBudgets = committed.contextBudgets;
      if (committed.accountRefreshSeconds !== undefined) accountRefresh = committed.accountRefreshSeconds;
      if (committed.autoSignin !== undefined) autoSignin = committed.autoSignin;
      if (committed.autoDraw !== undefined) autoDraw = committed.autoDraw;
      // 若用户刚开启自动签到/抽奖，重置「每天一次」标记，使本次会话即可执行。
      if (rawAutoSignin === true || rawAutoDraw === true) rewardsRanDay = null;
      json(res, 200, {
        ok: true,
        value: {
          [ENABLED_MODEL_IDS_FIELD]: committed.enabledModelIds ?? [],
          [CONTEXT_BUDGETS_FIELD]: committed.contextBudgets ?? {},
          [ACCOUNT_REFRESH_FIELD]: committed.accountRefreshSeconds ?? accountRefresh,
          [AUTO_SIGNIN_FIELD]: committed.autoSignin ?? autoSignin,
          [AUTO_DRAW_FIELD]: committed.autoDraw ?? autoDraw,
        },
      });
    } catch {
      json(res, 500, { ok: false, error: "write failed" });
    }
  };

  /** 签到/抽奖路由：GET 只读状态；POST 手动触发（body.action = signin|draw|both）。 */
  const rewardsHandler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== "GET" && req.method !== "POST") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    const write = req.method === "POST";
    if (!guard(req, res, write)) return;
    if (!write) {
      await refreshRewards();
      const payload: RewardsResponse = {
        ok: true,
        rewards: rewardsSnapshot ?? {
          day: "", signedToday: null, totalSigninTimes: null,
          signinDone: false, drawDone: false, remainingDraws: null,
          lastPrize: null, physicalPrizeNotice: null,
          autoSignin, autoDraw, lastError: null,
        },
      };
      json(res, 200, payload);
      return;
    }
    if (rewardsBusy !== null) {
      await rewardsBusy;
    }
    let body: unknown;
    try { body = await readJsonBody(req); } catch { body = undefined; }
    const requested = ((body as Record<string, unknown> | null) ?? {})["action"];
    const which = requested === "signin" || requested === "draw" ? requested : "both";
    const pending = (async () => {
      const result = await runRewards(
        { autoSignin: which === "both" || which === "signin", autoDraw: which === "both" || which === "draw" },
        rewardsOpts(),
        which === "both" ? "auto" : which,
      );
      const snapshot = await refreshRewards();
      const error = result.error
        ?? (result.signin === "failed" || result.draw === "failed" ? "operation-failed" : null);
      const payload: RewardsResponse = {
        ok: error === null,
        ...(error ? { error } : {}),
        rewards: snapshot,
        action: which === "both" ? "both" : which,
      };
      json(res, error === null ? 200 : 200, payload);
    })().finally(() => { rewardsBusy = null; });
    rewardsBusy = pending;
    await pending;
  };

  ctx.inject(["webServer"], (webCtx: HostContext) => {
    const server = webCtx.webServer;
    if (!server) return;
    const releases: (() => void)[] = [];
    try {
      releases.push(server.register({ kind: "exact", path: CATALOG_ROUTE, handler: catalogHandler }));
      releases.push(server.register({ kind: "exact", path: STATUS_ROUTE, handler: statusHandler }));
      releases.push(server.register({ kind: "exact", path: SAVE_ROUTE, handler: saveHandler }));
      releases.push(server.register({ kind: "exact", path: CONNECT_ROUTE, handler: connectHandler }));
      releases.push(server.register({ kind: "exact", path: REWARDS_ROUTE, handler: rewardsHandler }));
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

  // 启动即尝试本机自动发现；失败时保留 last-good 缓存与手填回退。
  void sync();
  // 启动即刷新签到/抽奖只读状态；开启自动开关时，每天首次加载自动执行一次（不阻塞启动）。
  void refreshRewards().then(() => autoRunRewards());
}

export default { name, inject, apply };
