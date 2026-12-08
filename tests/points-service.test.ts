/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：用临时目录覆盖 src/points-service.ts 的 wx 占位防重复、按北京时间每日记录与定时调度分支，不访问真实账号
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CloudAccount, DrawResult } from "../src/contract";
import { createCheckInFlow, startDailyCheckIn } from "../src/points-service";

const account = (id: string, enabled = true, autoCheckIn?: boolean): CloudAccount =>
  ({ id, cookie: "fixture", enabled, autoCheckIn, createdAt: 1 });

describe("daily points check-in", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("runs only for enabled opt-ins, once per China calendar day, until disposed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T15:20:00Z"));
    const pool = [account("a", true, true), account("b"), account("c", false, true)];
    const check = vi.fn(async (_a: CloudAccount) => {});
    const stop = startDailyCheckIn(() => pool, check);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(check.mock.calls.map(([a]) => a.id)).toEqual(["a"]);
    pool[1].autoCheckIn = true;
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(check.mock.calls.map(([a]) => a.id)).toEqual(["a", "a", "b"]);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not reenter busy accounts or let failures suppress other accounts", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    let finish!: () => void;
    const busy = new Promise<void>(resolve => { finish = resolve; });
    const check = vi.fn(async (a: CloudAccount) => {
      if (a.id === "busy") await busy;
      if (a.id === "bad") throw new Error("unavailable");
    });
    const pool = ["busy", "bad", "good"].map(id => account(id, true, true));
    const stop = startDailyCheckIn(() => pool, check);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(check.mock.calls.map(([a]) => a.id)).toEqual(["busy", "bad", "good", "bad"]);
    finish();
    stop();
  });
});

const points = { kind: "points", points: 8 } as const;
const verified: CloudAccount = { ...account("fixture", true, true), consoleCookieVerified: true };

describe("check-in once", () => {
  const dirs: string[] = [];
  const directory = () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-checkin-test-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const folderFor = (dir: string, id: string) => join(dir, createHash("sha256").update(id).digest("hex"));

  it("skips check-in after a same-day done marker, including after restart", async () => {
    const dir = directory();
    const check = vi.fn(async (_a: CloudAccount) => {});
    const draw = vi.fn(async (_a: CloudAccount, beforePost?: () => void): Promise<DrawResult> => {
      beforePost?.();
      return points;
    });
    expect(await createCheckInFlow(dir, check, draw).run(verified)).toEqual(points);
    expect(check).toHaveBeenCalledTimes(1);
    const marker = join(folderFor(dir, verified.id), "check-in.json");
    expect(JSON.parse(readFileSync(marker, "utf8"))).toMatchObject({ day: expect.any(String), state: "done" });
    check.mockClear();
    draw.mockClear();
    expect(await createCheckInFlow(dir, check, draw).run(verified)).toEqual(points);
    expect(check).not.toHaveBeenCalled();
    expect(draw).not.toHaveBeenCalled();
  });

  it("concurrent instances only let one POST check-in and a late draw still works", async () => {
    const dir = directory();
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const startedPromise = new Promise<void>(resolve => { started = resolve; });
    const check = vi.fn(async (a: CloudAccount) => { started(); await delay; });
    const draw = vi.fn(async (_a: CloudAccount, beforePost?: () => void): Promise<DrawResult> => {
      beforePost?.();
      return points;
    });
    const first = createCheckInFlow(dir, check, draw).run(verified);
    await startedPromise;
    const loser = createCheckInFlow(dir, check, draw);
    try { expect(await loser.run(verified)).toEqual({ kind: "unconfirmed" }); } finally { release(); }
    expect(await first).toEqual(points);
    expect(check).toHaveBeenCalledTimes(1);
    expect(await loser.run(verified)).toEqual(points);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  it("failed check-in leaves no done marker and can retry", async () => {
    const dir = directory();
    const check = vi.fn(async (_a: CloudAccount): Promise<void> => { throw new Error("network"); });
    const draw = vi.fn(async (_a: CloudAccount, beforePost?: () => void): Promise<DrawResult> => {
      beforePost?.();
      return points;
    });
    const flow = createCheckInFlow(dir, check, draw);
    await expect(flow.run(verified)).rejects.toThrow("签到未完成，请重试");
    expect(check).toHaveBeenCalledTimes(1);
    expect(readdirSync(folderFor(dir, verified.id))).toEqual([]);
    check.mockResolvedValueOnce(undefined);
    expect(await createCheckInFlow(dir, check, draw).run(verified)).toEqual(points);
    expect(check).toHaveBeenCalledTimes(2);
  });
});

describe("draw reservation", () => {
  const dirs: string[] = [];
  const directory = () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-draw-test-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it.each(["statusUnavailable", "skipped"] as const)("%s leaves no record; manual retry after restart draws once", async kind => {
    const dir = directory();
    const draw = vi.fn(async (_account: CloudAccount, beforePost?: () => void): Promise<DrawResult> => {
      beforePost!();
      return points;
    }).mockResolvedValueOnce({ kind });
    const restart = () => createCheckInFlow(dir, async () => {}, draw);
    const first = restart();
    expect(await first.run(verified)).toEqual({ kind });
    expect(first.lastDraw(verified.id)).toEqual({ kind });
    expect(readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".json") && !name.endsWith("check-in.json"))).toEqual([]);
    expect(await restart().run(verified)).toEqual(points);
    expect(await restart().run(verified)).toEqual(points);
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it("a racing instance losing the reservation cannot POST or overwrite a success", async () => {
    const dir = directory();
    let resume!: () => void;
    const delay = new Promise<void>(resolve => { resume = resolve; });
    let queried!: () => void;
    const queriedStatus = new Promise<void>(resolve => { queried = resolve; });
    const post = vi.fn(() => points);
    const flow = (slow: boolean) => createCheckInFlow(dir, async () => {}, async (_, beforePost) => {
      if (slow) { queried(); await delay; }
      beforePost!();
      return post();
    });
    const slow = flow(true).run(verified);
    await queriedStatus;
    try { expect(await flow(false).run(verified)).toEqual(points); } finally { resume(); }
    expect(await slow).toEqual(points);
    expect(await flow(false).run(verified)).toEqual(points);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("retries unavailable draw status on the next poll but not after a confirmed zero", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const check = vi.fn(async (): Promise<DrawResult> => ({ kind: "skipped" })).mockResolvedValueOnce({ kind: "statusUnavailable" });
    const stop = startDailyCheckIn(() => [verified], check);
    try {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(check).toHaveBeenCalledTimes(2);
    } finally { stop(); }
  });
});
