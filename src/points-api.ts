/**
 * 参考了谁：dumate2api（MIT, Copyright (c) 2026 dumate2api contributors）
 * 参考了什么：db5c434 的 src/dumate-web.js 中积分余额/流水/签到接口路径与请求头口径；字段按 DuMate 官方客户端映射
 * 改动了什么：仅实现余额与近 30 日流水的只读查询、逐账号签到；抽奖协议沿用本项目历史提交 32143c2:src/console-upstream.ts 的
 *             console.bce.baidu.com growth-plan/draw，先查剩余次数再抽、写占位防重复、北京时间每天一次；不打包上游源码，Cookie 不回显，错误折叠为固定文案
 */
import type { CloudAccount, DrawResult } from "./contract";
import { WEB_HOST } from "./web-session";

type PointsRecord = { time: string; description: string; amount: number };
type Points = { balance: number | null; records: PointsRecord[] | null };
const base = WEB_HOST + "/api/dumate/points/";

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function numeric(value: unknown): number | null {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim() !== "")) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function request(account: CloudAccount, path: string, method: "GET" | "POST" = "GET"): Promise<unknown> {
  try {
    const response = await fetch(base + path, {
      method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { cookie: account.cookie, accept: "application/json", origin: WEB_HOST,
        referer: WEB_HOST + "/app", "x-dumate-client-type": "web" },
    });
    if (response.ok) {
      const body = object(await response.json());
      if (body?.code === 0 && body.success !== false) {
        const inner = object(body.result);
        if (!inner || !("code" in inner || "success" in inner || "result" in inner)) return body.result;
        if ((inner.code === undefined || inner.code === 0) && inner.success !== false) return inner.result;
      }
    }
  } catch { /* Only a fixed message may cross the account boundary. */ }
  throw new Error("积分接口请求失败");
}

function rows(raw: unknown, usage: boolean): PointsRecord[] | null {
  const list = object(raw)?.list;
  if (!Array.isArray(list)) return null;
  const result: PointsRecord[] = [];
  for (const item of list) {
    const row = object(item);
    const seconds = numeric(row?.createdAt), amount = numeric(row?.pointsChange);
    const description = usage ? (row?.skillAPICode ? "技能使用" : "模型调用") : row?.changeType;
    if (seconds === null || amount === null || typeof description !== "string" || !description) return null;
    const date = new Date(seconds * 1000);
    if (!Number.isFinite(date.getTime())) return null;
    result.push({ time: date.toISOString(), description, amount });
  }
  return result;
}

export async function readPoints(account: CloudAccount): Promise<Points> {
  const end = new Date(), start = new Date(end);
  start.setDate(start.getDate() - 29);
  start.setHours(0, 0, 0, 0);
  end.setHours(23, 59, 59, 999);
  const query = new URLSearchParams({ startAt: String(start.getTime() / 1000), endAt: String(Math.floor(end.getTime() / 1000)), page: "1", limit: "50" });
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [quota, charge, usage] = await Promise.all([
    request(account, `quota_overview?timezone=${tz}&clientType=desktop&ignoreLoginBonus=true`),
    request(account, `records/charge?${query}`), request(account, `records/usage?${query}`),
  ].map(p => p.catch(() => null)));
  const total = numeric(object(quota)?.totalPoints), used = numeric(object(quota)?.usedPoints);
  const charges = rows(charge, false), usages = rows(usage, true);
  const diff = total !== null && used !== null ? total - used : NaN;
  return { balance: Number.isFinite(diff) ? diff : null, records: charges && usages
    ? [...charges, ...usages].sort((a, b) => b.time.localeCompare(a.time)) : null };
}

async function issueIfNeeded(account: CloudAccount): Promise<void> {
  const issued = async () => object(await request(account, "loginBonusInfo"))?.hasIssued;
  const status = await issued();
  if (status === true) return;
  if (status !== false) throw new Error("无法确认签到状态");
  const result = await request(account, "loginBonus", "POST");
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
const consoleOrigin = "https://console.bce.baidu.com";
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

export async function drawAfterCheckIn(account: CloudAccount, beforePost?: () => void): Promise<DrawResult> {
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
