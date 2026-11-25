/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）；dsh-connect-doubao（MIT, Wahwayhale）旁证
 * 参考了什么：插件自有设置文件的原子写与读回、闭合字段白名单，以及逐模型 contextBudgets 字典的持久化形态
 * 改动了什么：持久化 enabledModelIds / contextBudgets / baseUrl / cachedModels / cachedAt 五个闭合字段；
 *             Inapp Key 永不进入本模块；缓存目录读取时逐项校验 id/name 合法且条目数 ≤200，避免宿主判为 INVALID_CATALOG；
 *             新增 patchStoredSettings 局部合并，使保存启用清单/预算时不擦掉 baseUrl 与缓存；存储路径可注入；坏文件容错为「未配置」。
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import {
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNT_REFRESH_OPTIONS, AUTO_SIGNIN_FIELD, AUTO_DRAW_FIELD, type DumateModel,
} from "./contract";
import { normaliseContextBudgets } from "./context-budget";
import { normaliseLoopbackBaseUrl } from "./connection";

export const MAX_CACHED_MODELS = 200;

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
  /** 公开的本机回环基址；仅此字段落盘，Inapp Key 从不持久化。 */
  baseUrl?: string;
  /** 上次成功读取的公开模型元数据，供宿主重启后首刻即可出现在模型切换列表。 */
  cachedModels?: readonly DumateModel[];
  cachedAt?: number;
  /** 账号主动检测间隔（秒）；0 表示关闭，缺省按 60 秒处理。 */
  accountRefreshSeconds?: number;
  /** 自动每日签到开关（opt-in，缺省关闭）。 */
  autoSignin?: boolean;
  /** 自动每日抽奖开关（opt-in，缺省关闭）。 */
  autoDraw?: boolean;
}

/** 布尔开关白名单解析：只认 true/false，其余一律忽略（保持缺省关闭）。 */
export function normaliseBoolean(raw: unknown): boolean | undefined {
  return typeof raw === "boolean" ? raw : undefined;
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

/** 闭合白名单：只认这八个字段且形态合法；其余字段一律不持久化。 */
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
  const baseUrl = normaliseLoopbackBaseUrl(record["baseUrl"]);
  if (baseUrl !== null) out.baseUrl = baseUrl;
  const cached = normaliseCachedModels(record["cachedModels"]);
  if (cached !== undefined) {
    out.cachedModels = cached;
    const at = record["cachedAt"];
    if (typeof at === "number" && Number.isFinite(at) && at > 0) out.cachedAt = at;
  }
  const refresh = normaliseAccountRefresh(record[ACCOUNT_REFRESH_FIELD]);
  if (refresh !== undefined) out.accountRefreshSeconds = refresh;
  const autoSignin = normaliseBoolean(record[AUTO_SIGNIN_FIELD]);
  if (autoSignin !== undefined) out.autoSignin = autoSignin;
  const autoDraw = normaliseBoolean(record[AUTO_DRAW_FIELD]);
  if (autoDraw !== undefined) out.autoDraw = autoDraw;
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
  writeFileSync(temporary, JSON.stringify(normaliseSettings(settings), null, 2) + "\n", "utf8");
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
