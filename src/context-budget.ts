/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准
 * 参考了什么：逐模型「本地 DSH 上下文预算」持久化，以及 effectiveContextBudget(native, saved) 用 Math.min 把预算夹到原生上限的做法
 * 改动了什么：档位收敛为「≤200K 固定最大值 / >200K 默认 200K 且只能切到模型最大值」两档，不引入 500K；
 *             未知上限返回 null，由发现目录省略字段而不猜测；预算值只认正整数并提供闭合/严格两种校验；
 *             默认档不落盘（删条目即代表默认）；未对真实宿主/SDK 运行时验证。
 */

export const DEFAULT_CONTEXT_BUDGET = 200_000;

function usable(value: number | null): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** 只有已知且大于 200K 的最大上下文才提供预算选择。 */
export function hasBudgetChoice(nativeWindow: number | null): boolean {
  return usable(nativeWindow) && nativeWindow > DEFAULT_CONTEXT_BUDGET;
}

/** 两档：默认 200K 与模型最大值；≤200K 或未知时返回空数组（固定使用最大值）。 */
export function budgetOptions(nativeWindow: number | null): readonly number[] {
  if (!usable(nativeWindow) || nativeWindow <= DEFAULT_CONTEXT_BUDGET) return [];
  return [DEFAULT_CONTEXT_BUDGET, nativeWindow];
}

/** 当前选中档位；没有选择控件时返回 null。 */
export function selectedBudget(nativeWindow: number | null, savedBudget: number | undefined): number | null {
  if (!usable(nativeWindow) || nativeWindow <= DEFAULT_CONTEXT_BUDGET) return null;
  return savedBudget === nativeWindow ? nativeWindow : DEFAULT_CONTEXT_BUDGET;
}

/** 发现目录实际向 DSH 报告的 contextWindow：≤200K 固定最大值，>200K 按选择，未知则省略。 */
export function effectiveContextWindow(nativeWindow: number | null, savedBudget: number | undefined): number | null {
  if (!usable(nativeWindow)) return null;
  return selectedBudget(nativeWindow, savedBudget) ?? nativeWindow;
}

function positiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value > 0;
}

/** 宽松校验：读取可能损坏的磁盘文件时丢弃非法条目，只保留「非空 id → 正整数」。 */
export function normaliseContextBudgets(raw: unknown): Readonly<Record<string, number>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (id.length > 0 && positiveInt(value)) out[id] = value;
  }
  return out;
}

/** 严格校验：API 入参只要有一个非法条目就返回 null，交由路由以 400 拒绝。 */
export function strictContextBudgets(raw: unknown): Readonly<Record<string, number>> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.some(([id, value]) => id.length === 0 || !positiveInt(value))) return null;
  return Object.fromEntries(entries) as Record<string, number>;
}
