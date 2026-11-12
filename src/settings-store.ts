/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）；dsh-connect-doubao（MIT, Wahwayhale）旁证
 * 参考了什么：插件自有设置文件的原子写与读回、闭合字段白名单，以及逐模型 contextBudgets 字典的持久化形态
 * 改动了什么：持久化 enabledModelIds 与 contextBudgets 两个闭合字段；新增 writeStoredSettings 一次写两字段；
 *             存储路径可注入以便测试不触碰真实 ~/.dsh；损坏文件容错为「未配置」；绝不写入或打印凭据；未对真实宿主/SDK 运行时验证。
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD } from "./contract";
import { normaliseContextBudgets } from "./context-budget";

export interface StoredSettings {
  /** 缺省表示「尚未配置」，此时向宿主提供完整目录。 */
  enabledModelIds?: readonly string[];
  /** 逐模型本地 DSH 上下文预算；缺省或空对象表示全部使用默认档。 */
  contextBudgets?: Readonly<Record<string, number>>;
}

/** 闭合白名单：只认这两个字段且形态合法；其余字段一律不持久化。 */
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

/** 原子写启用清单与预算，返回写后读回的值作为「已落盘」的证据。 */
export function writeStoredSettings(settings: StoredSettings, path: string = settingsFilePath()): StoredSettings {
  return commit(settings, path);
}

/** 单字段便捷写法（保留给旧调用与单测）：只写启用清单，磁盘上的预算字段被清空。 */
export function writeEnabledModelIds(ids: readonly string[], path: string = settingsFilePath()): StoredSettings {
  return commit({ [ENABLED_MODEL_IDS_FIELD]: [...ids] }, path);
}
