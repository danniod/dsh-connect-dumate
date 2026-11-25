/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：签到/抽奖编排层的离线单测：幂等（已签跳过 / 本地进度跳过）、签到后复核、
 *             抽奖前置条件（活动启用 + 剩余次数）、实物奖只提示不代填手机号、错误归类不含凭据。
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

vi.mock("../src/console-upstream", () => ({
  ConsoleAuthError: class ConsoleAuthError extends Error {},
  fetchSigninStatus: vi.fn(),
  claimSignin: vi.fn(),
  fetchDrawStatus: vi.fn(),
  fetchActivityStatus: vi.fn(),
  performDraw: vi.fn(),
}));

import {
  fetchSigninStatus, claimSignin, fetchDrawStatus, fetchActivityStatus, performDraw, ConsoleAuthError,
} from "../src/console-upstream";
import { readRewardsSnapshot, runRewards, type RewardsServiceOptions } from "../src/rewards-service";
import { freshProgress } from "../src/rewards-state";

const signin = fetchSigninStatus as ReturnType<typeof vi.fn>;
const claim = claimSignin as ReturnType<typeof vi.fn>;
const drawStatus = fetchDrawStatus as ReturnType<typeof vi.fn>;
const activity = fetchActivityStatus as ReturnType<typeof vi.fn>;
const draw = performDraw as ReturnType<typeof vi.fn>;

function opts(): RewardsServiceOptions {
  const file = join(mkdtempSync(join(tmpdir(), "dumate-rewards-svc-")), "p.json");
  return { progressFile: file, now: () => Date.parse("2026-11-18T10:00:00+08:00") };
}

describe("rewards service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signin.mockResolvedValue({ totalTimes: 15, totalPoints: 7500, hasIssued: false, signInDays: [] });
    claim.mockResolvedValue(true);
    activity.mockResolvedValue({ activityId: "growth_plan_2026", enabled: true, startTime: null, endTime: null });
    drawStatus.mockResolvedValue({
      remainingDraws: 1, prizes: [], myPrizes: [],
    });
    draw.mockResolvedValue({
      drawRecordId: "dr_1", prizeName: "1000 积分", prizeType: "POINTS",
      prizeValue: "1000", remainingDraws: 0, needsContact: false,
    });
  });

  it("reads a public snapshot without any write", async () => {
    signin.mockResolvedValue({ totalTimes: 15, totalPoints: 7500, hasIssued: true, signInDays: ["2026-11-18"] });
    drawStatus.mockResolvedValue({ remainingDraws: 1, prizes: [], myPrizes: [] });
    const snapshot = await readRewardsSnapshot({ autoSignin: true, autoDraw: true }, opts());
    expect(snapshot).toMatchObject({
      signedToday: true, totalSigninTimes: 15, remainingDraws: 1,
      autoSignin: true, autoDraw: true, lastError: null,
    });
    expect(claim).not.toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
  });

  it("claims signin only when not issued, then re-checks to confirm", async () => {
    signin
      .mockResolvedValueOnce({ totalTimes: 15, totalPoints: 7500, hasIssued: false, signInDays: [] })
      .mockResolvedValueOnce({ totalTimes: 16, totalPoints: 8000, hasIssued: true, signInDays: ["2026-11-18"] });
    const o = opts();
    const result = await runRewards({ autoSignin: true, autoDraw: false }, o, "signin");
    expect(result.signin).toBe("done");
    expect(claim).toHaveBeenCalledTimes(1);
    expect(signin).toHaveBeenCalledTimes(2);
    expect(result.progress.signinDone).toBe(true);
    expect(JSON.parse(readFileSync(o.progressFile!, "utf8")).signinDone).toBe(true);
  });

  it("skips signin when upstream already issued today (idempotent)", async () => {
    signin.mockResolvedValue({ totalTimes: 16, totalPoints: 8000, hasIssued: true, signInDays: ["2026-11-18"] });
    const result = await runRewards({ autoSignin: true, autoDraw: false }, opts(), "signin");
    expect(result.signin).toBe("skipped");
    expect(claim).not.toHaveBeenCalled();
  });

  it("honours local progress so a second run the same day does nothing", async () => {
    const o = opts();
    writeFileSync(o.progressFile!, JSON.stringify({ ...freshProgress("2026-11-18"), signinDone: true, drawDone: true }));
    const result = await runRewards({ autoSignin: true, autoDraw: true }, o, "auto");
    expect(result.signin).toBe("skipped");
    expect(result.draw).toBe("skipped");
    expect(signin).not.toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
  });

  it("draws only when the activity is enabled and draws remain", async () => {
    const result = await runRewards({ autoSignin: false, autoDraw: true }, opts(), "draw");
    expect(result.draw).toBe("done");
    expect(result.outcome?.prizeName).toBe("1000 积分");
    expect(activity).toHaveBeenCalledTimes(1);
    expect(drawStatus).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("does not draw when no draws remain", async () => {
    drawStatus.mockResolvedValue({ remainingDraws: 0, prizes: [], myPrizes: [] });
    const result = await runRewards({ autoSignin: false, autoDraw: true }, opts(), "draw");
    expect(result.draw).toBe("skipped");
    expect(draw).not.toHaveBeenCalled();
  });

  it("flags physical prizes for manual claim instead of filling in a phone number", async () => {
    draw.mockResolvedValue({
      drawRecordId: "dr_2", prizeName: "MacBook Air", prizeType: "PHYSICAL",
      prizeValue: null, remainingDraws: 0, needsContact: true,
    });
    const result = await runRewards({ autoSignin: false, autoDraw: true }, opts(), "draw");
    expect(result.draw).toBe("done");
    expect(result.progress.physicalPrizeNotice).toBe("physical-prize-needs-contact");
    expect(result.progress.lastDrawPrize).toBe("MacBook Air");
  });

  it("classifies session expiry into a credential-free error code", async () => {
    signin.mockRejectedValue(new ConsoleAuthError());
    const result = await runRewards({ autoSignin: true, autoDraw: false }, opts(), "signin");
    expect(result.signin).toBe("failed");
    expect(result.error).toBe("session-expired");
    expect(JSON.stringify(result)).not.toContain("cookie");
  });
});
