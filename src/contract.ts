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
/** 独立抽奖：POST 触发，与签到路由完全分离。 */
export const DRAW_ROUTE = "/api/dsh-connect-dumate/draw";
/** 内置浏览器登录：POST 启动、GET 轮询进度，登录完成把 Cookie 写入账号池。 */
export const LOGIN_ROUTE = "/api/dsh-connect-dumate/login";
/** 云端模型网关（借鉴 dumate2api 的 Web 传输口径）。 */
export const CLOUD_GATEWAY_BASE_URL = "https://dumate-svc.baidu.com/gateway/apis/v1";
export const CLOUD_MODEL = "model-text";

export const ENABLED_MODEL_IDS_FIELD = "enabledModelIds";
export const CONTEXT_BUDGETS_FIELD = "contextBudgets";

/**
 * 自动模型：上游目录里是 dm-auto-model/{text,mm}.{L0,L1,L2} 六个真实 id。
 * 六个真实 id 折叠成两个宿主可见条目——「自动 · 文本」和「自动 · 多模态」：
 * 通道（能否收图）本来就是模型能力的差异，应当选在模型层；
 * 「推理等级」行只承载该通道真实存在的推理档位，text 三档（Standard/Turbo/Ultra），
 * mm 三档在云端目录里逐字段完全相同，因此只公布一项（无差异不给假选项）。
 */
export const AUTO_MODEL_ID = "dm-auto-model";
export const AUTO_MODEL_FIELD = "autoLevels";
/** 0.3.x 落盘/前端用过的一次性 {track, level} 字段，只读兼容。 */
export const LEGACY_AUTO_MODEL_FIELD = "autoModel";
export const AUTO_MODEL_TRACKS = ["text", "mm"] as const;
export const AUTO_MODEL_LEVELS = ["L0", "L1", "L2"] as const;
/** 会员专享档位（用户口径：L1/L2 是会员档，L0 免费）。 */
export const AUTO_MODEL_VIP_LEVELS = ["L1", "L2"] as const;
export type AutoModelTrack = (typeof AUTO_MODEL_TRACKS)[number];
export type AutoModelLevel = (typeof AUTO_MODEL_LEVELS)[number];
export interface AutoModelChoice {
  track: AutoModelTrack;
  level: AutoModelLevel;
}
/** 持久化形态：每个通道各自一个档位（两个自动模型各记各的）。 */
export type AutoLevels = Readonly<Record<AutoModelTrack, AutoModelLevel>>;
export const DEFAULT_AUTO_LEVELS: AutoLevels = { text: "L0", mm: "L0" };
/** 两个合成条目 id：dm-auto-model/text 与 dm-auto-model/mm。 */
export function autoGroupIdOf(track: AutoModelTrack): string {
  return AUTO_MODEL_ID + "/" + track;
}
export const AUTO_MODEL_GROUP_IDS: readonly string[] = AUTO_MODEL_TRACKS.map(autoGroupIdOf);
/** 通道对外展示名：text=文本 / mm=多模态（用户 m01243 措辞）。 */
export const AUTO_MODEL_TRACK_LABELS: Readonly<Record<AutoModelTrack, string>> = {
  text: "文本",
  mm: "多模态",
};
/** 档位对外展示名：L0=Standard / L1=Turbo / L2=Ultra。 */
export const AUTO_MODEL_LEVEL_LABELS: Readonly<Record<AutoModelLevel, string>> = {
  L0: "Standard",
  L1: "Turbo",
  L2: "Ultra",
};
/** 合成条目的显示名；选择器只认这一个字符串。 */
export function autoGroupName(track: AutoModelTrack): string {
  return "自动 · " + AUTO_MODEL_TRACK_LABELS[track];
}
/** 合成真实 id：dm-auto-model/text.L0 之类。 */
export function autoModelId(track: AutoModelTrack, level: AutoModelLevel): string {
  return AUTO_MODEL_ID + "/" + track + "." + level;
}
/** 解析 dm-auto-model/{track}.{level}；其它 id 或非法组合返回 null。 */
export function autoChoiceOfId(id: string): AutoModelChoice | null {
  const prefix = AUTO_MODEL_ID + "/";
  if (!id.startsWith(prefix)) return null;
  const [track, level] = id.slice(prefix.length).split(".");
  if (!(AUTO_MODEL_TRACKS as readonly string[]).includes(track ?? "")) return null;
  if (!(AUTO_MODEL_LEVELS as readonly string[]).includes(level ?? "")) return null;
  return { track: track as AutoModelTrack, level: level as AutoModelLevel };
}
/** 是否为两个合成自动条目 id 之一。 */
export function isAutoGroupId(id: string): boolean {
  return (AUTO_MODEL_GROUP_IDS as readonly string[]).includes(id);
}
/** 从合成条目 id 取通道；非合成返回 null。 */
export function autoTrackOfGroupId(id: string): AutoModelTrack | null {
  const track = id.slice(AUTO_MODEL_ID.length + 1);
  return (AUTO_MODEL_TRACKS as readonly string[]).includes(track) && isAutoGroupId(id)
    ? track as AutoModelTrack : null;
}
/** 某个通道真实存在的推理档位；mm 三档无差异，只公布 L0。 */
export function autoLevelsOf(track: AutoModelTrack): readonly AutoModelLevel[] {
  return track === "mm" ? ["L0"] : AUTO_MODEL_LEVELS;
}
/** 该通道的推理等级行显示名；mm 单档给中性名，不假装是档位。 */
export function autoLevelName(track: AutoModelTrack, level: AutoModelLevel): string {
  if (track === "mm") return "默认";
  const vip = (AUTO_MODEL_VIP_LEVELS as readonly AutoModelLevel[]).includes(level) ? "（会员）" : "";
  return AUTO_MODEL_LEVEL_LABELS[level] + vip;
}
/** 把任意档位收敛到该通道真实存在的档位。 */
export function coerceAutoChoice(track: AutoModelTrack, level: AutoModelLevel): AutoModelChoice {
  const levels = autoLevelsOf(track);
  return { track, level: levels.includes(level) ? level : levels[0]! };
}
/** 取某通道的有效档位：收敛非法值与缺省。 */
export function levelOf(levels: AutoLevels | undefined, track: AutoModelTrack): AutoModelLevel {
  return coerceAutoChoice(track, levels?.[track] ?? DEFAULT_AUTO_LEVELS[track]).level;
}
/** 取完整有效档位表：两个通道都收敛，缺省补齐。 */
export function levelsOf(levels: AutoLevels | undefined): AutoLevels {
  return {
    text: levelOf(levels, "text"),
    mm: levelOf(levels, "mm"),
  };
}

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
  /** dm-auto-model/{track}.{level} 子项的档位；其它模型为 null。 */
  auto: AutoModelChoice | null;
  /** 合成条目的通道（dm-auto-model/text 或 /mm）；非合成为 null。 */
  autoGroup: AutoModelTrack | null;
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
  autoDraw?: boolean;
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

/** 积分展示口径：官方接口会返回小数，余额与即将过期余额一律四舍五入到整数。 */
export function roundPoints(value: number): number {
  return Math.round(value);
}

export interface CloudAccountPublic {
  lastDraw?: DrawResult;
  /** 落盘的积分快照；账号列表优先展示它，实时查询成功后覆盖。 */
  points?: PointsSnapshot | null;
  autoCheckIn?: boolean;
  autoDraw?: boolean;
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

/** 目录来源：云端网关实时目录，或取不到时的 model-text 回退项（插件不再读本机桌面配置）。 */
export type CatalogSource = "cloud" | "fallback";

/** 云端目录拉取结果：失败时说明原因，会话失效要与网络失败区分开。 */
export type CloudCatalogResult =
  | { ok: true }
  | { ok: false; reason: "no-account" | "session-expired" | "unavailable" };

/** CATALOG_ROUTE / STATUS_ROUTE 的响应形状。 */
export interface DumateCatalogResponse extends DumateCatalogSnapshot {
  ok?: boolean;
  error?: string | null;
  fromCache?: boolean;
  /** POST CATALOG_ROUTE 是否真的从云端取到了新目录。 */
  refreshed?: boolean;
  /** 刷新失败的原因；null 表示成功或未请求刷新。 */
  refreshFailure?: "no-account" | "session-expired" | "unavailable" | null;
  connection?: CloudConnectionSnapshot;
  source?: CatalogSource;
  accounts?: readonly CloudAccountPublic[];
  login?: CloudLoginState;
}

export interface CardCopy {
  navLabel: string;
  title: string;
  subtitle: string;
  refresh: string;
  refreshCatalogFailed: string;
  refreshCatalogNoAccount: string;
  refreshCatalogSessionExpired: string;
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
  autoModelTitle: string;
  autoFixedLevel: string;
  autoTrackText: string;
  autoTrackMm: string;
  autoVip: string;
  autoHint: string;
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
  diagSourceCloud: string;
  diagSourceFallback: string;
  diagSourceUpdated: string;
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
  sessionExpired: string;
  relogin: string;
  reloginRunning: string;
  noAccounts: string;
  lastUsed: string;
  columnAccount: string;
  checkInNow: string;
  checkingIn: string;
  checkedIn: string;
  checkInDone: string;
  drawNow: string;
  drawing: string;
  drawFailed: string;
  drawPoints: string;
  drawPrize: string;
  drawSkipped: string;
  drawLoginRequired: string;
  drawStatusUnavailable: string;
  drawUnconfirmed: string;
  checkInFailed: string;
  autoCheckIn: string;
  autoDraw: string;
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
