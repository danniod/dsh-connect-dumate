/**
 * 每日签到/抽奖的进度存储（只存状态，不存任何凭据或真实账号身份）。
 * 借鉴 dingminhua/dsh-connect-workbuddy 的 auto-checkin-store 模式：
 * 本地日键 + 幂等（当天已签/已抽则不重复）+ 原子写 + 坏文件容错。
 *
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, LaoDing）
 * 参考了什么：auto-checkin-store 的「本地日键 + 原子写 + 只存账号 id 不存凭据」进度存储模式
 * 改动了什么：改为签到/抽奖进度文件（只存完成标记与奖品名、不含账号身份/凭据），0600 原子写、跨天重置与坏文件容错。
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

/** 本地时区的日键 YYYY-MM-DD（不用 toISOString，避免 UTC 跨日误判）。 */
export function localDayKey(nowMs: number): string {
  const date = new Date(nowMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return year + "-" + month + "-" + day;
}

export interface RewardsProgress {
  day: string;
  signinDone: boolean;
  signinAt: number | null;
  drawDone: boolean;
  drawAt: number | null;
  /** 上次抽奖结果名称（公开奖品名，不含 draw_record_id 等凭据）。 */
  lastDrawPrize: string | null;
  /** 抽中实物奖时的提示（需用户到 DuMate 客户端自行填手机号）。 */
  physicalPrizeNotice: string | null;
  lastError: string | null;
}

export function freshProgress(day: string): RewardsProgress {
  return {
    day,
    signinDone: false,
    signinAt: null,
    drawDone: false,
    drawAt: null,
    lastDrawPrize: null,
    physicalPrizeNotice: null,
    lastError: null,
  };
}

/** 闭合白名单：只认已知布尔/字符串/时间戳字段，其余丢弃。 */
export function normaliseProgress(raw: unknown): RewardsProgress | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record["day"] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record["day"])) return null;
  const base = freshProgress(record["day"]);
  const numOrNull = (value: unknown): number | null =>
    typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
  const boolOr = (value: unknown, fallback: boolean): boolean => typeof value === "boolean" ? value : fallback;
  const strOrNull = (value: unknown): string | null => typeof value === "string" ? value : null;
  return {
    day: record["day"],
    signinDone: boolOr(record["signinDone"], base.signinDone),
    signinAt: numOrNull(record["signinAt"]),
    drawDone: boolOr(record["drawDone"], base.drawDone),
    drawAt: numOrNull(record["drawAt"]),
    lastDrawPrize: strOrNull(record["lastDrawPrize"]),
    physicalPrizeNotice: strOrNull(record["physicalPrizeNotice"]),
    lastError: strOrNull(record["lastError"]),
  };
}

export function rewardsFilePath(): string {
  return join(homedir(), ".dsh", "dsh-connect-dumate.rewards.json");
}

/** 坏文件/不存在都按当天全新进度处理，不让插件启动失败。 */
export function readProgress(path: string = rewardsFilePath(), nowMs: number = Date.now()): RewardsProgress {
  try {
    const text = readFileSync(path, "utf8");
    const parsed = normaliseProgress(JSON.parse(text) as unknown);
    if (parsed === null) return freshProgress(localDayKey(nowMs));
    // 跨天自动重置。
    return parsed.day === localDayKey(nowMs) ? parsed : freshProgress(localDayKey(nowMs));
  } catch {
    return freshProgress(localDayKey(nowMs));
  }
}

/** 原子写，权限 0600（仅当前用户可读）。 */
export function writeProgress(progress: RewardsProgress, path: string = rewardsFilePath()): RewardsProgress {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = path + ".tmp-" + String(process.pid) + "-" + Math.random().toString(36).slice(2);
  writeFileSync(temporary, JSON.stringify(normaliseProgress(progress) ?? progress, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
  return progress;
}
