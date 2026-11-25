/**
 * DuMate console 上游请求（签到 / 成长计划抽奖）。
 *
 * 认证来自 console-credentials（auth.json 解密的会话 cookie），请求形态完全对齐 DuMate 主进程
 * bceConsoleRequest：console.bce.baidu.com + X-Dumate-* 头 + Content-Type/X-Requested-With/Origin/Referer + csrftoken。
 * 所有请求都经可注入的 fetchImpl 执行，便于离线单测；本模块绝不打印或返回任何 cookie 值。
 *
 * 接口路径（来自 app.asar 静态分析，offset ~103305209 的常量 eR）：
 *   签到状态 GET  /api/dumate/points/loginBonusInfo
 *   执行签到 POST /api/dumate/points/loginBonus（空 body）
 *   抽奖状态 GET  /api/dumate/activity/growth-plan/draw/status?source=pc
 *   执行抽奖 POST /api/dumate/activity/growth-plan/draw  body:{x-bce-request-id,source:"pc"}
 *   领取奖品 POST /api/dumate/activity/growth-plan/prize/claim body:{draw_record_id,contact}
 *   活动状态 GET  /api/dumate/activity/status?activity_id=growth_plan_2026&activity_version=2
 *
 * 参考了谁：无第三方参考实现
 * 参考了什么：DuMate app.asar 内 bceConsoleRequest 的接口路径/请求头/幂等 id 口径（经静态分析）
 * 改动了什么：实现直连 console 的签到/抽奖状态读取与写操作，fetchImpl 可注入以便离线测试，会话过期归类且不回显凭据。
 */
import { consoleRequestHeaders } from "./console-credentials";

const CONSOLE_ORIGIN = "https://console.bce.baidu.com";
const APP_VERSION = "1.0.92";
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) " +
  "qianfan-desktop-app/1.0.92 Chrome/150.0.7871.114 Electron/43.1.1 Safari/537.36";

export interface UpstreamOptions {
  /** DuMate 用户数据目录（覆盖时用于离线测试）。 */
  dir?: string;
  /** 可注入的 fetch，便于离线测试；缺省用全局 fetch。 */
  fetchImpl?: typeof fetch;
  /** 请求超时（毫秒），缺省 8000。 */
  timeoutMs?: number;
}

export interface SigninStatus {
  totalTimes: number;
  totalPoints: number;
  hasIssued: boolean;
  signInDays: readonly string[];
}

/** 奖品类型：PHYSICAL 需用户手填手机号领取，其余（POINTS/VIRTUAL_CARD 等）draw 即到账。 */
export type PrizeType = "PHYSICAL" | "POINTS" | "VIRTUAL_CARD" | string;

export interface DrawStatus {
  remainingDraws: number;
  prizes: readonly { name: string }[];
  myPrizes: readonly {
    drawRecordId: string;
    prizeName: string;
    prizeType: string | null;
    status: string | null;
    drawTime: string | null;
  }[];
}

export interface ActivityStatus {
  activityId: string;
  enabled: boolean;
  startTime: string | null;
  endTime: string | null;
}

export class ConsoleAuthError extends Error {
  constructor() { super("console session expired"); }
}

/** 统一的 console 请求：302/401/403 或非 JSON 视为会话过期，code!==0 视为上游错误。 */
async function consoleRequest<T>(
  path: string,
  init: RequestInit,
  opts: UpstreamOptions,
): Promise<T> {
  const credentials = consoleRequestHeaders(opts.dir);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-requested-with": "XMLHttpRequest",
    origin: CONSOLE_ORIGIN,
    referer: CONSOLE_ORIGIN + "/",
    "dumate-version": APP_VERSION,
    "x-dumate-client-type": "desktop",
    "x-dumate-channel": "default",
    "user-agent": USER_AGENT,
    cookie: credentials.cookieStr,
    ...(credentials.csrftoken ? { csrftoken: credentials.csrftoken } : {}),
    ...(init.headers as Record<string, string> | undefined),
  };
  const doFetch = opts.fetchImpl ?? globalThis.fetch;
  let response: Response;
  try {
    response = await doFetch(CONSOLE_ORIGIN + path, {
      ...init,
      headers,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
  } catch {
    throw new Error("console request failed");
  }
  if (response.status === 302 || response.status === 401 || response.status === 403) {
    throw new ConsoleAuthError();
  }
  if (!response.ok) throw new Error("console request failed");
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) throw new ConsoleAuthError();
  let body: { code?: number; result?: unknown; message?: string };
  try {
    body = await response.json() as typeof body;
  } catch {
    throw new Error("invalid console response");
  }
  if (body.code !== 0) throw new Error("console upstream error");
  return body.result as T;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** 只读：签到状态。 */
export async function fetchSigninStatus(opts: UpstreamOptions = {}): Promise<SigninStatus> {
  const result = record(await consoleRequest<unknown>(
    "/api/dumate/points/loginBonusInfo", { method: "GET" }, opts,
  ));
  const days = Array.isArray(result["signInDays"])
    ? (result["signInDays"] as unknown[]).filter((x): x is string => typeof x === "string")
    : [];
  return {
    totalTimes: numberOrZero(result["totalTimes"]),
    totalPoints: numberOrZero(result["totalPoints"]),
    hasIssued: result["hasIssued"] === true,
    signInDays: days,
  };
}

/** 写：执行当日签到（空 body）。成功以返回的 result 真值或随后状态 hasIssued 判定，由调用方复核。 */
export async function claimSignin(opts: UpstreamOptions = {}): Promise<boolean> {
  const result = await consoleRequest<unknown>(
    "/api/dumate/points/loginBonus", { method: "POST", body: undefined }, opts,
  );
  return result === true || (result !== null && result !== undefined);
}

/** 只读：抽奖状态。 */
export async function fetchDrawStatus(opts: UpstreamOptions = {}): Promise<DrawStatus> {
  const result = record(await consoleRequest<unknown>(
    "/api/dumate/activity/growth-plan/draw/status?source=pc", { method: "GET" }, opts,
  ));
  const prizes = Array.isArray(result["prizes"])
    ? (result["prizes"] as unknown[]).map((item) => ({ name: String(record(item)["name"] ?? "") }))
    : [];
  const myPrizes = Array.isArray(result["my_prizes"])
    ? (result["my_prizes"] as unknown[]).map((item) => {
      const rec = record(item);
      return {
        drawRecordId: String(rec["draw_record_id"] ?? ""),
        prizeName: String(rec["prize_name"] ?? ""),
        prizeType: typeof rec["prize_type"] === "string" ? rec["prize_type"] : null,
        status: typeof rec["status"] === "string" ? rec["status"] : null,
        drawTime: typeof rec["draw_time"] === "string" ? rec["draw_time"] : null,
      };
    })
    : [];
  return {
    remainingDraws: numberOrZero(result["remaining_draws"]),
    prizes,
    myPrizes,
  };
}

/** 只读：活动是否启用（未启用时不做抽奖）。 */
export async function fetchActivityStatus(opts: UpstreamOptions = {}): Promise<ActivityStatus> {
  const result = record(await consoleRequest<unknown>(
    "/api/dumate/activity/status?activity_id=growth_plan_2026&activity_version=2", { method: "GET" }, opts,
  ));
  return {
    activityId: String(result["activity_id"] ?? "growth_plan_2026"),
    enabled: result["enabled"] === true,
    startTime: typeof result["start_time"] === "string" ? result["start_time"] : null,
    endTime: typeof result["end_time"] === "string" ? result["end_time"] : null,
  };
}

/**
 * 写：执行成长计划抽奖。
 * x-bce-request-id 的 DuMate 原实现为 globalThis.crypto.randomUUID() ?? `${Date.now()}`（offset 103317611）——
 * 仅作幂等请求标识，这里完全复刻。不消耗积分，消耗 draw/status 下发的 remaining_draws。
 * 注意：实物奖（PHYSICAL）中奖后 DuMate 会弹窗要求手机号并调用 prize/claim；本插件不自动领取实物奖
 * （手机号属敏感信息），只在结果中标记 needsContact，提示用户到 DuMate 客户端登记。积分/虚拟卡 draw 即到账。
 */
export interface DrawOutcome {
  drawRecordId: string;
  prizeName: string;
  prizeType: string | null;
  prizeValue: string | null;
  remainingDraws: number | null;
  /** 实物奖需用户在 DuMate 客户端填手机号领取；本插件不代填。 */
  needsContact: boolean;
}

export async function performDraw(opts: UpstreamOptions = {}): Promise<DrawOutcome> {
  const requestId = (() => {
    try { return globalThis.crypto?.randomUUID?.() ?? String(Date.now()); }
    catch { return String(Date.now()); }
  })();
  const result = await consoleRequest<unknown>("/api/dumate/activity/growth-plan/draw", {
    method: "POST",
    body: JSON.stringify({ "x-bce-request-id": requestId, source: "pc" }),
  }, opts);
  const rec = record(result);
  const prizeType = typeof rec["prize_type"] === "string" ? rec["prize_type"] : null;
  return {
    drawRecordId: String(rec["draw_record_id"] ?? ""),
    prizeName: String(rec["prize_name"] ?? ""),
    prizeType,
    prizeValue: rec["prize_value"] === null || rec["prize_value"] === undefined
      ? null : String(rec["prize_value"]),
    remainingDraws: typeof rec["remaining_draws"] === "number" ? rec["remaining_draws"] : null,
    needsContact: prizeType === "PHYSICAL",
  };
}
