/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：以离线 mock fetch 覆盖 src/points-api.ts 的余额/流水/签到/抽奖各分支与错误折叠，不访问真实账号、不写盘
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkIn, draw, expiringFromQuota, readPoints, readPointsSummary } from "../src/points-api";

const account = { id: "test", cookie: 'BDUSS=private; bce-user-info="token;value"', createdAt: 0, enabled: true };
const ok = (result: unknown) => ({ code: 0, result });
function mock(...bodies: unknown[]) {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => {
    if (!bodies.length) throw new Error("unexpected fetch");
    const next = bodies.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => vi.unstubAllGlobals());

describe("readPoints", () => {
  it("reads the balance and signed rows without granting login bonuses", async () => {
    const fetcher = mock(ok({ totalPoints: "12", usedPoints: "2.5",
      incremental: [{ status: "active", totalPoints: 10, usedPoints: 4, expireDate: 2000000000 }] }),
      ok({ list: [{ createdAt: 2, pointsChange: "5", changeType: "free_grant", expiredAt: 3600 }] }),
      ok({ list: [{ createdAt: "3", pointsChange: "-2.5", skillAPICode: "test" }] }));
    expect(await readPoints(account)).toEqual({ balance: 10, expiring: { amount: 6, expiresAt: "2033-05-18T03:33:20.000Z" }, total: 1, records: [
      { time: "1970-01-01T00:00:03.000Z", description: "技能使用", amount: -2.5, kind: "usage", expiresAt: null },
      { time: "1970-01-01T00:00:02.000Z", description: "free_grant", amount: 5, kind: "charge", expiresAt: "1970-01-01T01:00:00.000Z" },
    ] });
    const urls = fetcher.mock.calls.map(([url]) => new URL(url));
    expect(urls.map(url => url.pathname)).toEqual(["quota_overview", "records/charge", "records/usage"].map(p => "/api/dumate/points/" + p));
    expect(urls[0]!.searchParams.get("ignoreLoginBonus")).toBe("true");
    for (const url of urls.slice(1)) expect(Number(url.searchParams.get("endAt"))).toBeGreaterThan(Number(url.searchParams.get("startAt")));
    expect(fetcher.mock.calls.every(([url, init]) => url.startsWith("https://dumate.baidu.com/") && init.method === "GET" && init.redirect === "error")).toBe(true);
  });
  it("falls back to the console host when the web host answers with an empty body", async () => {
    // 旧域 www.dumate.cn 对 quota_overview / records/usage 回 200 + 空 body：必须换域，不能当成余额为零。
    const fetcher = vi.fn(async (url: string) => {
      if (new URL(url).origin === "https://dumate.baidu.com") return new Response("", { status: 200 });
      const path = new URL(url).pathname;
      if (path.endsWith("/quota_overview")) return Response.json(ok({ totalPoints: 12, usedPoints: 2,
        incremental: [{ status: "active", totalPoints: 5, usedPoints: 0, expireDate: 2000000000 }] }));
      return Response.json(ok({ list: [] }));
    });
    vi.stubGlobal("fetch", fetcher);
    expect(await readPoints(account)).toEqual({ balance: 10, expiring: { amount: 5, expiresAt: "2033-05-18T03:33:20.000Z" }, records: [], total: 0 });
    const origins = new Set(fetcher.mock.calls.map(([url]) => new URL(String(url)).origin));
    expect([...origins].sort()).toEqual(["https://console.bce.baidu.com", "https://dumate.baidu.com"]);
  });
  it("rounds a fractional balance and expiring amount to whole points", async () => {
    mock(ok({ totalPoints: "12.4", usedPoints: "0.1",
      incremental: [
        { status: "active", totalPoints: 10, usedPoints: 4.4, expireDate: 2000000000 },
        { status: "active", totalPoints: 10, usedPoints: 5.9, expireDate: 2000000000 },
      ] }),
      ok({ list: [] }), ok({ list: [] }));
    const summary = await readPointsSummary(account);
    expect(summary.balance).toBe(12);
    expect(summary.expiring).toEqual({ amount: 10, expiresAt: "2033-05-18T03:33:20.000Z" });
  });
  it("keeps known zeros and empty lists", async () => {
    mock(ok({ totalPoints: 0, usedPoints: 0 }), ok({ list: [] }), ok({ list: [] }));
    expect(await readPoints(account)).toEqual({ balance: 0, expiring: null, records: [], total: 0 });
  });
  it("distinguishes an unavailable ledger from a known balance", async () => {
    mock(ok({ totalPoints: 12, usedPoints: 4 }), ok({ list: [{}] }), new Error(account.cookie));
    expect(await readPoints(account)).toEqual({ balance: 8, expiring: null, records: null, total: null });
  });
  it("keeps ledger data on business failure even at HTTP 200", async () => {
    mock({ code: 500, result: { totalPoints: 0, usedPoints: 0 } }, ok({ list: [] }), ok({ list: [] }));
    expect(await readPoints(account)).toEqual({ balance: null, expiring: null, records: [], total: 0 });
  });
});

describe("expiringFromQuota", () => {
  it("takes the nearest expiry and sums every package on that same day", () => {
    expect(expiringFromQuota({
      incremental: [
        { status: "active", totalPoints: 100, usedPoints: 20, expireDate: 2000000000 },
        { status: "active", totalPoints: 50, usedPoints: 10, expireDate: 2000000000 },
        { status: "active", totalPoints: 999, usedPoints: 0, expireDate: 2100000000 },
        { status: "closed", totalPoints: 999, usedPoints: 0, expireDate: 1900000000 },
      ],
    })).toEqual({ amount: 120, expiresAt: "2033-05-18T03:33:20.000Z" });
  });
  it("supports a single subscription object, milliseconds and date strings", () => {
    expect(expiringFromQuota({ subscription: { status: "active", totalPoints: 8, usedPoints: 3, expireDate: 2000000000000 } }))
      .toEqual({ amount: 5, expiresAt: "2033-05-18T03:33:20.000Z" });
    expect(expiringFromQuota({ subscription: { totalPoints: 8, usedPoints: 3, pointsExpireDate: "2033-05-18T03:33:20.000Z" } }))
      .toEqual({ amount: 5, expiresAt: "2033-05-18T03:33:20.000Z" });
  });
  it("rounds the summed same-day remainder instead of truncating it", () => {
    expect(expiringFromQuota({ incremental: [
      { status: "active", totalPoints: 10, usedPoints: 4.2, expireDate: 2000000000 },
      { status: "active", totalPoints: 10, usedPoints: 4.3, expireDate: 2000000000 },
    ] })).toEqual({ amount: 12, expiresAt: "2033-05-18T03:33:20.000Z" });
    // 取整后归零即视为没有可展示的到期积分。
    expect(expiringFromQuota({ incremental: [
      { status: "active", totalPoints: 10, usedPoints: 9.6, expireDate: 2000000000 },
    ] })).toBeNull();
  });
  it("returns null without a positive nearest balance", () => {
    expect(expiringFromQuota({})).toBeNull();
    expect(expiringFromQuota({ incremental: [{ status: "active", totalPoints: 10, usedPoints: 10, expireDate: 2000000000 }] })).toBeNull();
    expect(expiringFromQuota({ incremental: [{ status: "closed", totalPoints: 10, usedPoints: 0, expireDate: 2000000000 }] })).toBeNull();
  });
});

describe("checkIn", () => {
  it("does not write when already issued or unknown", async () => {
    const fetcher = mock(ok({ hasIssued: true }), ok({}));
    await checkIn(account);
    await expect(checkIn(account)).rejects.toThrow("无法确认签到状态");
    expect(fetcher.mock.calls.map(([, i]) => i.method)).toEqual(["GET", "GET"]);
  });
  it("coalesces concurrent claims and verifies ambiguous success with GET only", async () => {
    const fetcher = mock(ok({ hasIssued: false }), ok(null), ok({ hasIssued: true }));
    await Promise.all([checkIn(account), checkIn(account)]);
    expect(fetcher.mock.calls.map(([url, init]) => [new URL(url).origin + new URL(url).pathname, init.method])).toEqual([
      ["https://console.bce.baidu.com/api/dumate/points/loginBonusInfo", "GET"],
      ["https://console.bce.baidu.com/api/dumate/points/loginBonus", "POST"],
      ["https://console.bce.baidu.com/api/dumate/points/loginBonusInfo", "GET"],
    ]);
    expect(fetcher.mock.calls[1]![1].body).toBeUndefined();
    for (const [, init] of fetcher.mock.calls) {
      const headers = new Headers(init.headers);
      expect(headers.get("origin")).toBe("https://console.bce.baidu.com");
      expect(headers.get("csrftoken")).toBe("token;value");
      expect(headers.get("x-csrftoken")).toBe("token;value");
    }
    expect(new Headers(fetcher.mock.calls[1]![1].headers).get("x-requested-with")).toBe("XMLHttpRequest");
  });
  it.each([new Error(account.cookie), { code: 403, message: account.cookie }, ok({ success: false, message: account.cookie })])("never retries or leaks write failures", async failure => {
    const fetcher = mock(ok({ hasIssued: false }), failure);
    await expect(checkIn(account)).rejects.toThrow(/^积分接口请求失败$/);
    expect(fetcher.mock.calls.map(([, i]) => i.method)).toEqual(["GET", "POST"]);
  });
});

describe("draw", () => {
  const verified = { ...account, consoleCookieVerified: true as const };
  it("does not send unscoped cookies to any draw endpoint", async () => {
    const fetcher = mock();
    const reserve = vi.fn();
    expect(await draw(account, reserve)).toEqual({ kind: "loginRequired" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(reserve).not.toHaveBeenCalled();
  });
  it.each([
    [new Response(null, { status: 401 }), "loginRequired"],
    [new Response(null, { status: 403 }), "loginRequired"],
    [Response.redirect("https://login.bce.baidu.com/", 302), "loginRequired"],
    [Response.redirect("https://other.invalid/", 307), "statusUnavailable"],
    [new Response("<html/>"), "statusUnavailable"],
    [new Error(account.cookie), "statusUnavailable"],
    [{ code: 500, result: { remaining_draws: 1 } }, "statusUnavailable"],
    [ok({ code: 1, result: { remaining_draws: 1 } }), "statusUnavailable"],
  ])("classifies failed status queries without reserving or writing", async (reply, kind) => {
    const fetcher = mock(reply), reserve = vi.fn();
    expect(await draw(verified, reserve)).toEqual({ kind });
    expect(reserve).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith("https://console.bce.baidu.com/api/dumate/activity/growth-plan/draw/status?source=pc", expect.objectContaining({ method: "GET", redirect: "manual" }));
  });
  it("propagates a reservation conflict after preparing the body without posting", async () => {
    const fetcher = mock(ok({ remaining_draws: 1 })), conflict = new Error("conflict");
    const randomUUID = vi.fn(() => "fixture-id");
    vi.stubGlobal("crypto", { randomUUID });
    await expect(draw(verified, () => {
      expect(randomUUID).toHaveBeenCalledTimes(1);
      throw conflict;
    })).rejects.toBe(conflict);
    expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(["GET"]);
  });
  it.each([0, "0", undefined, null, false, -1, 0.5, "1e3", "bad"])("does not draw with count %s", async count => {
    const fetcher = mock(ok({ remaining_draws: count })), reserve = vi.fn();
    expect(await draw(verified, reserve)).toEqual({ kind: count === 0 || count === "0" ? "skipped" : "statusUnavailable" });
    expect(reserve).not.toHaveBeenCalled();
    expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(["GET"]);
  });
  it("uses the current account on the fixed official endpoints and draws once regardless of count", async () => {
    const fetcher = mock(ok(ok({ remaining_draws: 3 })), ok(ok({ prize_type: "POINTS", prize_value: "53", prize_name: "1000 积分" })));
    const second = { ...verified, id: "other", cookie: 'BDUSS=other-test; bce-user-info="test:csrf"' };
    const reserve = vi.fn(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(await draw(second, reserve)).toEqual({ kind: "points", points: 53 });
    expect(reserve).toHaveBeenCalledTimes(1);
    const path = "https://console.bce.baidu.com/api/dumate/activity/growth-plan/draw";
    expect(fetcher.mock.calls.map(([url, init]) => [url, init.method, init.redirect, new Headers(init.headers).get("cookie")])).toEqual([
      [path + "/status?source=pc", "GET", "manual", second.cookie], [path, "POST", "manual", second.cookie],
    ]);
    expect(new Headers(fetcher.mock.calls[1]![1].headers).get("csrftoken")).toBe("test:csrf");
    expect(JSON.parse(String(fetcher.mock.calls[1]![1].body))).toEqual({ source: "pc", "x-bce-request-id": expect.stringMatching(/.+/) });
  });
  it.each(["PHYSICAL", "VIRTUAL_CARD"])("reports %s without a claim", async prize_type => {
    const fetcher = mock(ok({ remaining_draws: 1 }), ok({ prize_type, prize_name: "纪念卡", prize_value: "1" }));
    expect(await draw(verified)).toEqual({ kind: "prize", name: "纪念卡" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it.each([ok({ prize_type: "POINTS", prize_name: "1000 积分" }), ok({ prize_type: "POINTS", prize_value: "unknown" }),
    ok({ prize_name: "1000 积分" }), ok({ prize_type: "PHYSICAL" }), { code: 500 }, new Response(null, { status: 401 }), new Error(account.cookie)])("does not infer rewards or retry ambiguous writes", async reply => {
    const fetcher = mock(ok({ remaining_draws: 1 }), reply);
    expect(await draw(verified)).toEqual({ kind: "unconfirmed" });
    expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(["GET", "POST"]);
  });
});
