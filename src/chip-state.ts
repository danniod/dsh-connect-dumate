/**
 * 参考了谁：无第三方参考实现（分层口径沿用本项目 src/card-state.ts 的「纯逻辑与渲染分离」）
 * 参考了什么：src/model-card.tsx 的 applyAccounts 账号公开投影口径，以及 STATUS_ROUTE / CONNECT_ROUTE 的读写约定；
 *             宿主 @deepseek-ai/dsh-client-ui-model-selection 的 ModelDirectoryState.current 快照形状
 * 改动了什么：新增输入框积分徽标的纯逻辑层：判断当前会话是否选中 DuMate 模型、把 STATUS / CONNECT 回执解析成账号池快照、
 *             以及徽标余额与小窗行列表的展示口径；本文件不含 React、DOM 与网络请求。
 */
import { DUMATE_PROVIDER, roundPoints, type CardCopy, type CloudAccountPublic, type PointsExpiry } from "./contract";

/** 宿主 modelDirectories 每个会话的选择快照中本插件关心的子集。 */
export interface ChipSelection {
  provider: string;
  model: string;
}

export interface ChipSelectionState {
  current: ChipSelection | null;
}

/** 宿主 SnapshotStore 的结构子集：只认运行时真的同时带 getSnapshot 与 subscribe 的对象。 */
export interface ChipStore<T> {
  getSnapshot(): T;
  subscribe(listener: () => void): () => void;
}

/** conversation.input.right 注册项注入给徽标组件的面。 */
export interface ChipInjected {
  /** 齿轮进入的插件设置页复用卡片契约的 settingsScope（宿主未下发时可缺省）。 */
  settingsScope?: { getSnapshot(): { value?: unknown }; subscribe(listener: () => void): () => void };
  t: (key: keyof CardCopy) => string;
  /** 当前会话的模型选择快照；宿主未提供 modelDirectories 或该会话无绑定时为 null，组件据此隐藏。 */
  model: ChipStore<ChipSelectionState> | null;
}

/** 形状判定放在这里，宿主换实现后徽标只会隐藏，不会把错形状当快照用。 */
export function isChipStore<T>(value: unknown): value is ChipStore<T> {
  if (value === null || typeof value !== "object") return false;
  const store = value as { getSnapshot?: unknown; subscribe?: unknown };
  return typeof store.getSnapshot === "function" && typeof store.subscribe === "function";
}

/** 只有当前选择就是本插件 provider 时才展示徽标：dm-auto-model 等同类条目同属 dumate provider。 */
export function dumateSelected(state: ChipSelectionState | null | undefined): boolean {
  const current = state === null || state === undefined ? null : state.current;
  return current !== null && current.provider === DUMATE_PROVIDER;
}

/** 账号池快照：整轮 STATUS 与 CONNECT 的刷新回执共用同一份投影口径。 */
export interface ChipPool {
  accounts: CloudAccountPublic[];
  activeAccountId: string;
  configured: boolean;
}

export const EMPTY_POOL: ChipPool = { accounts: [], activeAccountId: "", configured: false };

function fieldOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}

/** 解析一份携带账号投影的响应；缺项按空池处理，不抛错，徽标只会退化成空态。 */
export function readPool(payload: unknown): ChipPool {
  const raw = fieldOf(payload, "accounts");
  const accounts = Array.isArray(raw)
    ? raw.filter((entry): entry is CloudAccountPublic =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry)
      && typeof (entry as Record<string, unknown>)["id"] === "string")
    : [];
  const activeAccountId = fieldOf(payload, "activeAccountId");
  return {
    accounts,
    activeAccountId: typeof activeAccountId === "string" ? activeAccountId : "",
    configured: fieldOf(payload, "configured") === true,
  };
}

/** 徽标展示「正在使用」的账号：状态里的 active 标记优先，其次落到 activeAccountId，都没有时为 null。 */
export function activeAccountOf(pool: ChipPool): CloudAccountPublic | null {
  const flagged = pool.accounts.find((account) => account.active === true);
  if (flagged !== undefined) return flagged;
  if (pool.activeAccountId === "") return null;
  return pool.accounts.find((account) => account.id === pool.activeAccountId) ?? null;
}

/** 余额文案：未取到积分快照时用破折号，不显示 0 以免被读成「余额为零」。 */
export function balanceText(account: CloudAccountPublic | null | undefined): string {
  const points = account?.points ?? null;
  return points === null ? "—" : String(roundPoints(points.balance));
}

/** 小窗一行：账号池列表的展示口径。 */
export interface ChipRow {
  id: string;
  name: string;
  balance: string;
  expiring: PointsExpiry | null;
  active: boolean;
  enabled: boolean;
  failed: boolean;
}

/** 账号排序：正在使用的账号排最前，其余保持宿主给出的顺序。 */
export function poolRows(pool: ChipPool): ChipRow[] {
  const active = activeAccountOf(pool);
  const rows = pool.accounts.map((account): ChipRow => ({
    id: account.id,
    name: account.nickname || account.uid || account.id,
    balance: balanceText(account),
    expiring: account.points?.expiring ?? null,
    active: account.id === active?.id,
    enabled: account.enabled !== false,
    failed: account.lastError !== null && account.lastError !== undefined && account.lastError !== "",
  }));
  return rows.sort((left, right) => Number(right.active) - Number(left.active));
}

/** 徽标文案：品牌名固定，后接分隔符与正在使用账号的余额。 */
export const CHIP_BRAND = "DuMate";

/** 品牌与余额之间的分隔符（替代原先品牌名里的「+」，避免被读成 Plus 型号）。 */
export const CHIP_SEPARATOR = "·";
