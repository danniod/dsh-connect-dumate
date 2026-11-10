/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：把「刷新是草稿操作、需显式保存」固化为纯状态机：刷新只重建草稿、勾选只改草稿、
 *             保存才提交；避免把目录刷新误当成启用清单变更；id 去重且顺序稳定，saved 永不被刷新改写。
 */

export interface CardState {
  saved: readonly string[];
  draft: readonly string[];
  dirty: boolean;
}

function same(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function unique(values: readonly string[]): string[] {
  return Array.from(new Set(values));
}

export function initialCardState(saved: readonly string[] = []): CardState {
  const ids = unique(saved);
  return { saved: ids, draft: ids.slice(), dirty: false };
}

/** 目录刷新：以最新目录裁剪草稿，saved 保持不变，新出现的模型默认不勾选。 */
export function refreshCard(state: CardState, discoveredIds: readonly string[]): CardState {
  const available = new Set(discoveredIds);
  const base = state.dirty ? state.draft : state.saved;
  const draft = unique(base.filter((id) => available.has(id)));
  return { saved: state.saved.slice(), draft, dirty: !same(draft, state.saved) };
}

/** 勾选/取消只影响草稿。 */
export function toggleCard(state: CardState, id: string): CardState {
  const draft = state.draft.includes(id)
    ? state.draft.filter((x) => x !== id)
    : unique(state.draft.concat([id]));
  return { saved: state.saved.slice(), draft, dirty: !same(draft, state.saved) };
}

/** 显式保存：把草稿提交为 saved。 */
export function saveCard(state: CardState): CardState {
  return { saved: state.draft.slice(), draft: state.draft.slice(), dirty: false };
}

/** 放弃草稿：回到 saved。 */
export function discardCard(state: CardState): CardState {
  return { saved: state.saved.slice(), draft: state.saved.slice(), dirty: false };
}
