/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目自行定义宿主路由与浏览器卡片之间的共享契约（provider id、独立的 Cordis 行 id、路由路径、配置字段名、模型字段结构、文案键），
 *             使两侧不各自硬编码，避免刷新/保存/身份键与预算字段在跨模块时漂移；为「改善体验」的本地 DSH 上下文预算提供统一载体；
 *             新增连接表单所需的 CONNECT_ROUTE 与 8 个文案键；0.2.0 追加本机账号/积分/连接的公开快照类型与 10 个文案键。
 */

/** 独立的 Cordis 行 id：不复用、不派生自任何其它插件或 Loader 条目 id。 */
export const CORDIS_ROW_ID = "dsh-connect-dumate";
export const PLUGIN_ID = CORDIS_ROW_ID;
export const PLUGIN_NAME = "DuMate";
export const DUMATE_PROVIDER = "dumate";
export const SETTINGS_NAMESPACE = CORDIS_ROW_ID;

export const CATALOG_ROUTE = "/api/dsh-connect-dumate/catalog";
export const STATUS_ROUTE = "/api/dsh-connect-dumate/status";
export const SAVE_ROUTE = "/api/dsh-connect-dumate/save";
export const CONNECT_ROUTE = "/api/dsh-connect-dumate/connect";
/** 每日签到/抽奖：手动触发（写 header 保护）与状态读取。 */
export const REWARDS_ROUTE = "/api/dsh-connect-dumate/rewards";

export const ENABLED_MODEL_IDS_FIELD = "enabledModelIds";
export const CONTEXT_BUDGETS_FIELD = "contextBudgets";
/** 账号主动检测（自动轮询）间隔，单位秒；0 表示关闭。 */
export const ACCOUNT_REFRESH_FIELD = "accountRefreshSeconds";
export const DEFAULT_ACCOUNT_REFRESH = 60;
/** 下拉框允许的档位：0=关闭，其后为秒数。 */
export const ACCOUNT_REFRESH_OPTIONS = [0, 15, 30, 60, 300] as const;

/** 自动签到开关：读写都走闭合白名单，默认关闭（opt-in）。 */
export const AUTO_SIGNIN_FIELD = "autoSignin";
/** 自动抽奖开关：默认关闭（opt-in）；仅抽积分/虚拟卡，实物奖不自动领取。 */
export const AUTO_DRAW_FIELD = "autoDraw";
export const LOCALE_NAMESPACE = "settings.dumate";

/** 设置页四个功能面板。 */
export type SettingsPanel = "accounts" | "models" | "capabilities" | "diagnostics";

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
  connectionTitle: string;
  connectionHint: string;
  baseUrlLabel: string;
  inappKeyLabel: string;
  connect: string;
  connected: string;
  configured: string;
  unconfigured: string;
  accountTitle: string;
  loggedIn: string;
  loggedOut: string;
  creditsLabel: string;
  creditsStale: string;
  throttled: string;
  autoSync: string;
  autoMode: string;
  manualMode: string;
  syncSource: string;
  // --- 0.2.4 tab 化设置页 ---
  tabAccounts: string;
  tabModels: string;
  tabCapabilities: string;
  tabDiagnostics: string;
  panelAria: string;
  accountDetect: string;
  accountDetecting: string;
  accountName: string;
  loginType: string;
  lastLogin: string;
  capabilityTitle: string;
  capabilityHint: string;
  refreshRateLabel: string;
  refreshRateHint: string;
  refreshRateOff: string;
  diagnosticTitle: string;
  diagnosticHint: string;
  diagConnection: string;
  diagSource: string;
  diagModels: string;
  diagEnabled: string;
  diagStatus: string;
  // --- 0.2.5 每日签到/抽奖 ---
  rewardsTitle: string;
  rewardsHint: string;
  autoSigninLabel: string;
  autoSigninHint: string;
  autoDrawLabel: string;
  autoDrawHint: string;
  signinStatus: string;
  drawStatusLabel: string;
  signinDone: string;
  signinPending: string;
  drawDone: string;
  drawPending: string;
  drawRemaining: string;
  physicalPrizeHint: string;
  runNow: string;
  running: string;
  runResult: string;
  rewardsNeedLogin: string;
}

/** 本机已登录 DuMate 账号的公开投影：身份恒为占位符，绝不携带 bceUserId / displayName / cookie。 */
export interface DumateAccountSnapshot {
  connected: boolean;
  loginType: string | null;
  lastLogin: number | null;
  lastSuccessfulLoginAt: number | null;
  isActive: boolean;
  uin: string;
  nickname: string;
}

/** 实时积分快照；失败时保留上次数值并置 stale:true，不编造数字。 */
export interface DumateCreditsSnapshot {
  availablePoints: number | null;
  totalPoints: number | null;
  usedPoints: number | null;
  hasRemainingPoints: boolean | null;
  throttled: boolean | null;
  isSubscribed: boolean | null;
  syncedAt: number | null;
  stale: boolean;
  error: string | null;
}

export type ConnectionMode = "auto" | "manual" | "unconfigured";
export type CatalogSource = "local-config" | "live-provider" | "manual-upstream" | "cache";

export interface ConnectionSnapshot {
  mode: ConnectionMode;
  baseUrl: string;
  hasKey: boolean;
  mainPort: number | null;
  opencodePort: number | null;
}

/** CATALOG_ROUTE / STATUS_ROUTE 的响应形状（旧字段全部保留，新字段供 0.2.0 账号/积分区块使用）。 */
export interface DumateCatalogResponse extends DumateCatalogSnapshot {
  ok?: boolean;
  error?: string | null;
  fromCache?: boolean;
  account?: DumateAccountSnapshot;
  credits?: DumateCreditsSnapshot;
  connection?: ConnectionSnapshot;
  source?: CatalogSource;
}

/** 签到/抽奖的公开状态（不含任何凭据、账号真实身份或 draw_record_id）。 */
export interface RewardsSnapshot {
  /** 本地日键 YYYY-MM-DD。 */
  day: string;
  /** 上游签到状态：今日是否已签（来自 loginBonusInfo.hasIssued）。 */
  signedToday: boolean | null;
  totalSigninTimes: number | null;
  /** 今日是否已由本插件执行过签到/抽奖（本地幂等进度）。 */
  signinDone: boolean;
  drawDone: boolean;
  /** 剩余抽奖次数（来自 draw/status.remaining_draws）。 */
  remainingDraws: number | null;
  /** 最近一次抽奖的奖品名（公开奖品名）。 */
  lastPrize: string | null;
  /** 中奖但需用户在 DuMate 客户端填手机号领取的实物奖提示。 */
  physicalPrizeNotice: string | null;
  autoSignin: boolean;
  autoDraw: boolean;
  /** 最近一次执行结果的可读类别（不含上游原文/凭据）。 */
  lastError: string | null;
}

/** REWARDS_ROUTE 的响应。 */
export interface RewardsResponse {
  ok: boolean;
  error?: string;
  rewards: RewardsSnapshot;
  /** 手动触发动作后的结果摘要（不回显任何凭据值）。 */
  action?: "signin" | "draw" | "both" | null;
}
