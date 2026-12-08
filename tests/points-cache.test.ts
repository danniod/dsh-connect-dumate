/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：覆盖 src/points-cache.ts 的派生缓存读写：损坏文件/条目被丢弃、合法条目保留并限流，
 *             写入为 0600 且不留临时文件；不访问网络。
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readPointsCache, writePointsCache } from "../src/points-cache";

const dir = () => mkdtempSync(join(tmpdir(), "dumate-points-cache-"));
const snapshot = { balance: 5, expiring: { amount: 2, expiresAt: "2026-12-08T15:59:59.000Z" }, updatedAt: 1 };

describe("points cache", () => {
  it("keeps valid entries and drops malformed files or rows", () => {
    const path = join(dir(), "points.json");
    writeFileSync(path, JSON.stringify({
      good: snapshot,
      zero: { balance: 0, expiring: null, updatedAt: 2 },
      missing: { expiring: null, updatedAt: 3 },
      badExpiry: { balance: 1, expiring: { amount: 1, expiresAt: "never" }, updatedAt: 4 },
      "__proto__": snapshot,
    }));
    expect(readPointsCache(path)).toEqual({
      good: snapshot,
      zero: { balance: 0, expiring: null, updatedAt: 2 },
    });
    writeFileSync(path, "{not json");
    expect(readPointsCache(path)).toEqual({});
    expect(readPointsCache(join(dir(), "absent.json"))).toEqual({});
  });

  it("writes atomically with owner-only permissions", () => {
    const path = join(dir(), "points.json");
    writePointsCache(path, { good: snapshot });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ good: snapshot });
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(readPointsCache(path + "." + process.pid + ".tmp")).toEqual({});
  });

  it("caps the cache at one hundred entries", () => {
    const path = join(dir(), "points.json");
    const cache = Object.fromEntries(Array.from({ length: 120 }, (_, index) => ["a" + index, snapshot]));
    writePointsCache(path, cache);
    expect(Object.keys(readPointsCache(path))).toHaveLength(100);
  });
});
