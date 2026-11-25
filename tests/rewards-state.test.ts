/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：签到/抽奖进度存储的离线单测：本地日键（非 UTC）、闭合白名单、坏文件容错、
 *             跨天重置、原子写与 0600 权限。
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  localDayKey, freshProgress, normaliseProgress, readProgress, writeProgress,
} from "../src/rewards-state";

function tempFile(): string {
  return join(mkdtempSync(join(tmpdir(), "dumate-rewards-")), "progress.json");
}

describe("rewards progress state", () => {
  it("uses local day keys, not UTC ISO strings", () => {
    // 2026-11-18 00:30 UTC+8 -> 本地仍是 11-18，UTC 还是 11-17。
    const ms = Date.UTC(2026, 10, 17, 16, 30, 0);
    expect(localDayKey(ms)).toBe("2026-11-18");
    expect(new Date(ms).toISOString()).toContain("2026-11-17");
  });

  it("normalises only known fields and rejects malformed records", () => {
    const good = normaliseProgress({
      day: "2026-11-18", signinDone: true, signinAt: 1,
      drawDone: false, drawAt: -1, lastDrawPrize: "积分",
      physicalPrizeNotice: null, lastError: "x", extra: "drop",
    });
    expect(good).toMatchObject({
      day: "2026-11-18", signinDone: true, signinAt: 1,
      drawDone: false, drawAt: null, lastDrawPrize: "积分", lastError: "x",
    });
    expect(good && "extra" in good).toBe(false);
    expect(normaliseProgress({ day: "bad" })).toBeNull();
    expect(normaliseProgress(null)).toBeNull();
  });

  it("treats a missing or corrupt file as a fresh progress for today", () => {
    const path = tempFile();
    expect(readProgress(path, Date.parse("2026-11-18T10:00:00+08:00")))
      .toEqual(freshProgress("2026-11-18"));
    writeFileSync(path, "{not json");
    expect(readProgress(path, Date.parse("2026-11-18T10:00:00+08:00")).day).toBe("2026-11-18");
  });

  it("resets progress automatically across days", () => {
    const path = tempFile();
    writeProgress({ ...freshProgress("2026-11-17"), signinDone: true, signinAt: 1 }, path);
    expect(readProgress(path, Date.parse("2026-11-17T20:00:00+08:00")).signinDone).toBe(true);
    expect(readProgress(path, Date.parse("2026-11-18T08:00:00+08:00")))
      .toEqual(freshProgress("2026-11-18"));
  });

  it("writes atomically with 0600 permissions and valid JSON", () => {
    const path = tempFile();
    writeProgress({ ...freshProgress("2026-11-18"), signinDone: true }, path);
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ day: "2026-11-18", signinDone: true });
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
  });
});
