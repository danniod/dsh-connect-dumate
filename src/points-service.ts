/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无（原子写与 mode 0600 沿用本项目 src/settings-store.ts 口径）
 * 改动了什么：签到与抽奖彻底拆分——createCheckInFlow 只管签到（wx 占位防并发、北京时间每天一次）；
 *             createDrawFlow 独立管抽奖（原子占位防重复、最近结果落盘、过期清理），两条流程互不调用、互不依赖；
 *             startDailyCheckIn 只做自动签到，startDailyDraw 独立做自动抽奖，两条调度互不调用；30 分钟 tick 逐账号 opt-in。
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, unlinkSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CloudAccount, DrawResult } from "./contract";

const dayInChina = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" });

type Entry = { day: string; draw: DrawResult };

function readEntry(path: string): Entry | undefined {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
  const { day, draw } = JSON.parse(text);
  if (typeof day === "string") {
    if (draw?.kind === "points" && Number.isFinite(draw.points)) return { day, draw: { kind: "points", points: draw.points } };
    if (draw?.kind === "prize" && typeof draw.name === "string") return { day, draw: { kind: "prize", name: draw.name } };
    if (draw?.kind === "skipped" || draw?.kind === "unconfirmed") return { day, draw: { kind: draw.kind } };
  }
  throw new Error("invalid draw record");
}

type CheckInEntry = { day: string; state: "done" | "pending"; at: number };
const checkInLockMs = 60_000;

function readCheckInEntry(path: string): CheckInEntry | undefined {
  let text: string;
  try { text = readFileSync(path, "utf8"); } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
  const entry = JSON.parse(text) as Partial<CheckInEntry>;
  if (typeof entry.day !== "string" || (entry.state !== "done" && entry.state !== "pending") ||
      typeof entry.at !== "number" || !Number.isFinite(entry.at)) throw new Error("invalid check-in record");
  return { day: entry.day, state: entry.state, at: entry.at };
}

/**
 * 只负责签到：wx 占位防并发签到、北京时间每天一次、失败留待重试。
 * 不读取、不调用任何抽奖逻辑，返回的 void 表示签到完成与否。
 */
export function createCheckInFlow(
  directory: string,
  checkIn: (account: CloudAccount) => Promise<void>,
) {
  const pending = new Map<string, Promise<void>>();
  const folderFor = (id: string) => join(directory, createHash("sha256").update(id).digest("hex"));
  const save = (path: string, entry: unknown) => {
    writeFileSync(path + ".tmp", JSON.stringify(entry), { mode: 0o600 });
    renameSync(path + ".tmp", path);
  };
  const run = (account: CloudAccount): Promise<void> => {
    const id = account.id;
    const existing = pending.get(id);
    if (existing) return existing;
    const task = (async (): Promise<void> => {
      const day = dayInChina.format(Date.now());
      const folder = folderFor(id);
      const checkInPath = join(folder, "check-in.json");
      let alreadyDone = false;
      let reservedNow = false;
      try {
        const prior = readCheckInEntry(checkInPath);
        if (prior?.day === day && prior.state === "done") alreadyDone = true;
        if (!alreadyDone) {
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          for (let attempt = 0; attempt < 2 && !alreadyDone && !reservedNow; attempt += 1) {
            try {
              writeFileSync(checkInPath, JSON.stringify({ day, state: "pending", at: Date.now() }), { flag: "wx", mode: 0o600 });
              reservedNow = true;
            } catch (err) {
              if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
              const held = readCheckInEntry(checkInPath);
              if (held?.day === day && held.state === "done") { alreadyDone = true; break; }
              // 另一实例正在签到：本次不重复 POST，正常结束视为已完成。
              if (held?.day === day && held.state === "pending" && Date.now() - held.at < checkInLockMs) return;
              try { unlinkSync(checkInPath); } catch (unlinkErr) { if ((unlinkErr as NodeJS.ErrnoException).code !== "ENOENT") throw unlinkErr; }
            }
          }
          if (!alreadyDone && !reservedNow) return;
        }
        if (reservedNow) {
          await checkIn(account);
          save(checkInPath, { day, state: "done", at: Date.now() });
        }
      } catch {
        if (reservedNow) {
          try {
            const held = readCheckInEntry(checkInPath);
            if (held?.day === day && held.state === "pending") unlinkSync(checkInPath);
          } catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; }
        }
        throw new Error("签到未完成，请重试");
      }
    })().finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
  };
  return { run };
}

/**
 * 只负责抽奖：与签到无任何依赖。原子占位防同日重复 POST、最近结果落盘、过期记录清理。
 * beforePost 由 draw API 在确认有剩余次数后调用，用于占位；占位失败时抽奖调用方抛错，不重复 POST。
 */
export function createDrawFlow(
  directory: string,
  draw: (account: CloudAccount, beforePost?: () => void) => Promise<DrawResult>,
) {
  const pending = new Map<string, Promise<DrawResult>>();
  const folderFor = (id: string) => join(directory, createHash("sha256").update(id).digest("hex"));
  const transient = new Map<string, Entry>();
  const save = (path: string, entry: unknown) => {
    writeFileSync(path + ".tmp", JSON.stringify(entry), { mode: 0o600 });
    renameSync(path + ".tmp", path);
  };
  const run = (account: CloudAccount): Promise<DrawResult> => {
    const id = account.id;
    const existing = pending.get(id);
    if (existing) return existing;
    const task = (async (): Promise<DrawResult> => {
      const day = dayInChina.format(Date.now());
      const folder = folderFor(id);
      const drawPath = join(folder, day + ".json");
      const remember = (result: DrawResult) => {
        transient.set(id, { day, draw: result });
        return result;
      };
      if (account.consoleCookieVerified !== true) return remember({ kind: "loginRequired" });
      try {
        const existing = readEntry(drawPath);
        if (existing) return existing.draw;
        let reserved = false;
        const result = await draw(account, () => {
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          // 只有占位成功者可以 POST，并用结果替换占位记录。
          writeFileSync(drawPath, JSON.stringify({ day, draw: { kind: "unconfirmed" } }), { flag: "wx", mode: 0o600 });
          reserved = true;
        });
        if (!reserved) return readEntry(drawPath)?.draw ?? remember(result);
        save(drawPath, { day, draw: result });
        for (const old of readdirSync(folder)) {
          if (old.endsWith(".json") && old !== "check-in.json" && old < day) unlinkSync(join(folder, old));
        }
        return result;
      } catch {
        try { return readEntry(drawPath)?.draw ?? remember({ kind: "unconfirmed" }); }
        catch { return { kind: "unconfirmed" }; }
      }
    })().finally(() => pending.delete(id));
    pending.set(id, task);
    return task;
  };
  const lastDraw = (id: string): DrawResult | undefined => {
    const recent = transient.get(id);
    if (recent?.draw.kind === "loginRequired") return recent.draw;
    const folder = folderFor(id);
    try {
      const latest = readdirSync(folder).filter(file => file.endsWith(".json") && file !== "check-in.json").sort().at(-1);
      if (recent && (!latest || latest < recent.day + ".json")) return recent.draw;
      return latest ? readEntry(join(folder, latest))?.draw : undefined;
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === "ENOENT" ? recent?.draw : { kind: "unconfirmed" };
    }
  };
  return { run, lastDraw };
}

export function startDailyCheckIn(
  accounts: () => readonly CloudAccount[],
  checkIn: (account: CloudAccount) => Promise<void>,
): () => void {
  const done = new Map<string, string>();
  const pending = new Set<string>();
  const tick = () => {
    const today = dayInChina.format(Date.now());
    const current = accounts();
    for (const id of done.keys()) if (!current.some(a => a.id === id)) done.delete(id);
    for (const account of current) {
      const key = today;
      if (!account.enabled || account.autoCheckIn !== true || done.get(account.id) === key || pending.has(account.id)) continue;
      pending.add(account.id);
      void (async () => {
        try {
          await checkIn(account);
          done.set(account.id, key);
        } catch {
          // 下次轮询重新查官方状态，不假定本次签到成功。
        } finally {
          pending.delete(account.id);
        }
      })();
    }
  };
  tick();
  const timer = setInterval(tick, 30 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}

/**
 * 独立的每日自动抽奖调度：与签到调度完全分离，只读账号的 autoDraw opt-in，
 * 调用传入的抽奖流程（通常是 createDrawFlow().run，其自身已按日防重复）。
 * 仅对可重试结果（statusUnavailable / loginRequired）在下次 tick 再试；
 * 其余结果（points / prize / skipped / unconfirmed）当天标记完成，不再重复。
 */
export function startDailyDraw(
  accounts: () => readonly CloudAccount[],
  draw: (account: CloudAccount) => Promise<DrawResult>,
): () => void {
  const done = new Map<string, string>();
  const pending = new Set<string>();
  const retryable = (kind: DrawResult["kind"]) => kind === "statusUnavailable" || kind === "loginRequired";
  const tick = () => {
    const today = dayInChina.format(Date.now());
    const current = accounts();
    for (const id of done.keys()) if (!current.some(a => a.id === id)) done.delete(id);
    for (const account of current) {
      const key = today;
      if (!account.enabled || account.autoDraw !== true || done.get(account.id) === key || pending.has(account.id)) continue;
      pending.add(account.id);
      void (async () => {
        try {
          const result = await draw(account);
          if (!retryable(result.kind)) done.set(account.id, key);
        } catch {
          // 下次轮询重试，不假定本次抽奖成功。
        } finally {
          pending.delete(account.id);
        }
      })();
    }
  };
  tick();
  const timer = setInterval(tick, 30 * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
