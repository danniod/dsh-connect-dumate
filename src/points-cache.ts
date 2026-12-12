/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：积分余额/最近到期积分是官方接口的派生缓存，单独落盘为设置文件旁的 .points.json，
 *             避免按账号刷新频率反复重写含 Cookie 的设置文件；读取时逐条校验，坏条目直接丢弃，
 *             并把旧版本写入的小数余额/到期额归一到整数展示口径。
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { roundPoints, type PointsExpiry, type PointsSnapshot } from "./contract";

export type PointsCache = Record<string, PointsSnapshot>;

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function expiry(value: unknown): PointsExpiry | null {
  if (value === null) return null;
  const raw = object(value);
  const amount = raw?.amount;
  const expiresAt = raw?.expiresAt;
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) return null;
  if (typeof expiresAt !== "string" || !Number.isFinite(Date.parse(expiresAt))) return null;
  return { amount: roundPoints(amount), expiresAt };
}

function snapshot(value: unknown): PointsSnapshot | null {
  const raw = object(value);
  if (raw === undefined) return null;
  const balance = raw.balance;
  const updatedAt = raw.updatedAt;
  if (typeof balance !== "number" || !Number.isFinite(balance)) return null;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  if (raw.expiring !== undefined && raw.expiring !== null && expiry(raw.expiring) === null) return null;
  return { balance: roundPoints(balance), expiring: expiry(raw.expiring), updatedAt };
}

/** 读取派生缓存；文件缺失、格式错误或条目损坏时返回可用部分，绝不抛错。 */
export function readPointsCache(path: string): PointsCache {
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(path, "utf8")); }
  catch { return {}; }
  const entries = object(raw);
  if (entries === undefined) return {};
  const result: PointsCache = {};
  for (const [id, value] of Object.entries(entries)) {
    if (id.length === 0 || id.length > 80 || /[\u0000-\u001f]/.test(id)) continue;
    if (id === "__proto__" || id === "constructor" || id === "prototype") continue;
    const entry = snapshot(value);
    if (entry !== null) result[id] = entry;
    if (Object.keys(result).length >= 100) break;
  }
  return result;
}

/** 原子写入派生缓存（mode 0600）；调用方决定是否吞掉失败。 */
export function writePointsCache(path: string, cache: PointsCache): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + "." + process.pid + ".tmp";
  writeFileSync(temporary, JSON.stringify(cache), { mode: 0o600 });
  chmodSync(temporary, 0o600);
  renameSync(temporary, path);
}
