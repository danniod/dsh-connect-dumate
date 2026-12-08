/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目自行定义宿主路由与浏览器卡片之间的共享契约（provider id、独立的 Cordis 行 id、路由路径、配置字段名、模型字段结构、文案键），
 *             使两侧不各自硬编码，避免刷新/保存/身份键与预算字段在跨模块时漂移；为「改善体验」的本地 DSH 上下文预算提供统一载体；
 *             0.2.0 追加账号/积分/连接的公开快照类型；0.3.0起只保留云端账号池（网页 Cookie 换模型 token），删除本机与独立网关模式。
 */

/** 独立的 Cordis 行 id：不复用、不派生自任何其它插件或 Loader 条目 id。 */
export const CORDIS_ROW_ID = "dsh-connect-dumate";
export const PLUGIN_ID = CORDIS_ROW_ID;
export const PLUGIN_NAME = "DuMate";
export const DUMATE_PROVIDER = "dumate";
export const SETTINGS_NAMESPACE = CORDIS_ROW_ID;

export const POINTS_ROUTE = "/api/dsh-connect-dumate/points";
export const POINTS_PAGE_SIZE = 20;
export const CATALOG_ROUTE = "/api/dsh-connect-dumate/catalog";
export const STATUS_ROUTE = "/api/dsh-connect-dumate/status";
export const SAVE_ROUTE = "/api/dsh-connect-dumate/save";
export const CONNECT_ROUTE = "/api/dsh-connect-dumate/connect";
/** 内置浏览器登录：POST 启动、GET 轮询进度，登录完成把 Cookie 写入账号池。 */
export const LOGIN_ROUTE = "/api/dsh-connect-dumate/login";
/** 云端模型网关（借鉴 dumate2api 的 Web 传输口径）。 */
export const CLOUD_GATEWAY_BASE_URL = "https://dumate-svc.baidu.com/gateway/apis/v1";
export const CLOUD_MODEL = "model-text";

export const ENABLED_MODEL_IDS_FIELD = "enabledModelIds";
export const CONTEXT_BUDGETS_FIELD = "contextBudgets";
/** 账号池状态自动刷新间隔，单位秒；0 表示关闭。 */
export const ACCOUNT_REFRESH_FIELD = "accountRefreshSeconds";
export const DEFAULT_ACCOUNT_REFRESH = 60;
/** 下拉框允许的档位：0=关闭，其后为秒数。 */
export const ACCOUNT_REFRESH_OPTIONS = [0, 15, 30, 60, 300] as const;
export const ACCOUNTS_FIELD = "accounts";
export const SCHEDULE_MODE_FIELD = "scheduleMode";
export const ACTIVE_ACCOUNT_ID_FIELD = "activeAccountId";
export const LOCALE_NAMESPACE = "settings.dumate";

/** 账号池调度模式：manual 只用活跃账号；auto 由服务端按可用账号轮询选号。 */
export type ScheduleMode = "manual" | "auto";

/** 设置页四个功能面板。 */
export type SettingsPanel = "accounts" | "models" | "capabilities" | "diagnostics";

export type ModalityStatus = "verified" | "pending";

/** 上游模型目录逐模型字段的完整保留结构。 */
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

/** 云端账号（内部形态，含 Cookie）：只落盘到插件设置文件（mode 0600），任何路由响应都不回显。 */
export interface CloudAccount {
  consoleCookieVerified?: true;
  autoCheckIn?: boolean;
  id: string;
  cookie: string;
  enabled: boolean;
  uid?: string;
  nickname?: string;
  lastUsedAt?: number | null;
  lastError?: string | null;
  createdAt: number;
}

/** 云端账号的公开投影：不含 Cookie，身份在未能读取时使用占位符。 */
export type DrawResult = { kind: "points"; points: number } | { kind: "prize"; name: string } | { kind: "skipped" | "unconfirmed" | "loginRequired" | "statusUnavailable" };

/** 最近到期积分的汇总：同一到期日的剩余积分已累加。 */
export interface PointsExpiry {
  amount: number;
  expiresAt: string;
}

/** 积分余额/最近到期积分的落盘快照；expiring 为 null 表示没有可展示的到期积分。 */
export interface PointsSnapshot {
  balance: number;
  expiring: PointsExpiry | null;
  updatedAt: number;
}

export interface CloudAccountPublic {
  lastDraw?: DrawResult;
  /** 落盘的积分快照；账号列表优先展示它，实时查询成功后覆盖。 */
  points?: PointsSnapshot | null;
  autoCheckIn?: boolean;
  id: string;
  enabled: boolean;
  uid: string;
  nickname: string;
  lastUsedAt: number | null;
  lastError: string | null;
  active: boolean;
  configured: boolean;
}

export interface CloudLoginState {
  phase: "idle" | "running" | "success" | "failed";
  error?: string | null;
  account?: CloudAccountPublic | null;
}

export interface CloudConnectionSnapshot {
  mode: "cloud";
  baseUrl: string;
  configured: boolean;
  accountCount: number;
  activeAccountId: string | null;
}

/** CATALOG_ROUTE / STATUS_ROUTE 的响应形状。 */
export interface DumateCatalogResponse extends DumateCatalogSnapshot {
  ok?: boolean;
  error?: string | null;
  fromCache?: boolean;
  connection?: CloudConnectionSnapshot;
  source?: "desktop-config" | "fallback";
  accounts?: readonly CloudAccountPublic[];
  login?: CloudLoginState;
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
  connected: string;
  configured: string;
  unconfigured: string;
  syncSource: string;
  tabAccounts: string;
  tabModels: string;
  tabCapabilities: string;
  tabDiagnostics: string;
  panelAria: string;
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
  // --- 0.3.0云端账号池 ---
  accountPoolTitle: string;
  accountPoolHint: string;
  addAccount: string;
  loginBusy: string;
  officialLogin: string;
  loginDone: string;
  moreSettings: string;
  closeSettings: string;
  loginFailed: string;
  scheduleLabel: string;
  scheduleHint: string;
  scheduleManual: string;
  scheduleAuto: string;
  activeAccountLabel: string;
  removeAccount: string;
  accountEnabled: string;
  accountDisabled: string;
  accountStatusOk: string;
  accountStatusError: string;
  noAccounts: string;
  lastUsed: string;
  columnAccount: string;
  checkInNow: string;
  checkingIn: string;
  checkedIn: string;
  drawPoints: string;
  drawPrize: string;
  drawSkipped: string;
  drawLoginRequired: string;
  drawStatusUnavailable: string;
  drawUnconfirmed: string;
  checkInFailed: string;
  autoCheckIn: string;
  autoSaveFailed: string;
  viewPoints: string;
  refreshPoints: string;
  pointsBalance: string;
  pointsRecords: string;
  pointsRecordCharge: string;
  pointsRecordUsage: string;
  pointsGrantFree: string;
  pointsGrantClear: string;
  pointsGrantReward: string;
  pointsExpires: string;
  pointsExpiring: string;
  pointsScope: string;
  pointsLoading: string;
  pointsFailed: string;
  pointsUnknown: string;
  pointsEmpty: string;
  pointsSelectAccount: string;
  pointsFrom: string;
  pointsTo: string;
  pointsSearch: string;
  pointsPrev: string;
  pointsNext: string;
  pointsPage: string;
}
