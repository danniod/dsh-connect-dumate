/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照
 * 参考了什么：本机已登录会话的只读取证、进程内 secret 注入、诊断信息脱敏的做法
 * 改动了什么：收紧为只读：不刷新凭据、不写任何文件、不打印 token 或请求头值；
 *             uin 与昵称一律以 <uin> / <nickname> 占位；诊断只返回键名、可达性与状态码，绝不返回响应体；
 *             只发 GET 且拒绝带 query/fragment 或含敏感动词的路径。
 */

export const REDACTED = "<redacted>";
export const UIN = "<uin>";
export const NICKNAME = "<nickname>";

const SECRET_PARTS = ["token", "secret", "credential", "auth", "authorization", "inappkey", "cookie", "apikey"];
const PERSON_PARTS = ["uin", "uid", "userid", "bceuserid", "bceaccountid", "nickname", "displayname", "profileid"];

export function normKey(key: string): string {
  let out = "";
  for (const ch of key.toLowerCase()) {
    if ((ch >= "a" && ch <= "z") || (ch >= "0" && ch <= "9")) out += ch;
  }
  return out;
}

function matches(key: string, parts: readonly string[]): boolean {
  const n = normKey(key);
  return parts.some((p) => n.includes(p));
}

/** 只把字段名映射为安全标签，从不携带任何值。 */
export function redactFieldKey(key: string): string {
  if (matches(key, SECRET_PARTS)) return REDACTED;
  if (matches(key, PERSON_PARTS)) {
    const n = normKey(key);
    return n.includes("nick") || n.includes("display") ? NICKNAME : UIN;
  }
  return key;
}

export function safeFieldKeys(record: Record<string, unknown>): readonly string[] {
  return Object.keys(record).map(redactFieldKey);
}

/** 身份占位：无论上游给出什么，诊断只返回占位符，不泄漏 uin / 昵称。 */
export function desensitiseIdentity(): { uin: string; nickname: string } {
  return { uin: UIN, nickname: NICKNAME };
}

const FORBIDDEN_PATH_WORDS = [
  "refresh", "renew", "login", "logout", "signin", "signout", "oauth",
  "token", "write", "save", "update", "delete", "create", "reset", "grant"
];

/** 只读路径闸门：拒绝 query/fragment 与任何写/凭据动作。 */
export function assertReadOnlyPath(path: string): void {
  if (path.includes("?") || path.includes("#")) {
    throw new Error("read-only probe: query/fragment is not allowed");
  }
  const lower = path.toLowerCase();
  for (const word of FORBIDDEN_PATH_WORDS) {
    if (lower.includes(word)) {
      throw new Error("read-only probe: mutating or credential path is not allowed");
    }
  }
}

export interface Reachability {
  reachable: boolean;
  status: number | null;
}

/** 只发 GET，不读响应体、不打印任何值，仅回可达性与状态码。 */
export async function readOnlyReachability(
  baseUrl: string,
  path: string,
  timeoutMs: number,
  fetchImpl: typeof fetch = fetch
): Promise<Reachability> {
  assertReadOnlyPath(path);
  const root = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  try {
    const res = await fetchImpl(root + path, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs)
    });
    return { reachable: res.ok, status: res.status };
  } catch {
    return { reachable: false, status: null };
  }
}
