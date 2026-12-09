/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：用临时目录覆盖 src/points-service.ts 的签到/抽奖两条独立流程——wx 占位防重复、
 *            按北京时间每日记录、并发去重与定时调度；两流程互不读写对方状态，不访问真实账号
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CloudAccount, DrawResult } from "../src/contract";
import { createCheckInFlow, createDrawFlow, startDailyCheckIn, startDailyDraw } from "../src/points-service";

const account = (id: string, enabled = true, autoCheckIn?: boolean, autoDraw?: boolean): CloudAccount =>
  ({ id, cookie: "fixture", enabled, autoCheckIn, autoDraw, createdAt: 1 });

const points = { kind: "points", points: 8 } as const;
const verified: CloudAccount = { ...account("fixture", true, true), consoleCookieVerified: true };
const folderFor = (dir: string, id: string) => join(dir, createHash("sha256").update(id).digest("hex"));

describe("daily check-in", () => {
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

  it("never consults draw state or draw results", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const check = vi.fn(async (): Promise<void> => {});
    const stop = startDailyCheckIn(() => [verified], check);
    try {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      // 失败也不依赖任何抽奖结果：签到完成后当天不会再轮询。
      expect(check).toHaveBeenCalledTimes(1);
    } finally { stop(); }
  });
});

describe("daily draw", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("runs only for enabled opt-ins, once per China calendar day, until disposed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T15:20:00Z"));
    const pool = [account("a", true, undefined, true), account("b"), account("c", false, undefined, true)];
    const draw = vi.fn(async (_a: CloudAccount): Promise<DrawResult> => points);
    const stop = startDailyDraw(() => pool, draw);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(draw.mock.calls.map(([a]) => a.id)).toEqual(["a"]);
    pool[1].autoDraw = true;
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(draw.mock.calls.map(([a]) => a.id)).toEqual(["a", "a", "b"]);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("retries only retryable results and never reenters busy accounts", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    let finish!: () => void;
    const busy = new Promise<void>(resolve => { finish = resolve; });
    const draw = vi.fn(async (a: CloudAccount): Promise<DrawResult> => {
      if (a.id === "busy") await busy;
      if (a.id === "retry") return { kind: "statusUnavailable" };
      if (a.id === "bad") throw new Error("unavailable");
      return points;
    });
    const pool = ["busy", "retry", "bad", "good"].map(id => account(id, true, undefined, true));
    const stop = startDailyDraw(() => pool, draw);
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    // retry/bad 可重试，good 完成不再调用，busy 进行中跳过。
    expect(draw.mock.calls.map(([a]) => a.id)).toEqual(["busy", "retry", "bad", "good", "retry", "bad"]);
    finish();
    stop();
  });

  it("does not consult check-in state or results", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const draw = vi.fn(async (): Promise<DrawResult> => ({ kind: "skipped" }));
    const stop = startDailyDraw(() => [account("a", true, true, true)], draw);
    try {
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(draw).toHaveBeenCalledTimes(1);
    } finally { stop(); }
  });
});

describe("check-in once (no draw)", () => {
  const dirs: string[] = [];
  const directory = () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-checkin-test-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("skips check-in after a same-day done marker, including after restart", async () => {
    const dir = directory();
    const check = vi.fn(async (_a: CloudAccount) => {});
    expect(await createCheckInFlow(dir, check).run(verified)).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(1);
    const marker = join(folderFor(dir, verified.id), "check-in.json");
    expect(JSON.parse(readFileSync(marker, "utf8"))).toMatchObject({ day: expect.any(String), state: "done" });
    check.mockClear();
    expect(await createCheckInFlow(dir, check).run(verified)).toBeUndefined();
    expect(check).not.toHaveBeenCalled();
    // 签到目录里只有签到记录，不会出现抽奖记录。
    expect(readdirSync(folderFor(dir, verified.id))).toEqual(["check-in.json"]);
  });

  it("concurrent instances only let one POST, and a late caller is a no-op", async () => {
    const dir = directory();
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    let started!: () => void;
    const startedPromise = new Promise<void>(resolve => { started = resolve; });
    const check = vi.fn(async (a: CloudAccount) => { started(); await delay; });
    const first = createCheckInFlow(dir, check).run(verified);
    await startedPromise;
    const loser = createCheckInFlow(dir, check);
    try { expect(await loser.run(verified)).toBeUndefined(); } finally { release(); }
    expect(await first).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(1);
    expect(await loser.run(verified)).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("failed check-in leaves no done marker and can retry", async () => {
    const dir = directory();
    const check = vi.fn(async (_a: CloudAccount): Promise<void> => { throw new Error("network"); });
    const flow = createCheckInFlow(dir, check);
    await expect(flow.run(verified)).rejects.toThrow("签到未完成，请重试");
    expect(check).toHaveBeenCalledTimes(1);
    expect(readdirSync(folderFor(dir, verified.id))).toEqual([]);
    check.mockResolvedValueOnce(undefined);
    expect(await createCheckInFlow(dir, check).run(verified)).toBeUndefined();
    expect(check).toHaveBeenCalledTimes(2);
  });
});

describe("draw reservation (standalone)", () => {
  const dirs: string[] = [];
  const directory = () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-draw-test-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it.each(["statusUnavailable", "skipped"] as const)("%s leaves no record; manual retry after restart draws once", async kind => {
    const dir = directory();
    const draw = vi.fn(async (_account: CloudAccount, beforePost?: () => void): Promise<DrawResult> => {
      beforePost!();
      return points;
    }).mockResolvedValueOnce({ kind });
    const restart = () => createDrawFlow(dir, draw);
    const first = restart();
    expect(await first.run(verified)).toEqual({ kind });
    expect(first.lastDraw(verified.id)).toEqual({ kind });
    expect(readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".json"))).toEqual([]);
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
    const flow = (slow: boolean) => createDrawFlow(dir, async (_, beforePost) => {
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

  it("requires verified console cookie without touching the API", async () => {
    const dir = directory();
    const draw = vi.fn(async (): Promise<DrawResult> => points);
    const flow = createDrawFlow(dir, draw);
    expect(await flow.run(account("fresh"))).toEqual({ kind: "loginRequired" });
    expect(flow.lastDraw("fresh")).toEqual({ kind: "loginRequired" });
    expect(draw).not.toHaveBeenCalled();
    expect(readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(name => name.endsWith(".json"))).toEqual([]);
  });

  it("keeps draw records separate from check-in records in its own directory", async () => {
    const drawDir = directory();
    const checkDir = directory();
    const draw = vi.fn(async (_: CloudAccount, beforePost?: () => void): Promise<DrawResult> => { beforePost!(); return points; });
    await createDrawFlow(drawDir, draw).run(verified);
    await createCheckInFlow(checkDir, async () => {}).run(verified);
    expect(readdirSync(folderFor(drawDir, verified.id))).toEqual([expect.stringMatching(/\.json$/)]);
    expect(readdirSync(folderFor(drawDir, verified.id))).not.toContain("check-in.json");
    expect(readdirSync(folderFor(checkDir, verified.id))).toEqual(["check-in.json"]);
    expect(draw).toHaveBeenCalledTimes(1);
  });
});
