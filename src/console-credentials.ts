/**
 * DuMate console 会话凭据读取（只读、仅内存）。
 *
 * 技术依据（来自 DuMate app.asar 静态分析）：
 * - 主进程 console-client.js 的 bceConsoleRequest 使用的 cookie 来自 getDecryptedCookies()，
 *   即读取 userData/auth.json 的 cookies 字段并用 .cookie-key 解密，而不是 Chromium SQLite。
 * - crypto/cookie.js：密文格式 base64(iv(12) || authTag(16) || ciphertext)，AES-256-GCM，密钥为 .cookie-key 的 32 字节。
 * - cookie.js：
 *     extractCsrfToken(cookies, hostname) = bce-user-info cookie 值去引号；
 *     buildCookieHeader(cookies, hostname) = 过滤同域 cookie，值去引号后若含 :|;= 或空白则用引号包裹，拼成 name=value; ...
 *
 * 隐私边界：
 * - 本模块只服务「用户已显式启用的自动签到/抽奖」；读取的 cookie 仅用于拼接本次请求头，绝不落盘、绝不写入日志、
 *   绝不经任何路由回显给浏览器；对外状态只包含布尔值/计数/本地日键，不含任何凭据值。
 * - 所有操作都是只读磁盘读取；本模块不修改 auth.json / .cookie-key。
 *
 * 参考了谁：无第三方参考实现
 * 参考了什么：DuMate app.asar 内 console-client.js / cookie.js / crypto/cookie.js 的只读口径（经静态分析，非源码借用）
 * 改动了什么：实现本机 auth.json 会话 cookie 的只读解密与同域 Cookie 头/csrf 拼接，全程仅内存、不缓存、不回显、不落盘。
 */
import { readFileSync } from "node:fs";
import { createDecipheriv } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

/** 已解密的单个 cookie（仅内存）。 */
export interface ConsoleCookie {
  name: string;
  value: string;
  domain: string;
  path?: string;
  hostOnly?: boolean;
}

export interface ConsoleCredentials {
  cookieStr: string;
  csrftoken: string | null;
  /** 供诊断展示：已加载的 cookie 数量，不含任何值。 */
  cookieCount: number;
}

const CONSOLE_HOSTNAME = "console.bce.baidu.com";

/** DuMate 用户数据目录（可通过环境变量覆盖，便于测试与自托管）。 */
export function userDataDir(): string {
  return process.env.DUMATE_USER_DATA_DIR || join(homedir(), "Library", "Application Support", "qianfan-desktop-app");
}

function unquote(value: string): string {
  return value.replace(/^["']+|["']+$/g, "");
}

function domainMatches(cookie: ConsoleCookie, hostname: string): boolean {
  const domain = cookie.domain.replace(/^\./, "").toLowerCase();
  if (domain === "") return false;
  return hostname === domain || hostname.endsWith("." + domain);
}

/** 复刻 buildCookieHeader：过滤同域 cookie，值去引号后按需加引号。 */
export function buildCookieHeader(cookies: readonly ConsoleCookie[], hostname: string): string {
  const parts: string[] = [];
  for (const cookie of cookies) {
    if (!cookie.name || !domainMatches(cookie, hostname)) continue;
    let value = unquote(cookie.value);
    if (/[:|;=\s]/.test(value)) value = '"' + value + '"';
    parts.push(cookie.name + "=" + value);
  }
  return parts.join("; ");
}

/** 复刻 extractCsrfToken：bce-user-info 值去引号。 */
export function extractCsrfToken(cookies: readonly ConsoleCookie[], hostname: string): string | null {
  for (const cookie of cookies) {
    if (cookie.name === "bce-user-info" && domainMatches(cookie, hostname)) {
      return unquote(cookie.value) || null;
    }
  }
  return null;
}

/** 只读取并解密一份快照；不缓存、不写盘。失败抛出带类别的 Error，不携带任何凭据内容。 */
export function loadConsoleCookies(dir: string = userDataDir()): ConsoleCookie[] {
  const authPath = join(dir, "auth.json");
  const keyPath = join(dir, ".cookie-key");
  let auth: unknown;
  let key: Buffer;
  try {
    auth = JSON.parse(readFileSync(authPath, "utf8"));
    key = readFileSync(keyPath);
  } catch {
    throw new Error("console credentials unavailable");
  }
  if (key.length !== 32) throw new Error("console credentials unavailable");
  const encrypted = (auth as Record<string, unknown> | null)?.["cookies"];
  if (typeof encrypted !== "string" || encrypted.length === 0) {
    throw new Error("console credentials unavailable");
  }
  try {
    const raw = Buffer.from(encrypted, "base64");
    if (raw.length < 28) throw new Error("short ciphertext");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    const cookies = JSON.parse(plain) as unknown;
    if (!Array.isArray(cookies)) throw new Error("invalid cookie payload");
    const out: ConsoleCookie[] = [];
    for (const item of cookies) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.name !== "string" || typeof rec.value !== "string" || typeof rec.domain !== "string") continue;
      out.push({
        name: rec.name,
        value: rec.value,
        domain: rec.domain,
        ...(typeof rec.path === "string" ? { path: rec.path } : {}),
        ...(typeof rec.hostOnly === "boolean" ? { hostOnly: rec.hostOnly } : {}),
      });
    }
    return out;
  } catch {
    throw new Error("console credentials unavailable");
  }
}

/** 一次性构造可直接发往 console.bce.baidu.com 的请求头片段（仅内存）。 */
export function consoleRequestHeaders(dir: string = userDataDir()): ConsoleCredentials {
  const cookies = loadConsoleCookies(dir);
  const cookieStr = buildCookieHeader(cookies, CONSOLE_HOSTNAME);
  if (!cookieStr) throw new Error("console credentials unavailable");
  return {
    cookieStr,
    csrftoken: extractCsrfToken(cookies, CONSOLE_HOSTNAME),
    cookieCount: cookies.length,
  };
}
