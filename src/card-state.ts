/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准
 * 参考了什么：模型卡片「刷新是草稿操作、需显式保存」的纯状态机，以及把 404/503 解释为「宿主尚无此路由」并以指数退避重试的节奏
 * 改动了什么：状态机同时承载逐模型上下文预算草稿（默认档不存条目、saved 永不被刷新改写）；
 *             桌面端 webServer 尚未挂载时的状态分类与退避计算抽成与 React 无关的纯函数便于单测；
 *             成功即把延迟重置为 BASE；退避节奏由单测与同场景隔离渲染验证。
 */
import { DEFAULT_CONTEXT_BUDGET } from "./context-budget";
import {
  DEFAULT_AUTO_LEVELS, coerceAutoChoice, levelsOf, type AutoLevels, type AutoModelLevel, type AutoModelTrack,
} from "./contract";

export const STATUS_RETRY_BASE_MS = 3000;
export const STATUS_RETRY_MAX_MS = 30000;

export type RouteReadiness = "ok" | "unmounted" | "error";
export interface RouteReply { status: number; ok: boolean }

/** 404 / 503 = webServer 尚未挂载（继续重试）；其它非 ok 或异常 = 终态错误。 */
export function classifyRouteReadiness(catalog: RouteReply, status: RouteReply): RouteReadiness {
  if (catalog.status === 404 || catalog.status === 503 || status.status === 404 || status.status === 503) {
    return "unmounted";
  }
  return catalog.ok && status.ok ? "ok" : "error";
}

/** 下一次等待延迟翻倍并封顶；成功时由调用方把状态置回 STATUS_RETRY_BASE_MS。 */
export function nextRetryDelay(delay: number): number {
  return Math.min(delay * 2, STATUS_RETRY_MAX_MS);
}

export type Budgets = Readonly<Record<string, number>>;

export interface CardState {
  saved: readonly string[];
  draft: readonly string[];
  budgets: Budgets;
  savedBudgets: Budgets;
  /** 「自动」两个通道各自的档位草稿与已保存值；缺省都是 L0。 */
  autoLevels: AutoLevels;
  savedAutoLevels: AutoLevels;
  dirty: boolean;
}

function sameAuto(a: AutoLevels, b: AutoLevels): boolean {
  return a.text === b.text && a.mm === b.mm;
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

export function sameBudgets(a: Budgets, b: Budgets): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}

function unique(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

/** 默认档（200K）不占条目：存了也视同缺省，避免「选中默认」误判为脏。 */
function prune(budgets: Budgets): Budgets {
  const out: Record<string, number> = {};
  for (const [id, value] of Object.entries(budgets)) {
    if (value !== DEFAULT_CONTEXT_BUDGET) out[id] = value;
  }
  return out;
}

function dirtyOf(state: CardState): boolean {
  return !same(state.draft, state.saved)
    || !sameBudgets(prune(state.budgets), prune(state.savedBudgets))
    || !sameAuto(state.autoLevels, state.savedAutoLevels);
}

export function initialCardState(
  saved: readonly string[] = [],
  budgets: Budgets = {},
  autoLevels: AutoLevels = DEFAULT_AUTO_LEVELS,
): CardState {
  const ids = unique(saved);
  const clean = prune(budgets);
  const levels = levelsOf(autoLevels);
  return {
    saved: ids, draft: ids.slice(), budgets: clean, savedBudgets: clean,
    autoLevels: levels, savedAutoLevels: levels, dirty: false,
  };
}

/** 目录刷新：以最新目录裁剪草稿；saved 与预算草稿保持不变，新出现的模型默认不勾选。 */
export function refreshCard(state: CardState, discoveredIds: readonly string[]): CardState {
  const available = new Set(discoveredIds);
  const base = state.dirty ? state.draft : state.saved;
  const draft = unique(base.filter((id) => available.has(id)));
  return { ...state, draft, dirty: dirtyOf({ ...state, draft }) };
}

/** 勾选/取消只影响草稿。 */
export function toggleCard(state: CardState, id: string): CardState {
  const draft = state.draft.includes(id)
    ? state.draft.filter((x) => x !== id)
    : unique(state.draft.concat([id]));
  return { ...state, draft, dirty: dirtyOf({ ...state, draft }) };
}

/** 设置某模型的本地预算；选回默认档即删条目。 */
export function setBudget(state: CardState, id: string, value: number): CardState {
  const budgets: Record<string, number> = { ...state.budgets };
  if (value === DEFAULT_CONTEXT_BUDGET) delete budgets[id];
  else budgets[id] = value;
  return { ...state, budgets, dirty: dirtyOf({ ...state, budgets }) };
}

/**
 * 设置某个通道的档位，只动这条通道：档位收敛到该通道真实存在的档位
 * （mm 只有 L0），另一通道的值原样保留。
 */
export function setAutoLevel(state: CardState, track: AutoModelTrack, level: AutoModelLevel): CardState {
  const picked = coerceAutoChoice(track, level).level;
  const next: AutoLevels = { ...state.autoLevels, [track]: picked };
  return { ...state, autoLevels: next, dirty: dirtyOf({ ...state, autoLevels: next }) };
}

/** 显式保存：把启用清单、预算与自动档位草稿一并提交为 saved。 */
export function saveCard(state: CardState): CardState {
  const budget = prune(state.budgets);
  return {
    saved: state.draft.slice(), draft: state.draft.slice(),
    budgets: budget, savedBudgets: budget,
    autoLevels: state.autoLevels, savedAutoLevels: state.autoLevels, dirty: false,
  };
}

/** 放弃草稿：回到 saved。 */
export function discardCard(state: CardState): CardState {
  const saved = prune(state.savedBudgets);
  return {
    saved: state.saved.slice(), draft: state.saved.slice(),
    budgets: saved, savedBudgets: saved,
    autoLevels: state.savedAutoLevels, savedAutoLevels: state.savedAutoLevels, dirty: false,
  };
}
