/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目自行定义宿主路由与浏览器卡片之间的共享契约（provider id、独立的 Cordis 行 id、路由路径、配置字段名、模型字段结构、文案键），
 *             使两侧不各自硬编码，避免刷新/保存/身份键与预算字段在跨模块时漂移；为「改善体验」的本地 DSH 上下文预算提供统一载体。
 */

/** 独立的 Cordis 行 id：不复用、不派生自任何其它插件或 Loader 条目 id。 */
export const CORDIS_ROW_ID = "dsh-connect-dumate";
export const PLUGIN_ID = CORDIS_ROW_ID;
export const PLUGIN_NAME = "DSH Connect DuMate";
export const DUMATE_PROVIDER = "dumate";
export const SETTINGS_NAMESPACE = CORDIS_ROW_ID;

export const CATALOG_ROUTE = "/api/dsh-connect-dumate/catalog";
export const STATUS_ROUTE = "/api/dsh-connect-dumate/status";
export const SAVE_ROUTE = "/api/dsh-connect-dumate/save";

export const ENABLED_MODEL_IDS_FIELD = "enabledModelIds";
export const CONTEXT_BUDGETS_FIELD = "contextBudgets";
export const LOCALE_NAMESPACE = "settings.dumate";

export type ModalityStatus = "verified" | "pending";

/** 上游 /v3/config 逐模型字段的完整保留结构（参照实现只留 id/name/tokens，此处全留）。 */
export interface DumateModel {
  id: string;
  name: string;
  cli: boolean;
  creditMultiplier: number | null;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  reasoningTiers: readonly string[];
  reasoning: boolean;
  multimodalFlag: boolean | null;
  rawFieldKeys: readonly string[];
}

export interface DumateCatalogSnapshot {
  provider: string;
  totalModels: number;
  cliModels: number;
  models: readonly DumateModel[];
  discoveredAt: number | null;
}

export interface CardCopy {
  navLabel: string;
  title: string;
  subtitle: string;
  refresh: string;
  save: string;
  discard: string;
  saved: string;
  dirty: string;
  clean: string;
  empty: string;
  columnEnable: string;
  columnModel: string;
  columnMaxContext: string;
  columnContextBudget: string;
  contextUnknown: string;
  fixed: string;
  cli: string;
  error: string;
  retrying: string;
}
