/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无（原子写与 mode 0600 沿用本项目 src/settings-store.ts 口径）
 * 改动了什么：按 sha256(account.id) 分目录保存逐账号签到标记与抽奖结果，wx 占位防并发重复签到、原子抽奖占位防重复抽奖；
 *             同一天多次触发、重启或 auto/manual 交叉均只写一次签到，已签到只补抽奖；过期记录清理；
 *             30 分钟 tick 的每日自动签到仅宿主运行时逐账号 opt-in、北京时间每天一次；statusUnavailable 不当天判定完成，留待下次重试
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

export function createCheckInFlow(
  directory: string,
  checkIn: (account: CloudAccount) => Promise<void>,
  drawAfterCheckIn: (account: CloudAccount, beforePost?: () => void) => Promise<DrawResult>,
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
      const checkInPath = join(folder, "check-in.json");
      const drawPath = join(folder, day + ".json");
      const remember = (draw: DrawResult) => {
        transient.set(id, { day, draw });
        return draw;
      };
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
              if (held?.day === day && held.state === "pending" && Date.now() - held.at < checkInLockMs) return remember({ kind: "unconfirmed" });
              try { unlinkSync(checkInPath); } catch (unlinkErr) { if ((unlinkErr as NodeJS.ErrnoException).code !== "ENOENT") throw unlinkErr; }
            }
          }
          if (!alreadyDone && !reservedNow) return remember({ kind: "unconfirmed" });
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
      if (account.consoleCookieVerified !== true) return remember({ kind: "loginRequired" });
      transient.delete(id);
      let reserved = false;
      try {
        const existing = readEntry(drawPath);
        if (existing) return existing.draw;
        const draw = await drawAfterCheckIn(account, () => {
          mkdirSync(folder, { recursive: true, mode: 0o700 });
          // Only the owner of this placeholder may POST and replace it with the result.
          writeFileSync(drawPath, JSON.stringify({ day, draw: { kind: "unconfirmed" } }), { flag: "wx", mode: 0o600 });
          reserved = true;
        });
        if (!reserved) return readEntry(drawPath)?.draw ?? remember(draw);
        save(drawPath, { day, draw });
        for (const old of readdirSync(folder)) {
          if (old.endsWith(".json") && old !== "check-in.json" && old < day) unlinkSync(join(folder, old));
        }
        return draw;
      } catch {
        try { return readEntry(drawPath)?.draw ?? remember({ kind: reserved ? "unconfirmed" : "statusUnavailable" }); }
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
  checkIn: (account: CloudAccount) => Promise<DrawResult | void>,
): () => void {
  const done = new Map<string, string>();
  const pending = new Set<string>();
  const tick = () => {
    const today = dayInChina.format(Date.now());
    const current = accounts();
    for (const id of done.keys()) if (!current.some(a => a.id === id)) done.delete(id);
    for (const account of current) {
      const key = account.consoleCookieVerified ? today + ":verified" : today;
      if (!account.enabled || account.autoCheckIn !== true || done.get(account.id) === key || pending.has(account.id)) continue;
      pending.add(account.id);
      void (async () => {
        try {
          const draw = await checkIn(account);
          if (draw?.kind !== "statusUnavailable") done.set(account.id, key);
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
