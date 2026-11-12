/**
 * 参考了谁：corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照；dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dsh-connect-doubao（MIT, Wahwayhale）——路由护栏旁证
 * 参考了什么：宿主插件入口的 registerAdapter / registerConfigurableProviders / registerModelDiscovery / ctx.effect 释放链，
 *             经 ctx.inject(["webServer"]) 注册回环目录/状态/保存路由的装配顺序，以及逐模型 contextBudgets 字典的设置形态
 * 改动了什么：settingsNs 固定为独立的 CORDIS_ROW_ID，不再读取 Loader 条目 id；Config 与状态/保存路由同时承载逐模型本地 DSH 上下文预算，
 *             发现目录用 effectiveContextWindow 换算 contextWindow；上游 /v3/config 仍只发 GET 且合并 attributionHeaders()；
 *             保存以插件自有文件为权威写入并读回确认，闭合字段白名单 + 回环 Origin + 写专用头；路由响应不含任何凭据值；
 *             webServer 未挂载期间由卡片按 404/503 自行退避重试；未对真实宿主/SDK 运行时验证。
 */
import z from "@deepseek-ai/schemastery";
import { attributionHeaders } from "@deepseek-ai/dsh-llm";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  PLUGIN_ID, PLUGIN_NAME, CORDIS_ROW_ID, DUMATE_PROVIDER,
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD,
  type DumateModel, type DumateCatalogSnapshot,
} from "./contract";
import { parseUpstreamConfig, summariseCatalog, toDiscoveredModels } from "./catalog";
import { normaliseContextBudgets, strictContextBudgets } from "./context-budget";
import {
  DumateAdapter,
  DUMATE_BASE_URL_ENV, DUMATE_INAPP_KEY_ENV, DUMATE_CONFIG_PATH_ENV, DUMATE_CONFIG_TIMEOUT_ENV,
  DEFAULT_CONFIG_PATH, DEFAULT_CONFIG_TIMEOUT_MS,
} from "./provider";
import { assertReadOnlyPath, desensitiseIdentity } from "./credentials";
import { readStoredSettings, writeStoredSettings, settingsFilePath } from "./settings-store";

/** 宿主面按本机已安装 SDK 声明建模，未对真实宿主/SDK 运行时验证（A4）。 */
interface LlmLike {
  registerAdapter(providers: string[], adapter: DumateAdapter): () => void;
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
export const Config = z.object({
  [ENABLED_MODEL_IDS_FIELD]: z.array(z.string()).default([]).volatile()
    .description("Enabled DuMate model ids. Empty or absent means the whole upstream catalog is offered."),
  [CONTEXT_BUDGETS_FIELD]: z.dict(z.number().step(1).min(1)).default({}).volatile()
    .description("Per-model local DSH context budget. Absent means the default 200K tier; the model's native maximum is the only alternative."),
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

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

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
}

export function apply(ctx: HostContext, config: unknown = {}, options: ApplyOptions = {}): void {
  // 独立的 Cordis 行 id：绝不从 Loader 条目 id 或其它插件名派生。
  const settingsNs = CORDIS_ROW_ID;
  const storePath = options.settingsFile ?? settingsFilePath();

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

  const adapter = new DumateAdapter();
  let models: readonly DumateModel[] = [];
  let discoveredAt: number | null = null;
  let catalogError: string | null = null;

  const snapshot = (): DumateCatalogSnapshot => ({
    provider: DUMATE_PROVIDER,
    ...summariseCatalog(models),
    models,
    discoveredAt,
  });

  /** 唯一的「读上游」动作：GET、只读路径闸门、归属头、超时、不打印任何值。 */
  const refreshCatalog = async (): Promise<void> => {
    const baseUrl = process.env[DUMATE_BASE_URL_ENV];
    const inappKey = process.env[DUMATE_INAPP_KEY_ENV];
    const path = process.env[DUMATE_CONFIG_PATH_ENV] || DEFAULT_CONFIG_PATH;
    const rawTimeout = Number(process.env[DUMATE_CONFIG_TIMEOUT_ENV] ?? DEFAULT_CONFIG_TIMEOUT_MS);
    const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : DEFAULT_CONFIG_TIMEOUT_MS;
    if (!baseUrl) {
      models = [];
      adapter.setCatalog([]);
      discoveredAt = null;
      catalogError = "DUMATE_BASE_URL is not set";
      return;
    }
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
      catalogError = null;
    } catch {
      // 只回一个类别，不把 URL / 头 / 响应体带回浏览器。
      models = [];
      adapter.setCatalog([]);
      discoveredAt = null;
      catalogError = "upstream catalog unavailable";
    }
  };

  let adapterRelease: (() => void) | undefined;
  let directoryRelease: (() => void) | undefined;
  let discoveryRelease: (() => void) | undefined;
  try {
    adapterRelease = ctx.llm.registerAdapter([DUMATE_PROVIDER], adapter);
    directoryRelease = ctx.llm.registerConfigurableProviders([{
      provider: DUMATE_PROVIDER,
      displayName: PLUGIN_NAME,
      settingsNs,
      settingsPath: [],
      declared: false,
    }]);
    ctx.effect(() => () => {
      adapterRelease?.();
      directoryRelease?.();
      discoveryRelease?.();
    }, "dsh-connect-dumate: dispose");
    discoveryRelease = ctx.llm.registerModelDiscovery(settingsNs, async (request) => {
      if (request.provider !== undefined && request.provider !== DUMATE_PROVIDER) return [];
      await refreshCatalog();
      return toDiscoveredModels(models, enabledIds, contextBudgets);
    });
  } catch (error) {
    adapterRelease?.();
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
    await refreshCatalog();
    json(res, 200, { ok: catalogError === null, error: catalogError, ...snapshot() });
  };

  const statusHandler = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== "GET") {
      json(res, 405, { error: "method not allowed" });
      return;
    }
    if (!guard(req, res, false)) return;
    const current = readStoredSettings(storePath);
    json(res, 200, {
      ok: true,
      [ENABLED_MODEL_IDS_FIELD]: current.enabledModelIds ?? [],
      [CONTEXT_BUDGETS_FIELD]: current.contextBudgets ?? {},
      provider: DUMATE_PROVIDER,
      configured: Boolean(process.env[DUMATE_BASE_URL_ENV]) && Boolean(process.env[DUMATE_INAPP_KEY_ENV]),
      identity: desensitiseIdentity(),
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
    try {
      const committed = writeStoredSettings({
        [ENABLED_MODEL_IDS_FIELD]: value as string[],
        [CONTEXT_BUDGETS_FIELD]: budgets,
      }, storePath);
      enabledIds = committed.enabledModelIds;
      contextBudgets = committed.contextBudgets;
      json(res, 200, {
        ok: true,
        value: {
          [ENABLED_MODEL_IDS_FIELD]: committed.enabledModelIds ?? [],
          [CONTEXT_BUDGETS_FIELD]: committed.contextBudgets ?? {},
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
      releases.push(server.register({ kind: "exact", path: STATUS_ROUTE, handler: statusHandler }));
      releases.push(server.register({ kind: "exact", path: SAVE_ROUTE, handler: saveHandler }));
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

  void refreshCatalog();
}

export default { name, inject, apply };
