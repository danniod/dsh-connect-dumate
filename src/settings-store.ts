/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）；dumate2api（MIT, wearetheone777）——账号明文 Cookie 落盘与去重口径
 * 参考了什么：插件自有设置文件的原子写与读回、闭合字段白名单，以及逐模型 contextBudgets 字典的持久化形态；
 *             accounts.js 的「BDUSS 必填、按 BDUSS 尾 6 位去重、明文 Cookie 落盘 mode 0600」账号池口径
 * 改动了什么：0.3.0起只持久化 enabledModelIds / contextBudgets / accountRefreshSeconds / accounts / scheduleMode / activeAccountId；
 *             Cookie 只出现在 settings 文件里且文件 mode 0600，任何公开响应不回显；缓存目录读取时逐项校验 id/name 合法且条目数 ≤200。
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import {
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNT_REFRESH_OPTIONS, ACCOUNTS_FIELD, SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD,
  AUTO_MODEL_FIELD, AUTO_MODEL_LEVELS, AUTO_MODEL_TRACKS, DEFAULT_AUTO_LEVELS, LEGACY_AUTO_MODEL_FIELD, levelsOf,
  type AutoLevels, type AutoModelLevel, type AutoModelTrack, type CloudAccount, type DumateModel, type ScheduleMode,
} from "./contract";
import { normaliseContextBudgets } from "./context-budget";

export const MAX_CACHED_MODELS = 200;
export const MAX_ACCOUNTS = 50;
const MAX_COOKIE_LENGTH = 65536;

/** 账号轮询间隔：只认下拉档位里的非负整数，其余一律拒绝。 */
export function normaliseAccountRefresh(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isInteger(raw)) return undefined;
  return (ACCOUNT_REFRESH_OPTIONS as readonly number[]).includes(raw) ? raw : undefined;
}

export interface StoredSettings {
  /** 缺省表示「尚未配置」，此时向宿主提供完整目录。 */
  enabledModelIds?: readonly string[];
  /** 逐模型本地 DSH 上下文预算；缺省或空对象表示全部使用默认档。 */
  contextBudgets?: Readonly<Record<string, number>>;
  /** 账号池状态自动刷新间隔（秒）；0 表示关闭，缺省按 60 秒处理。 */
  accountRefreshSeconds?: number;
  /** 云端账号池（内部形态含 Cookie）：只落盘到插件设置文件，绝不回显。 */
  accounts?: readonly CloudAccount[];
  /** 调度模式：manual 只选活跃账号，auto 由服务端轮询可用账号。 */
  scheduleMode?: ScheduleMode;
  /** 手动模式下的活跃账号 id。 */
  activeAccountId?: string;
  /** 「自动」模型按通道记录的默认档位；缺省按 text.L0 / mm.L0 处理。 */
  autoLevels?: AutoLevels;
}

/**
 * 「自动」档位白名单：每个通道的 level 都必须合法，任何一项非法整体忽略；
 * 合法项再收敛到该通道真实存在的档位（mm 只有 L0，旧值的 mm.L1/L2 落到 mm.L0）。
 */
export function normaliseAutoLevels(raw: unknown): AutoLevels | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  for (const track of AUTO_MODEL_TRACKS) {
    if (!(AUTO_MODEL_LEVELS as readonly unknown[]).includes(rec[track])) return undefined;
  }
  return levelsOf(rec as AutoLevels);
}

/** 兼容 0.3.x 的 {track, level} 形态：映射成该通道记档位、另一通道用默认档。 */
export function autoLevelsOfLegacy(raw: unknown): AutoLevels | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const track = rec.track;
  const level = rec.level;
  if (!(AUTO_MODEL_TRACKS as readonly unknown[]).includes(track)) return undefined;
  if (!(AUTO_MODEL_LEVELS as readonly unknown[]).includes(level)) return undefined;
  return levelsOf({ ...DEFAULT_AUTO_LEVELS, [track as AutoModelTrack]: level as AutoModelLevel });
}

/** 布尔开关白名单解析：只认 true/false，其余一律忽略（保持缺省关闭）。 */
export function normaliseBoolean(raw: unknown): boolean | undefined {
  return typeof raw === "boolean" ? raw : undefined;
}

/** 账号池里的 Cookie 白名单：只认 1..65536 字符的 string（trim 后非空），必须含 BDUSS，其余忽略。 */
export function normaliseAccountCookie(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_COOKIE_LENGTH) return undefined;
  if (!/BDUSS=/.test(value)) return undefined;
  return value;
}

function normaliseAccountId(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value) ? value : undefined;
}

function positiveIntOrNull(raw: unknown): number | null | undefined {
  if (raw === null || raw === undefined) return raw;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
}

/** 账号池闭合校验：逐条校验、按 BDUSS 尾 6 位去重，超限或出现坏条目则整体丢弃。 */
export function normaliseAccounts(raw: unknown): readonly CloudAccount[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ACCOUNTS) return undefined;
  const seen = new Set<string>();
  const out: CloudAccount[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = normaliseAccountId(rec.id);
    const cookie = normaliseAccountCookie(rec.cookie);
    const enabled = normaliseBoolean(rec.enabled);
    const createdAt = typeof rec.createdAt === "number" && Number.isFinite(rec.createdAt) ? rec.createdAt : undefined;
    if (id === undefined || cookie === undefined || enabled === undefined || createdAt === undefined) continue;
    const tail = bdussTail(cookie);
    if (seen.has(tail)) continue;
    seen.add(tail);
    const uid = typeof rec.uid === "string" ? rec.uid.slice(0, 64) : undefined;
    const nickname = typeof rec.nickname === "string" ? rec.nickname.slice(0, 64) : undefined;
    const lastUsedAt = positiveIntOrNull(rec.lastUsedAt);
    if (lastUsedAt === undefined) return undefined;
    const lastError = typeof rec.lastError === "string" ? rec.lastError.slice(0, 128) : null;
    out.push({
      id, cookie, enabled, createdAt,
      ...(rec.consoleCookieVerified === true ? { consoleCookieVerified: true as const } : {}),
      ...(rec.autoCheckIn === true ? { autoCheckIn: true } : {}),
      ...(rec.autoDraw === true ? { autoDraw: true } : {}),
      ...(uid !== undefined ? { uid } : {}),
      ...(nickname !== undefined ? { nickname } : {}),
      lastUsedAt: lastUsedAt ?? null,
      lastError,
    });
  }
  return out;
}

export function bdussTail(cookie: string): string {
  const match = /(?:^|;\s*)BDUSS=([^;]+)/.exec(cookie);
  if (!match) return "";
  const value = match[1]!.trim();
  return value.length > 6 ? value.slice(-6) : value;
}

/** 调度模式白名单：只认 manual/auto。 */
export function normaliseScheduleMode(raw: unknown): ScheduleMode | undefined {
  return raw === "manual" || raw === "auto" ? raw : undefined;
}

/** 缓存目录只要有一项 id/name 不合法就整体丢弃，防止整个 provider 被宿主判 INVALID_CATALOG；重复 id 只跳过。 */
function normaliseCachedModels(raw: unknown): readonly DumateModel[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CACHED_MODELS) return undefined;
  const seen = new Set<string>();
  const out: DumateModel[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || rec.id.length === 0
      || typeof rec.name !== "string" || rec.name.length === 0) return undefined;
    if (seen.has(rec.id)) continue;
    seen.add(rec.id);
    out.push(rec as unknown as DumateModel);
  }
  return out.length > 0 ? out : undefined;
}

/** 闭合白名单：只认已声明且形态合法的字段；其余字段一律不持久化。 */
export function normaliseSettings(raw: unknown): StoredSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const out: StoredSettings = {};
  const ids = record[ENABLED_MODEL_IDS_FIELD];
  if (Array.isArray(ids) && ids.every((entry) => typeof entry === "string")) {
    out.enabledModelIds = ids as string[];
  }
  const budgets = normaliseContextBudgets(record[CONTEXT_BUDGETS_FIELD]);
  if (Object.keys(budgets).length > 0) out.contextBudgets = budgets;
  const cached = normaliseCachedModels(record["cachedModels"]);
  if (cached !== undefined) {
    out.enabledModelIds = out.enabledModelIds ?? [];
    out.contextBudgets = out.contextBudgets ?? {};
  }
  const refresh = normaliseAccountRefresh(record[ACCOUNT_REFRESH_FIELD]);
  if (refresh !== undefined) out.accountRefreshSeconds = refresh;
  const accounts = normaliseAccounts(record[ACCOUNTS_FIELD]);
  if (accounts !== undefined) out.accounts = accounts;
  const schedule = normaliseScheduleMode(record[SCHEDULE_MODE_FIELD]);
  if (schedule !== undefined) out.scheduleMode = schedule;
  const active = normaliseAccountId(record[ACTIVE_ACCOUNT_ID_FIELD]);
  if (active !== undefined) out.activeAccountId = active;
  // 新键优先；再兼容 0.3.x 的 autoModel（{track, level}）与同名新形态。
  const auto = normaliseAutoLevels(record[AUTO_MODEL_FIELD])
    ?? autoLevelsOfLegacy(record[AUTO_MODEL_FIELD])
    ?? normaliseAutoLevels(record[LEGACY_AUTO_MODEL_FIELD])
    ?? autoLevelsOfLegacy(record[LEGACY_AUTO_MODEL_FIELD]);
  if (auto !== undefined) out.autoLevels = auto;
  return out;
}

export function settingsFilePath(): string {
  return join(homedir(), ".dsh", "dsh-connect-dumate.settings.json");
}

/** 读损坏或不存在的文件都按「未配置」处理，不让插件启动失败。 */
export function readStoredSettings(path: string = settingsFilePath()): StoredSettings {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return {};
  }
  try {
    return normaliseSettings(JSON.parse(text) as unknown);
  } catch {
    return {};
  }
}

function commit(settings: StoredSettings, path: string): StoredSettings {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const temporary = path + ".tmp-" + String(process.pid) + "-" + Math.random().toString(36).slice(2);
  writeFileSync(temporary, JSON.stringify(normaliseSettings(settings), null, 2), "utf8");
  try { chmodSync(temporary, 0o600); } catch { /* Windows 等平台忽略 */ }
  renameSync(temporary, path);
  return readStoredSettings(path);
}

/** 全量覆盖写入（保留给旧调用与单测）。 */
export function writeStoredSettings(settings: StoredSettings, path: string = settingsFilePath()): StoredSettings {
  return commit(settings, path);
}

/** 局部合并写入：保存启用清单/预算或连接配置时，不擦掉磁盘上的其它字段。 */
export function patchStoredSettings(patch: StoredSettings, path: string = settingsFilePath()): StoredSettings {
  return commit({ ...readStoredSettings(path), ...patch }, path);
}

/** 单字段便捷写法（保留给旧调用与单测）。 */
export function writeEnabledModelIds(ids: readonly string[], path: string = settingsFilePath()): StoredSettings {
  return patchStoredSettings({ [ENABLED_MODEL_IDS_FIELD]: [...ids] }, path);
}
