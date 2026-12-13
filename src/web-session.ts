/**
 * 参考了谁：dumate2api（MIT, wearetheone777）src/web-pool.js @ db5c434
 * 参考了什么：GET {host}/api/dumate/app/token/get 带 Cookie 换模型 token（响应 {result:{token,expired_at}}）、提前 5 分钟刷新、
 *             并发共享同一 promise、401 清缓存；用户信息 GET {host}/api/dumate/user/info；双域容灾（dumate.baidu.com 与 console.bce.baidu.com）。
 * 改动了什么：只保留云端账号池所需的按账号换票/选号/用户信息读取，不移植惩罚/冷却/熔断；Cookie 与 token 只在内存与插件设置文件之间传递，
 *             任何公开响应都不回显；超时 15 秒；账号列表与调度由宿主（index.ts）持有，本模块只负责按账号取票与公开投影。
 */
import type { CloudAccount, CloudAccountPublic } from "./contract";

/** DuMate Web 端主域：www.dumate.cn 已 301 到该域，旧域部分接口只回空 body，故不再作为首选。 */
export const WEB_HOST = "https://dumate.baidu.com";
/** 换票/用户信息的主机顺序：主域优先，console 作为容灾。 */
const WEB_HOSTS = [WEB_HOST, "https://console.bce.baidu.com"];
const TOKEN_PATH = "/api/dumate/app/token/get";
const USER_PATH = "/api/dumate/user/info";
const REFRESH_SKEW_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 15_000;
const FALLBACK_TTL_MS = 50 * 60 * 1000;

export interface WebUserInfo {
  uid: string;
  nickname: string;
}

interface AccountRuntime {
  cached: { token: string; expiresAt: number } | null;
  inflight: Promise<TokenExchange> | null;
}

/**
 * 换票结果：必须把「登录态失效」与「网络/上游暂时不可用」分开——
 * 前者要提示用户重新登录，后者只值得重试，混为一谈会让用户白跑一次登录。
 */
export type TokenExchange =
  | { kind: "ok"; token: string }
  | { kind: "session-expired" }
  | { kind: "unavailable" };

export interface CloudTokenPool {
  /** 按账号取当前有效 token：命中缓存直接返回，否则带该账号 Cookie 换票；Cookie 失效返回 undefined。 */
  getTokenForAccount(account: CloudAccount): Promise<string | undefined>;
  /** 同上的细分结果：区分登录态失效与暂时不可用，供账号状态与目录刷新提示使用。 */
  exchangeToken(account: CloudAccount): Promise<TokenExchange>;
  /** 上游 401 时清掉指定账号的内存缓存，等待下次 getTokenForAccount 重新换票。 */
  invalidate(id: string): void;
  /** 读取账号公开用户信息（uid/nickname）；Cookie 失效返回 undefined，绝不回显原始响应。 */
  readUserInfo(account: CloudAccount): Promise<WebUserInfo | undefined>;
  /** 把账号转成公开投影（不含 Cookie）；activeId 用于标记活跃账号。 */
  toPublic(account: CloudAccount, activeId: string | null): CloudAccountPublic;
}

function okResultOf(body: unknown): Record<string, unknown> | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const record = body as Record<string, unknown>;
  const result = record["result"];
  if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
  return result as Record<string, unknown>;
}

async function fetchWithCookie(
  fetchImpl: typeof fetch,
  host: string,
  path: string,
  cookie: string,
): Promise<Response | undefined> {
  try {
    return await fetchImpl(host + path, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: { accept: "application/json", cookie },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return undefined;
  }
}

/** 从 token/get 响应解析 {token,expired_at}；格式非法返回 undefined。 */
function parseTokenResult(body: unknown): { token: string; expiresAt: number } | undefined {
  const result = okResultOf(body);
  if (result === undefined) return undefined;
  const token = result["token"];
  const expiredAt = result["expired_at"];
  if (typeof token !== "string" || token.length === 0) return undefined;
  const parsed = typeof expiredAt === "number" && Number.isFinite(expiredAt)
    ? expiredAt
    : typeof expiredAt === "string" && expiredAt.trim() !== "" ? Date.parse(expiredAt) : NaN;
  const fallback = Date.now() + FALLBACK_TTL_MS;
  return { token, expiresAt: Number.isFinite(parsed) && parsed > Date.now() ? parsed : fallback };
}

/** 创建云端账号池 token 管理器：按账号 id 缓存，双域换票，公开投影不含 Cookie。 */
export function createCloudTokenPool(fetchImpl: typeof fetch = fetch): CloudTokenPool {
  const runtimes = new Map<string, AccountRuntime>();

  const runtimeOf = (id: string): AccountRuntime => {
    const existing = runtimes.get(id);
    if (existing) return existing;
    const created: AccountRuntime = { cached: null, inflight: null };
    runtimes.set(id, created);
    return created;
  };

  const exchange = async (account: CloudAccount, runtime: AccountRuntime): Promise<TokenExchange> => {
    let last: Response | undefined;
    // 任一域名明确回 401/403 即视为登录态失效；两个域名都只是不可达/异常才算暂时不可用。
    let expired = false;
    for (const host of WEB_HOSTS) {
      const response = await fetchWithCookie(fetchImpl, host, TOKEN_PATH, account.cookie);
      if (response === undefined) continue;
      if (!response.ok) {
        last = response;
        await response.body?.cancel().catch(() => {});
        if (response.status === 401 || response.status === 403) { expired = true; continue; }
        continue;
      }
      let parsed: { token: string; expiresAt: number } | undefined;
      try {
        parsed = parseTokenResult(await response.json());
      } catch {
        parsed = undefined;
      }
      if (parsed !== undefined) {
        if (runtimes.get(account.id) !== runtime) return { kind: "unavailable" };
        runtime.cached = parsed;
        return { kind: "ok", token: parsed.token };
      }
      last = response;
    }
    await last?.body?.cancel().catch(() => {});
    return { kind: expired ? "session-expired" : "unavailable" };
  };

  return {
    async exchangeToken(account: CloudAccount): Promise<TokenExchange> {
      const runtime = runtimeOf(account.id);
      if (runtime.cached !== null && runtime.cached.expiresAt - Date.now() > REFRESH_SKEW_MS) {
        return { kind: "ok", token: runtime.cached.token };
      }
      if (runtime.inflight !== null) return runtime.inflight;
      const pending = exchange(account, runtime).finally(() => { runtime.inflight = null; });
      runtime.inflight = pending;
      const result = await pending;
      if (result.kind !== "ok") runtime.cached = null;
      return result;
    },
    async getTokenForAccount(account: CloudAccount): Promise<string | undefined> {
      const result = await this.exchangeToken(account);
      return result.kind === "ok" ? result.token : undefined;
    },
    invalidate(id: string): void {
      runtimes.delete(id);
    },
    async readUserInfo(account: CloudAccount): Promise<WebUserInfo | undefined> {
      for (const host of WEB_HOSTS) {
        const response = await fetchWithCookie(fetchImpl, host, USER_PATH, account.cookie);
        if (response === undefined) continue;
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          continue;
        }
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          continue;
        }
        const result = okResultOf(body);
        if (result === undefined) continue;
        const uid = result["uid"] ?? result["userId"];
        const nickname = result["nickname"] ?? result["displayName"] ?? result["name"];
        if (typeof uid !== "string" && typeof uid !== "number") continue;
        const nicknameText = typeof nickname === "string" && nickname.trim() !== "" ? nickname.trim() : "<nickname>";
        return { uid: String(uid), nickname: nicknameText.slice(0, 64) };
      }
      return undefined;
    },
    toPublic(account: CloudAccount, activeId: string | null): CloudAccountPublic {
      return {
        id: account.id,
        enabled: account.enabled,
        ...(account.autoCheckIn === true ? { autoCheckIn: true } : {}),
        ...(account.autoDraw === true ? { autoDraw: true } : {}),
        uid: account.uid ?? "<uid>",
        nickname: account.nickname ?? "<nickname>",
        lastUsedAt: account.lastUsedAt ?? null,
        lastError: account.lastError ?? null,
        active: account.id === activeId,
        configured: account.uid !== undefined || account.nickname !== undefined,
      };
    },
  };
}
