/**
 * 每日签到/抽奖的编排层（纯逻辑 + 可注入 IO，便于离线测试）。
 *
 * 幂等策略：
 * - 签到：优先读上游 loginBonusInfo.hasIssued；已签则跳过。否则 POST loginBonus，随后再读一次状态复核。
 * - 抽奖：读 draw/status 取 remaining_draws；>0 才抽，抽完写进度。实物奖不自动领，只返回提示。
 * - 本地进度按「本地日键」隔离，跨天自动重置；同一天重复触发不会重复执行。
 * - 所有上游错误归类为简短类别码，不回传原文/凭据。
 *
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, LaoDing）
 * 参考了什么：auto-checkin 的「每日一次 + 幂等 + 有界退避 + 可观测」调度模式
 * 改动了什么：改为签到/抽奖编排层（先读状态再写、实物奖只提示、错误归类），IO 全部可注入以便离线测试。
 */
import {
  claimSignin, fetchActivityStatus, fetchDrawStatus, fetchSigninStatus, performDraw,
  ConsoleAuthError, type UpstreamOptions, type DrawOutcome,
} from "./console-upstream";
import {
  localDayKey, readProgress, writeProgress, type RewardsProgress,
} from "./rewards-state";
import type { RewardsSnapshot } from "./contract";

export interface RewardsConfig {
  autoSignin: boolean;
  autoDraw: boolean;
}

export interface RewardsServiceOptions extends UpstreamOptions {
  /** 进度文件路径（可注入测试）。 */
  progressFile?: string;
  /** 当前时间（可注入测试）。 */
  now?: () => number;
}

export interface RewardsRunResult {
  progress: RewardsProgress;
  signin: "done" | "skipped" | "failed" | "not-requested";
  draw: "done" | "skipped" | "failed" | "not-requested";
  outcome: DrawOutcome | null;
  error: string | null;
}

function errorKind(error: unknown): string {
  if (error instanceof ConsoleAuthError) return "session-expired";
  return "upstream-unavailable";
}

/** 读取当前公开状态（不触发任何写操作）。 */
export async function readRewardsSnapshot(
  config: RewardsConfig,
  opts: RewardsServiceOptions = {},
): Promise<RewardsSnapshot> {
  const now = (opts.now ?? Date.now)();
  const progress = readProgress(opts.progressFile, now);
  let signedToday: boolean | null = null;
  let totalSigninTimes: number | null = null;
  let remainingDraws: number | null = null;
  let lastError: string | null = progress.lastError;

  if (config.autoSignin || config.autoDraw) {
    if (config.autoSignin) {
      try {
        const status = await fetchSigninStatus(opts);
        signedToday = status.hasIssued;
        totalSigninTimes = status.totalTimes;
      } catch (error) {
        lastError = errorKind(error);
      }
    }
    if (config.autoDraw) {
      try {
        const status = await fetchDrawStatus(opts);
        remainingDraws = status.remainingDraws;
      } catch (error) {
        lastError = lastError ?? errorKind(error);
      }
    }
  }

  return {
    day: progress.day,
    signedToday,
    totalSigninTimes,
    signinDone: progress.signinDone,
    drawDone: progress.drawDone,
    remainingDraws,
    lastPrize: progress.lastDrawPrize,
    physicalPrizeNotice: progress.physicalPrizeNotice,
    autoSignin: config.autoSignin,
    autoDraw: config.autoDraw,
    lastError,
  };
}

/**
 * 执行一次签到/抽奖（供自动调度与「立即执行」共用）。
 * which 控制执行范围；缺省为「按开启的开关都做」。
 */
export async function runRewards(
  config: RewardsConfig,
  opts: RewardsServiceOptions = {},
  which: "auto" | "signin" | "draw" = "auto",
): Promise<RewardsRunResult> {
  const now = (opts.now ?? Date.now)();
  let progress = readProgress(opts.progressFile, now);
  const result: RewardsRunResult = {
    progress,
    signin: "not-requested",
    draw: "not-requested",
    outcome: null,
    error: null,
  };
  const doSignin = which === "auto" ? config.autoSignin : which === "signin";
  const doDraw = which === "auto" ? config.autoDraw : which === "draw";

  if (doSignin) {
    if (progress.signinDone) {
      result.signin = "skipped";
    } else {
      try {
        // 幂等：先读上游状态，已签则不重复 POST。
        const before = await fetchSigninStatus(opts);
        if (before.hasIssued) {
          result.signin = "skipped";
          progress = { ...progress, signinDone: true, signinAt: now, lastError: null };
        } else {
          await claimSignin(opts);
          // 复核：再读一次，避免误判成功。
          const after = await fetchSigninStatus(opts);
          if (after.hasIssued) {
            result.signin = "done";
            progress = { ...progress, signinDone: true, signinAt: now, lastError: null };
          } else {
            result.signin = "failed";
            result.error = "signin-unconfirmed";
            progress = { ...progress, lastError: result.error };
          }
        }
      } catch (error) {
        result.signin = "failed";
        result.error = errorKind(error);
        progress = { ...progress, lastError: result.error };
      }
    }
  }

  if (doDraw) {
    if (progress.drawDone) {
      result.draw = "skipped";
    } else {
      try {
        // 活动未启用则不抽。
        const activity = await fetchActivityStatus(opts);
        if (!activity.enabled) {
          result.draw = "skipped";
        } else {
          const status = await fetchDrawStatus(opts);
          if (status.remainingDraws <= 0) {
            result.draw = "skipped";
            progress = { ...progress, drawDone: true, drawAt: now, lastError: null };
          } else {
            const outcome = await performDraw(opts);
            result.outcome = outcome;
            result.draw = "done";
            progress = {
              ...progress,
              drawDone: true,
              drawAt: now,
              lastDrawPrize: outcome.prizeName || null,
              physicalPrizeNotice: outcome.needsContact
                ? "physical-prize-needs-contact"
                : null,
              lastError: null,
            };
          }
        }
      } catch (error) {
        result.draw = "failed";
        result.error = result.error ?? errorKind(error);
        progress = { ...progress, lastError: result.error };
      }
    }
  }

  // 只有真正发生过写操作或状态变化才落盘；纯跳过不产生额外写入。
  if (result.signin !== "not-requested" || result.draw !== "not-requested") {
    try {
      writeProgress(progress, opts.progressFile);
    } catch {
      // 进度落盘失败不影响本次执行结果（最多导致明天重复尝试）。
    }
  }
  result.progress = progress;
  return result;
}
