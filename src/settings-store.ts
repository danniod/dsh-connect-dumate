/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；本机已安装的 dsh-connect-doubao（MIT）作为「插件自有设置文件」写法的旁证
 * 参考了什么：设置写入以插件自有的 JSON 文件为权威、写临时文件后 rename 原子替换、写后读回确认，以及闭合的字段白名单
 * 改动了什么：只持久化 enabledModelIds 一个字段；存储路径可注入以便测试不触碰真实 ~/.dsh；损坏文件容错为「未配置」；
 *             绝不写入或打印凭据；未对真实宿主/SDK 运行时验证。
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { ENABLED_MODEL_IDS_FIELD } from "./contract";

export interface StoredSettings {
  /** 缺省表示「尚未配置」，此时向宿主提供完整目录。 */
  enabledModelIds?: readonly string[];
}

/** 闭合白名单：只认 enabledModelIds，且必须是字符串数组；其余字段一律不持久化。 */
export function normaliseSettings(raw: unknown): StoredSettings {
  if (!raw || typeof raw !== "object") return {};
  const value = (raw as Record<string, unknown>)[ENABLED_MODEL_IDS_FIELD];
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) return {};
  return { enabledModelIds: value as string[] };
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

/** 原子写，返回写后读回的值作为「已落盘」的证据。 */
export function writeEnabledModelIds(
  ids: readonly string[],
  path: string = settingsFilePath()
): StoredSettings {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const temporary = path + ".tmp-" + String(process.pid) + "-" + Math.random().toString(36).slice(2);
  writeFileSync(temporary, JSON.stringify({ [ENABLED_MODEL_IDS_FIELD]: [...ids] }, null, 2) + "\n", "utf8");
  renameSync(temporary, path);
  return readStoredSettings(path);
}
