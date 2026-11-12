/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；dumate2api（MIT）；corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照
 * 参考了什么：上游 /v3/config 模型目录字段（credits 倍率、reasoning 档位、多模态标记、上下文/输出上限），以及「除 id/name/tokens 外全部丢弃」的行为
 * 改动了什么：完整保留逐模型字段而非丢弃；以 provider + model id 作为唯一连接键、显示名后缀不参与映射；
 *             发现目录的 contextWindow 改为「本地 DSH 上下文预算」结果（≤200K 固定最大值，>200K 默认 200K 或切到模型最大值）；
 *             刷新只产出草稿目录；未核实的多模态交给 native-modality 精确核验，不猜测；输出统一为只读聚合结构。
 */
import { DUMATE_PROVIDER, type DumateModel } from "./contract";
import { effectiveContextWindow } from "./context-budget";

const HOLDER_KEYS = ["models", "modelList", "list", "items", "data"];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** 在 data / result / payload / 顶层 holders 中定位模型数组（沿用只读探针的 holders 约定）。 */
export function findModelList(payload: unknown): unknown[] {
  const holders: unknown[] = [payload];
  const top = asRecord(payload);
  holders.push(top.data, top.result, top.payload);
  for (const holder of holders) {
    const rec = asRecord(holder);
    for (const key of HOLDER_KEYS) {
      const value = rec[key];
      if (Array.isArray(value)) return value;
    }
  }
  return [];
}

function pickString(rec: Record<string, unknown>, keys: readonly string[]): string | null {
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

function pickNumber(rec: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function pickBool(rec: Record<string, unknown>, keys: readonly string[]): boolean | null {
  for (const key of keys) {
    const value = rec[key];
    if (typeof value === "boolean") return value;
  }
  return null;
}

function pickTiers(rec: Record<string, unknown>): readonly string[] {
  for (const key of ["reasoningTiers", "reasoningLevels", "thinkingLevels", "efforts", "reasoning"]) {
    const value = rec[key];
    if (Array.isArray(value)) return value.filter((x) => typeof x === "string");
  }
  return [];
}

/** 把上游配置原样解析为完整字段目录，绝不丢弃倍率/档位/标记/上限。 */
export function parseUpstreamConfig(payload: unknown): readonly DumateModel[] {
  const out: DumateModel[] = [];
  for (const raw of findModelList(payload)) {
    const rec = asRecord(raw);
    const id = pickString(rec, ["id", "model", "modelId", "code"]);
    if (!id) continue;
    const name = pickString(rec, ["name", "displayName", "label", "title"]) ?? id;
    const tiers = pickTiers(rec);
    const cliFlag = pickBool(rec, ["cli", "isCli"]);
    const cli = id.toLowerCase().includes("cli") || cliFlag === true || rec.type === "cli";
    const reasoningFlag = pickBool(rec, ["reasoning", "supportsReasoning", "think"]);
    const multimodalFlag = pickBool(rec, ["multimodal", "vision", "supportsImages", "isMultimodal", "image"]);
    out.push({
      id,
      name,
      cli,
      creditMultiplier: pickNumber(rec, ["creditMultiplier", "credits", "credit", "multiplier", "creditRate", "credit_rate", "rate"]),
      contextWindow: pickNumber(rec, ["contextWindow", "context", "maxContext", "contextLength", "contextTokens"]),
      maxOutputTokens: pickNumber(rec, ["maxOutputTokens", "maxOutput", "outputLimit", "maxCompletionTokens"]),
      reasoningTiers: tiers,
      reasoning: tiers.length > 0 || reasoningFlag === true,
      multimodalFlag,
      rawFieldKeys: Object.keys(rec)
    });
  }
  return out;
}

/** 显示名带积分倍率后缀，仅用于展示，从不参与 provider+id 映射。 */
export function displayNameOf(model: DumateModel): string {
  return model.creditMultiplier === null
    ? model.name
    : model.name + " · x" + String(model.creditMultiplier);
}

/** 连接键恒为 provider + model id。 */
export function identityKeyOf(provider: string, id: string): string {
  return provider + ":" + id;
}

export interface DiscoveredModel {
  id: string;
  name: string;
  contextWindow?: number;
  maxTokens?: number;
  inputModalities: readonly ("text" | "image")[];
}

/** 供 ctx.llm.registerModelDiscovery 使用；未知上限一律不猜，直接省略。 */
export function toDiscoveredModels(
  models: readonly DumateModel[],
  enabledIds?: readonly string[],
  contextBudgets?: Readonly<Record<string, number>>
): readonly DiscoveredModel[] {
  const enabled = enabledIds === undefined ? undefined : new Set(enabledIds);
  return models
    .filter((m) => enabled === undefined || enabled.has(m.id))
    .map((m) => {
      const window = effectiveContextWindow(m.contextWindow, contextBudgets?.[m.id]);
      return {
        id: m.id,
        name: displayNameOf(m),
        ...(window !== null ? { contextWindow: window } : {}),
        ...(m.maxOutputTokens !== null ? { maxTokens: m.maxOutputTokens } : {}),
        inputModalities: ["text"]
      };
    });
}

export function summariseCatalog(models: readonly DumateModel[]): { totalModels: number; cliModels: number } {
  return { totalModels: models.length, cliModels: models.filter((m) => m.cli).length };
}

export const DEFAULT_PROVIDER = DUMATE_PROVIDER;
