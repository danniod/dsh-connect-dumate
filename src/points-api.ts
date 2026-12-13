/**
 * 参考了谁：dumate2api（MIT, Copyright (c) 2026 dumate2api contributors）
 * 参考了什么：db5c434 的 src/dumate-web.js 中积分余额/流水/签到接口路径与请求头口径；字段按 DuMate 官方客户端映射
 * 改动了什么：仅实现余额与近 30 日流水的只读查询、逐账号签到；抽奖协议沿用本项目历史提交 32143c2:src/console-upstream.ts 的
 *             console.bce.baidu.com growth-plan/draw，先查剩余次数再抽、写占位防重复、北京时间每天一次；不打包上游源码，Cookie 不回显，错误折叠为固定文案；
 *             余额/流水按 pointsHosts 顺序换域重试（旧域 www.dumate.cn 对部分积分接口只回空 body）
 */
import { POINTS_PAGE_SIZE, roundPoints, type CloudAccount, type DrawResult, type PointsExpiry } from "./contract";
export { POINTS_PAGE_SIZE };
import { WEB_HOST } from "./web-session";

type PointsRecord = { time: string; description: string; amount: number; kind: "charge" | "usage"; expiresAt: string | null };
type Points = { balance: number | null; expiring: PointsExpiry | null; records: PointsRecord[] | null; total: number | null };
export type PointsSummary = { balance: number | null; expiring: PointsExpiry | null };
export type PointsQuery = { from?: string; to?: string; page?: number; limit?: number };
const consoleOrigin = "https://console.bce.baidu.com";
const checkInBase = consoleOrigin + "/api/dumate/points/";
/**
 * 余额/流水的主机顺序：Web 主域优先，console 兜底。
 * 旧域 www.dumate.cn 对 quota_overview / records/usage 只回 200 + 空 body，
 * 因此任一主机拿不到可解析载荷就换下一个，而不是把空响应当成余额为零。
 */
const pointsHosts = [WEB_HOST, consoleOrigin] as const;

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function numeric(value: unknown): number | null {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim() !== "")) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function payload(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error("bad status");
  const body = object(await response.json());
  if (body?.code !== 0 || body.success === false) throw new Error("bad body");
  const inner = object(body.result);
  if (!inner || !("code" in inner || "success" in inner || "result" in inner)) return body.result;
  if ((inner.code === undefined || inner.code === 0) && inner.success !== false) return inner.result;
  throw new Error("bad inner result");
}

async function request(account: CloudAccount, path: string, method: "GET" | "POST" = "GET"): Promise<unknown> {
  for (const host of pointsHosts) {
    try {
      return await payload(await fetch(host + "/api/dumate/points/" + path, {
        method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
        headers: { cookie: account.cookie, accept: "application/json", origin: host,
          referer: host + "/app", "x-dumate-client-type": "web" },
      }));
    } catch { /* Only a fixed message may cross the account boundary; try the next host. */ }
  }
  throw new Error("积分接口请求失败");
}

function csrfToken(account: CloudAccount): string | undefined {
  const match = /(?:^|;\s*)bce-user-info=(?:"([^"\r\n]*)"|([^;\r\n]*))/.exec(account.cookie);
  const value = match?.[1] ?? match?.[2];
  return value || undefined;
}

async function checkInRequest(account: CloudAccount, path: string, method: "GET" | "POST" = "GET"): Promise<unknown> {
  try {
    const token = csrfToken(account);
    return await payload(await fetch(checkInBase + path, {
      method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { cookie: account.cookie, accept: "application/json", origin: consoleOrigin,
        referer: consoleOrigin + "/", "x-requested-with": "XMLHttpRequest",
        ...(token ? { csrftoken: token, "x-csrftoken": token } : {}) },
    }));
  } catch { /* Only a fixed message may cross the account boundary. */ }
  throw new Error("积分接口请求失败");
}

function rows(raw: unknown, usage: boolean): PointsRecord[] | null {
  const wrapper = object(raw);
  const list = wrapper?.list;
  if (!Array.isArray(list)) return null;
  const result: PointsRecord[] = [];
  for (const item of list) {
    const row = object(item);
    const seconds = numeric(row?.createdAt), amount = numeric(row?.pointsChange), expires = numeric(row?.expiredAt);
    const description = usage ? (row?.skillAPICode ? "技能使用" : "模型调用") : row?.changeType;
    if (seconds === null || amount === null || typeof description !== "string" || !description) return null;
    const date = new Date(seconds * 1000);
    if (!Number.isFinite(date.getTime())) return null;
    const expiry = expires !== null && expires > 0 ? new Date(expires * 1000) : null;
    if (expiry !== null && !Number.isFinite(expiry.getTime())) return null;
    result.push({ time: date.toISOString(), description, amount, kind: usage ? "usage" : "charge", expiresAt: expiry?.toISOString() ?? null });
  }
  if (wrapper && typeof wrapper.total === "number" && Number.isFinite(wrapper.total)) {
    (result as PointsRecord[] & { total?: number }).total = wrapper.total;
  }
  return result;
}

function dayBoundary(value: string | undefined, endOfDay: boolean): number | undefined {
  if (value === undefined || value === "") return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]),
    endOfDay ? 23 : 0, endOfDay ? 59 : 0, endOfDay ? 59 : 0, endOfDay ? 999 : 0);
  return Number.isFinite(date.getTime()) ? date.getTime() : undefined;
}

function pageNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 10000 ? value : fallback;
}

function expirySeconds(value: unknown): number | null {
  const number = numeric(value);
  if (number !== null) return number > 1e12 ? number / 1000 : number;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed / 1000;
  }
  return null;
}

function quotaRows(result: Record<string, unknown>): Record<string, unknown>[] {
  const rows: Record<string, unknown>[] = [];
  for (const source of [result.subscription, result.incremental]) {
    if (Array.isArray(source)) {
      for (const item of source) {
        const row = object(item);
        if (row !== undefined) rows.push(row);
      }
    } else {
      const row = object(source);
      if (row !== undefined) rows.push(row);
    }
  }
  return rows;
}

/** 取最近到期日，把同一到期日的剩余积分累加后四舍五入；取整后没有正余额时返回 null。 */
export function expiringFromQuota(raw: unknown): PointsExpiry | null {
  const result = object(raw);
  if (result === undefined) return null;
  const packages: { expires: number; remaining: number }[] = [];
  for (const row of quotaRows(result)) {
    if (row.status !== undefined && row.status !== "active") continue;
    const expires = expirySeconds(row.expireDate ?? row.pointsExpireDate);
    const total = numeric(row.totalPoints);
    const used = numeric(row.usedPoints);
    if (expires === null || total === null || used === null) continue;
    packages.push({ expires, remaining: Math.max(0, total - used) });
  }
  if (packages.length === 0) return null;
  const nearest = Math.min(...packages.map((entry) => entry.expires));
  const amount = roundPoints(packages.filter((entry) => entry.expires === nearest).reduce((sum, entry) => sum + entry.remaining, 0));
  if (amount <= 0) return null;
  return { amount, expiresAt: new Date(nearest * 1000).toISOString() };
}

export async function readPointsSummary(account: CloudAccount): Promise<PointsSummary> {
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const quota = await request(account, `quota_overview?timezone=${tz}&clientType=desktop&ignoreLoginBonus=true`);
  const result = object(quota);
  const total = numeric(result?.totalPoints);
  const used = numeric(result?.usedPoints);
  if (result === undefined || total === null || used === null) throw new Error("积分接口请求失败");
  return { balance: roundPoints(total - used), expiring: expiringFromQuota(result) };
}

export async function readPoints(account: CloudAccount, queryInput: PointsQuery = {}): Promise<Points> {
  const now = new Date();
  const start = dayBoundary(queryInput.from, false) ?? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime();
  const end = dayBoundary(queryInput.to, true) ?? new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
  const page = pageNumber(queryInput.page, 1);
  const limit = Math.min(pageNumber(queryInput.limit, POINTS_PAGE_SIZE), 100);
  const query = new URLSearchParams({ startAt: String(Math.floor(start / 1000)), endAt: String(Math.floor(end / 1000)), page: String(page), limit: String(limit) });
  const [summary, charge, usage] = await Promise.all([
    readPointsSummary(account).catch(() => null),
    request(account, `records/charge?${query}`).catch(() => null),
    request(account, `records/usage?${query}`).catch(() => null),
  ]);
  const charges = rows(charge, false), usages = rows(usage, true);
  const count = (Array.isArray(charges) ? (charges as PointsRecord[] & { total?: number }).total ?? charges.length : null)
    ?? (Array.isArray(usages) ? (usages as PointsRecord[] & { total?: number }).total ?? usages.length : null);
  return { balance: summary?.balance ?? null, expiring: summary?.expiring ?? null,
    records: charges && usages ? [...charges, ...usages].sort((a, b) => b.time.localeCompare(a.time)) : null,
    total: typeof count === "number" && Number.isFinite(count) ? count : null };
}

async function issueIfNeeded(account: CloudAccount): Promise<void> {
  const issued = async () => object(await checkInRequest(account, "loginBonusInfo"))?.hasIssued;
  const status = await issued();
  if (status === true) return;
  if (status !== false) throw new Error("无法确认签到状态");
  const result = await checkInRequest(account, "loginBonus", "POST");
  if (result === true) return;
  if (result === false || (await issued()) !== true) throw new Error("签到未确认");
}

const pending = new Map<string, Promise<void>>();
export function checkIn(account: CloudAccount): Promise<void> {
  const existing = pending.get(account.id);
  if (existing) return existing;
  const job = issueIfNeeded(account).finally(() => pending.delete(account.id));
  pending.set(account.id, job);
  return job;
}

function unsignedInteger(raw: unknown): number | null {
  if (typeof raw !== "number" && !(typeof raw === "string" && /^\d+$/.test(raw))) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

// Draw protocol from 32143c2:src/console-upstream.ts; never use the web-domain fallback here.
const drawUrl = consoleOrigin + "/api/dumate/activity/growth-plan/draw";

class DrawAuthError extends Error {}

async function drawRequest(account: CloudAccount, body?: string) {
  const csrf = /(?:^|;\s*)bce-user-info=(?:"([^"\r\n]*)"|([^;\r\n]*))/.exec(account.cookie);
  const token = csrf?.[1] ?? csrf?.[2];
  const response = await fetch(body === undefined ? drawUrl + "/status?source=pc" : drawUrl, {
    method: body === undefined ? "GET" : "POST", body, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000),
    headers: { "content-type": "application/json", "x-requested-with": "XMLHttpRequest", origin: consoleOrigin,
      referer: consoleOrigin + "/", "dumate-version": "1.0.92", "x-dumate-client-type": "desktop", "x-dumate-channel": "default",
      "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) qianfan-desktop-app/1.0.92 Chrome/150.0.7871.114 Electron/43.1.1 Safari/537.36",
      cookie: account.cookie, ...(token ? { csrftoken: token } : {}) },
  });
  if (response.status === 401 || response.status === 403) throw new DrawAuthError();
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (location && new URL(location, consoleOrigin).origin === "https://login.bce.baidu.com") throw new DrawAuthError();
  }
  if (!response.ok || !response.headers.get("content-type")?.includes("json")) return undefined;
  const bodyResult = object(await response.json());
  if (bodyResult?.code !== 0 || bodyResult.success === false) return undefined;
  const inner = object(bodyResult.result);
  if (!inner || !("result" in inner || "code" in inner || "success" in inner)) return inner;
  if ((inner.code === undefined || inner.code === 0) && inner.success !== false) return object(inner.result);
}

/** 独立抽奖：只调用官方抽奖接口，不读、不写签到状态。 */
export async function draw(account: CloudAccount, beforePost?: () => void): Promise<DrawResult> {
  if (account.consoleCookieVerified !== true) return { kind: "loginRequired" };
  let body: string;
  try {
    const status = await drawRequest(account);
    const remaining = unsignedInteger(status?.remaining_draws);
    if (remaining === 0) return { kind: "skipped" };
    if (remaining === null) return { kind: "statusUnavailable" };
    body = JSON.stringify({ "x-bce-request-id": globalThis.crypto.randomUUID(), source: "pc" });
  } catch (error) {
    return { kind: error instanceof DrawAuthError ? "loginRequired" : "statusUnavailable" };
  }
  beforePost?.();
  try {
    const prize = await drawRequest(account, body);
    if (prize?.prize_type === "POINTS") {
      const points = unsignedInteger(prize.prize_value);
      if (points !== null) return { kind: "points", points };
    } else if (typeof prize?.prize_type === "string" && prize.prize_type.trim() &&
        typeof prize.prize_name === "string" && prize.prize_name.trim()) {
      return { kind: "prize", name: prize.prize_name.trim() };
    }
  } catch { /* A lost response must never trigger another draw. */ }
  return { kind: "unconfirmed" };
}
