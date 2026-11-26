/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；dumate2api（MIT）；corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照
 * 参考了什么：上游 /v3/config 模型目录字段（credits 倍率、reasoning 档位、多模态标记、上下文/输出上限），以及「除 id/name/tokens 外全部丢弃」的行为
 * 改动了什么：完整保留逐模型字段而非丢弃；以 provider + model id 作为唯一连接键、显示名后缀不参与映射；
 *             发现目录的 contextWindow 改为「本地 DSH 上下文预算」结果（≤200K 固定最大值，>200K 默认 200K 或切到模型最大值）；
 *             刷新只产出草稿目录；未核实的多模态交给 native-modality 精确核验，不猜测；输出统一为只读聚合结构；
 *             0.2.0 新增本机运行时 opencode.json 的 provider.*.models 字典解析（过滤非聊天用途、按 id 去重）与 /provider 回退解析；
 *             /provider 的精简条目没有 modalities，回退时只看输出上限与用途过滤，不猜测多模态。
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

/** 运行时 opencode.json 的 provider.*.models 是字典；过滤非聊天用途、按 id 去重，产出宿主可接受的完整目录。 */
export const LOCAL_MODEL_EXCLUDE = /embed|rerank|ocr|mock|routing|validate|ppt|meeting|wiki|followup|artifact|image|mm|gui|aiassist|reason-summary|tm-|auto-model/i;
export const LOCAL_MODEL_LIMIT = 200;

/** /provider 的精简条目没有 modalities 字段；回退解析时只看输出上限与用途过滤，不猜测多模态。 */
function modelFromLocalEntry(key: string, raw: unknown, allowMissingModalities: boolean, quota = false): DumateModel | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === "string" && rec.id.length > 0 ? rec.id : key;
  if (typeof id !== "string" || id.length === 0) return null;
  if (!quota && (LOCAL_MODEL_EXCLUDE.test(key) || LOCAL_MODEL_EXCLUDE.test(id))) return null;
  const limit = rec.limit && typeof rec.limit === "object" && !Array.isArray(rec.limit)
    ? rec.limit as Record<string, unknown> : {};
  const output = limit.output;
  if (typeof output !== "number" || !Number.isFinite(output) || output <= 0) return null;
  const modalities = rec.modalities && typeof rec.modalities === "object" && !Array.isArray(rec.modalities)
    ? rec.modalities as Record<string, unknown> : {};
  const outputModalities = Array.isArray(modalities.output)
    ? modalities.output.filter((x): x is string => typeof x === "string") : [];
  if (outputModalities.length === 0 && !allowMissingModalities) return null;
  if (outputModalities.length > 0 && !outputModalities.includes("text")) return null;
  const inputModalities = Array.isArray(modalities.input)
    ? modalities.input.filter((x): x is string => typeof x === "string") : [];
  const input = typeof limit.input === "number" && Number.isFinite(limit.input) && limit.input > 0
    ? limit.input as number : null;
  return {
    id,
    name: typeof rec.name === "string" && rec.name.length > 0 ? rec.name as string : id,
    cli: false,
    creditMultiplier: null,
    contextWindow: input,
    maxOutputTokens: output,
    reasoningTiers: [],
    reasoning: false,
    multimodalFlag: outputModalities.length === 0 ? null : inputModalities.includes("image"),
    rawFieldKeys: Object.keys(rec),
  };
}

export function parsePersonalQuotaModels(payload: unknown): readonly DumateModel[] | undefined {
  const entries = (payload as { provider?: { QianfanPersonalQuota?: { models?: unknown } } } | null)?.provider?.QianfanPersonalQuota?.models;
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return undefined;
  const models = new Map<string, DumateModel>();
  for (const [key, raw] of Object.entries(entries)) {
    const model = modelFromLocalEntry(key, raw, false, true);
    if (model && !models.has(model.id)) models.set(model.id, { ...model, rawFieldKeys: [] });
  }
  return [...models.values()];
}

function collectLocalModels(payload: unknown, allowMissingModalities: boolean): readonly DumateModel[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const provider = (payload as Record<string, unknown>)["provider"];
  const groups: unknown[] = [];
  if (provider && typeof provider === "object" && !Array.isArray(provider)) {
    groups.push(...Object.values(provider as Record<string, unknown>));
  }
  const all = (payload as Record<string, unknown>)["all"];
  if (Array.isArray(all)) groups.push(...all);
  const seen = new Set<string>();
  const out: DumateModel[] = [];
  for (const group of groups) {
    if (!group || typeof group !== "object" || Array.isArray(group)) continue;
    const models = (group as Record<string, unknown>)["models"];
    if (!models || typeof models !== "object" || Array.isArray(models)) continue;
    for (const [key, raw] of Object.entries(models as Record<string, unknown>)) {
      const model = modelFromLocalEntry(key, raw, allowMissingModalities);
      if (model === null || seen.has(model.id) || out.length >= LOCAL_MODEL_LIMIT) continue;
      seen.add(model.id);
      out.push(model);
    }
  }
  return out;
}

/** 权威目录源：运行时 XDG opencode.json 的 provider.*.models 字典（43 项 → 16 个唯一聊天模型 id）。 */
export function parseLocalProviderConfig(payload: unknown): readonly DumateModel[] {
  return collectLocalModels(payload, false);
}

/** 回退目录源：opencode SPA 的 GET /provider（2 provider × 2 model），只在运行时配置不可用时用。 */
export function parseLiveProvider(payload: unknown): readonly DumateModel[] {
  return collectLocalModels(payload, true);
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
