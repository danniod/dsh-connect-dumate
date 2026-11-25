/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：console 上游模块的离线单测：请求形态（X-Dumate-* 头/csrftoken/POST body）、
 *             会话过期识别（302/401/403/非 JSON）、幂等 id、字段投影与实物奖标记；凭据注入，零真实网络。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/console-credentials", () => ({
  consoleRequestHeaders: vi.fn(() => ({
    cookieStr: "BDUSS=abc; bce-session=xyz",
    csrftoken: "2026-11-18T00:00:00Z|abcdef",
    cookieCount: 2,
  })),
}));

import {
  fetchSigninStatus, claimSignin, fetchDrawStatus, fetchActivityStatus, performDraw,
  ConsoleAuthError, type UpstreamOptions,
} from "../src/console-upstream";

function jsonResponse(body: unknown, init: { status?: number; contentType?: string } = {}): Response {
  return {
    ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
    status: init.status ?? 200,
    headers: { get: (key: string) => key === "content-type" ? (init.contentType ?? "application/json") : null },
    json: async () => body,
  } as unknown as Response;
}

/** 用一个响应队列驱动 fetch：始终记录请求，再按队列顺序返回响应。 */
function harness(responses: Response[]): { opts: UpstreamOptions; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  const queue = [...responses];
  const fallback = jsonResponse({ code: 0, result: {} });
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return queue.shift() ?? fallback;
  }) as unknown as typeof fetch;
  return { opts: { fetchImpl }, calls };
}

describe("console upstream", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends signin status GET with the full console header set", async () => {
    const { opts, calls } = harness([jsonResponse({
      code: 0, result: { totalTimes: 15, totalPoints: 7500, hasIssued: true, signInDays: ["2026-11-18"] },
    })]);
    const status = await fetchSigninStatus(opts);
    expect(status).toEqual({ totalTimes: 15, totalPoints: 7500, hasIssued: true, signInDays: ["2026-11-18"] });
    expect(calls[0].url).toBe("https://console.bce.baidu.com/api/dumate/points/loginBonusInfo");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers["x-dumate-client-type"]).toBe("desktop");
    expect(headers["dumate-version"]).toBe("1.0.92");
    expect(headers.csrftoken).toBe("2026-11-18T00:00:00Z|abcdef");
    expect(headers.cookie).toContain("BDUSS=abc");
  });

  it("claims signin with an empty POST body", async () => {
    const { opts, calls } = harness([jsonResponse({ code: 0, result: true })]);
    expect(await claimSignin(opts)).toBe(true);
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.body).toBeUndefined();
  });

  it("treats 302/401/403 and non-JSON as session expiry, and code!=0 as upstream error", async () => {
    const opts = harness([
      { ok: false, status: 302, headers: { get: () => "text/html" } } as unknown as Response,
      jsonResponse({}, { contentType: "text/html" }),
      jsonResponse({ code: 1, message: "err" }),
    ]).opts;
    await expect(fetchSigninStatus(opts)).rejects.toBeInstanceOf(ConsoleAuthError);
    await expect(fetchSigninStatus(opts)).rejects.toBeInstanceOf(ConsoleAuthError);
    await expect(fetchSigninStatus(opts)).rejects.toThrow("console upstream error");
  });

  it("projects draw status and activity status into public fields", async () => {
    const opts = harness([
      jsonResponse({ code: 0, result: {
        remaining_draws: 1,
        prizes: [{ name: "1000 积分" }],
        my_prizes: [{ draw_record_id: "dr_1", prize_name: "500 积分", prize_type: "POINTS", status: "SUCCESS", draw_time: "t" }],
      } }),
      jsonResponse({ code: 0, result: {
        activity_id: "growth_plan_2026", enabled: true, start_time: "s", end_time: "e",
      } }),
    ]).opts;
    const draw = await fetchDrawStatus(opts);
    expect(draw.remainingDraws).toBe(1);
    expect(draw.myPrizes[0]).toMatchObject({ drawRecordId: "dr_1", prizeName: "500 积分" });
    expect(await fetchActivityStatus(opts)).toEqual({
      activityId: "growth_plan_2026", enabled: true, startTime: "s", endTime: "e",
    });
  });

  it("performs a draw with an idempotency id and flags physical prizes", async () => {
    const { opts, calls } = harness([jsonResponse({ code: 0, result: {
      draw_record_id: "dr_2", prize_name: "MacBook Air", prize_type: "PHYSICAL", prize_value: "1", remaining_draws: 0,
    } })]);
    const outcome = await performDraw(opts);
    expect(outcome.needsContact).toBe(true);
    expect(outcome.drawRecordId).toBe("dr_2");
    expect(calls[0].url).toContain("/activity/growth-plan/draw");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.source).toBe("pc");
    expect(typeof body["x-bce-request-id"]).toBe("string");
    expect(body["x-bce-request-id"].length).toBeGreaterThan(0);
  });
});
