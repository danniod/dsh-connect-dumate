/**
 * 参考了谁：无第三方参考实现（本机 DuMate 桌面端运行时取证由本仓库自行完成）
 * 参考了什么：/Applications/DuMate.app/Contents/Resources/app.asar 内 build-ts-electron/lib/crypto/inapp-key.js、
 *             main-inapp-key-header.js、bridge/ipc/auth/profile-summary.js 的公开契约；运行时 XDG opencode.json、auth.json、
 *             /api/dumate/points/quota_overview 与 /api/dumate/points/remaining 的实际字段形态
 * 改动了什么：只读取证本机已登录 DuMate 的当前 Inapp Key、回环端口、登录状态、实时积分与模型目录；Key 只在内存中经返回值传递，
 *             绝不打印/落盘；所有 HTTP 仅回环 GET + 超时 + 只读路径闸门；账号只投影公开登录状态且恒用 <uin>/<nickname> 占位，
 *             不读 cookie / .cookie-key / 任何 .db；IO 全部可注入，测试不接触真实 home 与真实网络；非 darwin 直接停用自动发现；
 *             electron.log 会持续增长并在 ~5 MiB 轮转，故按 mtime 从新到旧扫描最多 3 个日志（每个上限 8 MiB 全文），
 *             取能回环 /health 验证通过的最新 Key，避免把启动时的 env dump 挤到尾部之外或误用重启前的旧 Key。
 */
import { readFileSync, openSync, closeSync, statSync, readdirSync, readSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { desensitiseIdentity, assertReadOnlyPath } from "./credentials";
import { normaliseLoopbackBaseUrl } from "./connection";
import { parseLocalProviderConfig, parseLiveProvider } from "./catalog";
import type {
  DumateModel, DumateAccountSnapshot, DumateCreditsSnapshot, CatalogSource,
} from "./contract";

export const LOG_SCAN_BYTES = 8 * 1024 * 1024;
export const MAX_LOG_FILES = 3;
export const CONFIG_MAX_BYTES = 1024 * 1024;
export const PORT_MIN = 52000;
export const PORT_MAX = 52999;
export const HEALTH_TIMEOUT_MS = 1500;
export const QUOTA_TIMEOUT_MS = 3000;

const APP_SUPPORT = join("Library", "Application Support", "qianfan-desktop-app");
const KEY_PATTERN = /DUMATE_INAPP_KEY:\s*'([a-f0-9]{64})'/g;
const PORT_PATTERN = /--port=(\d{4,5})/g;

export function extractInAppKey(logText: string): string | null {
  return extractInAppKeyCandidates(logText).at(-1) ?? null;
}

/** 保留每次 env dump 的 Key；调用方按「最新可用」逐个做回环验证，绝不输出这些值。 */
export function extractInAppKeyCandidates(logText: string): string[] {
  const out: string[] = [];
  let match: RegExpExecArray | null;
  KEY_PATTERN.lastIndex = 0;
  while ((match = KEY_PATTERN.exec(logText)) !== null) {
    const value = match[1];
    if (typeof value === "string" && !out.includes(value)) out.push(value);
  }
  return out;
}

export function extractServicePorts(logText: string): number[] {
  const out: number[] = [];
  let match: RegExpExecArray | null;
  PORT_PATTERN.lastIndex = 0;
  while ((match = PORT_PATTERN.exec(logText)) !== null) {
    const port = Number(match[1]);
    if (port >= PORT_MIN && port <= PORT_MAX && !out.includes(port)) out.push(port);
  }
  return out;
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function epoch(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function unconnectedAccount(): DumateAccountSnapshot {
  const identity = desensitiseIdentity();
  return {
    connected: false, loginType: null, lastLogin: null, lastSuccessfulLoginAt: null,
    isActive: false, uin: identity.uin, nickname: identity.nickname,
  };
}

/** 按 activeProfileId 选 profile，只拷贝公开登录状态；bceUserId / displayName / encryptedCookies 一律不投影。 */
export function projectAccount(payload: unknown): DumateAccountSnapshot {
  const fallback = unconnectedAccount();
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return fallback;
  const record = payload as Record<string, unknown>;
  const profiles = record["accountProfiles"];
  if (!Array.isArray(profiles)) return fallback;
  const activeId = record["activeProfileId"];
  const objects = profiles.filter((p) => p && typeof p === "object" && !Array.isArray(p)) as Record<string, unknown>[];
  const profile = objects.find((p) => p["profileId"] === activeId) ?? objects[0];
  if (profile === undefined) return fallback;
  const loginType = typeof profile["loginType"] === "string" && profile["loginType"].length > 0
    ? profile["loginType"] as string : null;
  return {
    connected: loginType !== null,
    loginType,
    lastLogin: epoch(profile["lastLogin"]),
    lastSuccessfulLoginAt: epoch(profile["lastSuccessfulLoginAt"]),
    isActive: typeof activeId === "string" && profile["profileId"] === activeId,
    uin: fallback.uin,
    nickname: fallback.nickname,
  };
}

export function emptyCredits(): DumateCreditsSnapshot {
  return {
    availablePoints: null, totalPoints: null, usedPoints: null, hasRemainingPoints: null,
    throttled: null, isSubscribed: null, syncedAt: null, stale: false, error: null,
  };
}

export function parseQuotaOverview(payload: unknown, remaining: unknown, now: number): DumateCreditsSnapshot {
  const blank = emptyCredits();
  const failed = { ...blank, error: "upstream-unavailable", stale: true, syncedAt: now };
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return failed;
  const result = (payload as Record<string, unknown>)["result"];
  if (!result || typeof result !== "object" || Array.isArray(result)) return failed;
  const rec = result as Record<string, unknown>;
  const total = finiteNumber(rec["totalPoints"]);
  const used = finiteNumber(rec["usedPoints"]);
  if (total === null || used === null || total < 0 || used < 0) return failed;
  const throttle = rec["modelThrottleInfo"];
  const throttled = throttle && typeof throttle === "object" && !Array.isArray(throttle)
    ? (throttle as Record<string, unknown>)["throttled"] === true : null;
  const subscribed = typeof rec["isSubscribed"] === "boolean" ? rec["isSubscribed"] as boolean : null;
  const remainingRec = remaining && typeof remaining === "object" && !Array.isArray(remaining)
    ? remaining as Record<string, unknown> : {};
  const hasRemaining = typeof remainingRec["hasRemainingPoints"] === "boolean"
    ? remainingRec["hasRemainingPoints"] as boolean : null;
  return {
    availablePoints: Math.max(0, total - used),
    totalPoints: total,
    usedPoints: used,
    hasRemainingPoints: hasRemaining,
    throttled,
    isSubscribed: subscribed,
    syncedAt: now,
    stale: false,
    error: null,
  };
}

/** 从运行时 opencode.json 的 provider.*.options.baseURL 取回环基址；非回环一律拒绝。 */
export function pickLoopbackBaseUrl(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const providers = (payload as Record<string, unknown>)["provider"];
  if (!providers || typeof providers !== "object" || Array.isArray(providers)) return null;
  for (const value of Object.values(providers as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const options = (value as Record<string, unknown>)["options"];
    if (!options || typeof options !== "object" || Array.isArray(options)) continue;
    const base = normaliseLoopbackBaseUrl((options as Record<string, unknown>)["baseURL"]);
    if (base !== null) return base;
  }
  return null;
}

export interface DiscoveryIO {
  platform: string;
  homeDir: string;
  readTail(path: string, maxBytes: number): string | null;
  readJson(path: string, maxBytes: number): unknown;
  listLogFiles(): readonly string[];
  listConfigFiles(): readonly string[];
  fetch: typeof fetch;
  now(): number;
}

export function defaultDiscoveryIO(): DiscoveryIO {
  return {
    platform: process.platform,
    homeDir: homedir(),
    readTail(path, maxBytes) {
      try {
        const size = statSync(path).size;
        const length = Math.min(size, maxBytes);
        if (length <= 0) return null;
        const buffer = Buffer.alloc(length);
        const fd = openSync(path, "r");
        try { readSync(fd, buffer, 0, length, size - length); } finally { closeSync(fd); }
        return buffer.toString("utf8");
      } catch { return null; }
    },
    readJson(path, maxBytes) {
      try {
        if (statSync(path).size > maxBytes) return null;
        return JSON.parse(readFileSync(path, "utf8")) as unknown;
      } catch { return null; }
    },
    listLogFiles() {
      const dir = join(homedir(), APP_SUPPORT, "log");
      try {
        return readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && /^electron\.log(\.\d+)?$/.test(entry.name))
          .map((entry) => join(dir, entry.name))
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs || a.localeCompare(b))
          .slice(0, MAX_LOG_FILES);
      } catch { return []; }
    },
    listConfigFiles() {
      const root = join(homedir(), APP_SUPPORT, "qianfan_desk_xdg");
      try {
        return readdirSync(root, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => join(root, entry.name, "config", "opencode", "opencode.json"))
          .filter((path) => { try { statSync(path); return true; } catch { return false; } })
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      } catch { return []; }
    },
    fetch: (input, init) => fetch(input, init),
    now: () => Date.now(),
  };
}

export interface DiscoveryResult {
  ok: boolean;
  error: string | null;
  baseUrl: string;
  /** 当前 Inapp Key：只在内存里传递给调用方，绝不打印、落盘或进入 HTTP 响应。 */
  inappKey: string;
  mainPort: number | null;
  opencodePort: number | null;
  account: DumateAccountSnapshot;
  credits: DumateCreditsSnapshot;
  models: readonly DumateModel[];
  source: CatalogSource;
}

function blankResult(): DiscoveryResult {
  return {
    ok: false, error: null, baseUrl: "", inappKey: "", mainPort: null, opencodePort: null,
    account: unconnectedAccount(), credits: emptyCredits(), models: [], source: "cache",
  };
}

function discoveryHeaders(key: string): Record<string, string> {
  return { accept: "application/json", "X-Dumate-Inapp-Key": key };
}

function isJsonResponse(res: Response): boolean {
  try {
    if (!res.ok) return false;
    const type = (res.headers?.get?.("content-type") ?? "").toLowerCase();
    // 有 Content-Type 时排除 SPA fallback 的 200 HTML；缺失时交给后续 JSON/形状校验。
    return type === "" || type.includes("json");
  } catch { return false; }
}

/** 回环 health 必须 200 + JSON + 含 controlPlane/opencode，避免把 SPA fallback 的 200 HTML 当成服务端。 */
export async function verifyHealth(io: DiscoveryIO, port: number, key: string): Promise<boolean> {
  const path = "/health";
  try {
    assertReadOnlyPath(path);
    const res = await io.fetch("http://127.0.0.1:" + String(port) + path, {
      method: "GET", redirect: "error", cache: "no-store", headers: discoveryHeaders(key),
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    if (!isJsonResponse(res)) return false;
    const body = await res.json() as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) return false;
    const rec = body as Record<string, unknown>;
    return "controlPlane" in rec || "opencode" in rec;
  } catch { return false; }
}

async function fetchJson(io: DiscoveryIO, url: string, key: string, timeoutMs: number): Promise<unknown> {
  try {
    if (normaliseLoopbackBaseUrl(url) === null) return null;
    assertReadOnlyPath(new URL(url).pathname);
    const res = await io.fetch(url, {
      method: "GET", redirect: "error", cache: "no-store", headers: discoveryHeaders(key),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!isJsonResponse(res)) return null;
    return await res.json() as unknown;
  } catch { return null; }
}

async function fetchCredits(io: DiscoveryIO, origin: string, key: string): Promise<DumateCreditsSnapshot> {
  const [overview, remaining] = await Promise.all([
    fetchJson(io, origin + "/api/dumate/points/quota_overview", key, QUOTA_TIMEOUT_MS),
    fetchJson(io, origin + "/api/dumate/points/remaining", key, QUOTA_TIMEOUT_MS),
  ]);
  return parseQuotaOverview(overview, remaining, io.now());
}

/** opencode SPA 的 /provider 是 2×2 精简视图，只在运行时配置文件缺失时作为回退。 */
async function fetchLiveProvider(io: DiscoveryIO, ports: readonly number[], key: string): Promise<readonly DumateModel[]> {
  for (const port of ports) {
    const url = "http://127.0.0.1:" + String(port) + "/provider";
    const payload = await fetchJson(io, url, key, QUOTA_TIMEOUT_MS);
    const models = parseLiveProvider(payload);
    if (models.length > 0) return models;
  }
  return [];
}

export async function discoverLocalState(io: DiscoveryIO): Promise<DiscoveryResult> {
  const blank = blankResult();
  if (io.platform !== "darwin") return { ...blank, error: "unsupported-platform" };
  const root = join(io.homeDir, APP_SUPPORT);
  const account = projectAccount(io.readJson(join(root, "auth.json"), CONFIG_MAX_BYTES));
  const configs = io.listConfigFiles();
  const first = configs.length > 0 ? configs[0] : undefined;
  const config = typeof first === "string" ? io.readJson(first, CONFIG_MAX_BYTES) : null;
  let sawKey = false;
  let sawPorts = false;
  let selected: { key: string; ports: readonly number[]; mainPort: number } | null = null;
  // 日志按 mtime 从新到旧；同一文件内 Key 取最后一次 env dump，逐个用回环 /health 验活。
  for (const logPath of io.listLogFiles()) {
    const logText = io.readTail(logPath, LOG_SCAN_BYTES);
    if (logText === null) continue;
    const candidates = extractInAppKeyCandidates(logText).reverse();
    if (candidates.length === 0) continue;
    sawKey = true;
    const ports = extractServicePorts(logText);
    if (ports.length === 0) continue;
    sawPorts = true;
    for (const key of candidates) {
      for (const port of ports) {
        if (await verifyHealth(io, port, key)) {
          selected = { key, ports, mainPort: port };
          break;
        }
      }
      if (selected !== null) break;
    }
    if (selected !== null) break;
  }
  if (selected === null) {
    return { ...blank, error: sawKey && sawPorts ? "duMate-not-running" : "credentials-unavailable", account };
  }
  const { key: inappKey, ports, mainPort } = selected;
  const fallback = normaliseLoopbackBaseUrl("http://127.0.0.1:" + String(mainPort) + "/api/qianfanproxy/v1");
  const configured = pickLoopbackBaseUrl(config);
  let baseUrl = fallback;
  if (configured !== null) {
    try {
      if (new URL(configured).origin === "http://127.0.0.1:" + String(mainPort)) baseUrl = configured;
    } catch { /* 交由 fallback */ }
  }
  if (baseUrl === null) return { ...blank, error: "host-not-loopback", account };
  let origin: string;
  try { origin = new URL(baseUrl).origin; } catch { return { ...blank, error: "host-not-loopback", account }; }
  const credits = await fetchCredits(io, origin, inappKey);
  let models = parseLocalProviderConfig(config);
  let source: CatalogSource = "local-config";
  if (models.length === 0) {
    models = await fetchLiveProvider(io, ports.filter((port) => port !== mainPort), inappKey);
    source = models.length > 0 ? "live-provider" : "cache";
  }
  return {
    ok: true, error: null, baseUrl, inappKey, mainPort,
    opencodePort: ports.find((port) => port !== mainPort) ?? null,
    account, credits, models, source,
  };
}
