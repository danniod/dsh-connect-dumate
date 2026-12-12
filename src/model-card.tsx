/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dingminhua/dsh-connect-trae（MIT, Copyright (c) 2026 LaoDing）——表现形式参照
 * 参考了什么：设置页按「账号/模型/能力/诊断」分区的 tab 结构、settingsScope 的 getSnapshot / subscribe 用法，
 *             逐模型 contextBudget 的下拉选择、以及把 404/503 解释为「宿主尚无此路由」并指数退避重试的节奏
 * 改动了什么：0.3.0起删除本机/独立网关/签到抽奖面板，账号 tab 改为云端账号池：列出已登录用户（公开投影）、
 *             「添加账号」走内置浏览器登录流程、手动选号/自动轮询调度配置；
 *             模型 tab 保留启用与上下文预算；能力 tab 保留刷新频率；诊断 tab 只读展示云端连接与公开状态。
 */
import React from "react";
import {
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, DRAW_ROUTE, POINTS_ROUTE, LOGIN_ROUTE, DUMATE_PROVIDER, POINTS_PAGE_SIZE,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNT_REFRESH_OPTIONS, DEFAULT_ACCOUNT_REFRESH, ACCOUNTS_FIELD,
  SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD,
  AUTO_MODEL_FIELD, AUTO_MODEL_LEVEL_LABELS, AUTO_MODEL_TRACKS, AUTO_MODEL_VIP_LEVELS,
  DEFAULT_AUTO_LEVELS, autoGroupIdOf, autoLevelsOf, autoTrackOfGroupId, levelsOf, roundPoints,
  type AutoLevels, type AutoModelLevel, type AutoModelTrack,
  type DrawResult, type CardCopy, type DumateCatalogResponse, type DumateCatalogSnapshot, type SettingsPanel,
  type CloudAccountPublic, type CloudLoginState, type CloudConnectionSnapshot, type ScheduleMode,
  type PointsExpiry, type PointsSnapshot,
} from "./contract";
import {
  DEFAULT_CONTEXT_BUDGET, budgetOptions, selectedBudget, normaliseContextBudgets,
} from "./context-budget";
import {
  STATUS_RETRY_BASE_MS, classifyRouteReadiness, nextRetryDelay,
  initialCardState, refreshCard, toggleCard, setBudget, setAutoLevel, saveCard, discardCard,
  sameBudgets, type CardState, type RouteReply,
} from "./card-state";

type PointsRecord = { time: string; description: string; amount: number; kind: "charge" | "usage"; expiresAt?: string | null };
type PointsView = {
  id: string;
  from: string;
  to: string;
  page: number;
  limit: number;
  tab: "charge" | "usage";
  total: number | null;
} & (
  | { phase: "loading" | "error" }
  | { phase: "ready"; balance: number | null; expiring: PointsExpiry | null; records: PointsRecord[] | null }
);

type PointsDisplay = { balance: number | null; expiring: PointsExpiry | null };

/** 实时结果优先；未查询或查询中时回退到 STATUS 下发的落盘快照。展示口径一律取整。 */
function displayPoints(account: CloudAccountPublic, live: PointsView | null): PointsDisplay | null {
  const source = live?.id === account.id && live.phase === "ready"
    ? { balance: live.balance, expiring: live.expiring }
    : account.points ?? null;
  if (source === null) return null;
  return {
    balance: source.balance === null ? null : roundPoints(source.balance),
    expiring: source.expiring === null ? null : { ...source.expiring, amount: roundPoints(source.expiring.amount) },
  };
}

function expiringLabel(expiring: PointsExpiry | null, t: CardInjected["t"]): string | null {
  if (expiring === null) return null;
  return t("pointsExpiring") + ": " + expiring.amount + " · " + t("pointsExpires").replace("{time}", formatMinute(expiring.expiresAt));
}

export interface CardInjected {
  t: (key: keyof CardCopy) => string;
  /** 每次打开设置页递增；直接挂成面板插槽时缺省，等价于首次打开。 */
  openRevision?: number;
  settingsScope?: {
    getSnapshot(): { value?: unknown };
    subscribe(listener: () => void): () => void;
  };
}

function pointsDescription(record: PointsRecord, t: CardInjected["t"]): string {
  if (record.kind !== "charge") return record.description;
  if (record.description === "free_grant") return t("pointsGrantFree");
  if (record.description === "point_clear") return t("pointsGrantClear");
  if (record.description === "reward") return t("pointsGrantReward");
  return record.description;
}

function drawLabel(draw: DrawResult, t: CardInjected["t"]): string {
  switch (draw.kind) {
    case "points": return Number.isFinite(draw.points) ? t("drawPoints").replace("{points}", String(draw.points)) : t("drawUnconfirmed");
    case "prize": return typeof draw.name === "string" && draw.name ? t("drawPrize") + draw.name : t("drawUnconfirmed");
    case "loginRequired": return t("drawLoginRequired");
    case "statusUnavailable": return t("drawStatusUnavailable");
    case "skipped": return t("drawSkipped");
    default: return t("drawUnconfirmed");
  }
}

function fieldOf(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)[key];
}

function enabledIdsOf(value: unknown): readonly string[] {
  const field = fieldOf(value, ENABLED_MODEL_IDS_FIELD);
  return Array.isArray(field) ? field.filter((id): id is string => typeof id === "string") : [];
}

function asSnapshot<T>(value: unknown): T | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as T : null;
}

function budgetsOf(value: unknown): Readonly<Record<string, number>> {
  return normaliseContextBudgets(fieldOf(value, CONTEXT_BUDGETS_FIELD));
}

/** 模型来源只做展示：云端网关（附最近一次取到目录的时间），或取不到时的 model-text 回退项。 */
function catalogSourceLabel(source: string | undefined, discoveredAt: number | null | undefined, t: CardInjected["t"]): string {
  const updated = typeof discoveredAt === "number" && Number.isFinite(discoveredAt)
    ? t("diagSourceUpdated").replace("{time}", formatTimestampMinute(discoveredAt)) : null;
  const label = source === "cloud" ? t("diagSourceCloud")
    : source === "fallback" ? t("diagSourceFallback")
    : null;
  if (label === null) return updated ?? t("contextUnknown");
  return updated === null ? label : label + " · " + updated;
}

function refreshOf(value: unknown): number {
  const raw = fieldOf(value, ACCOUNT_REFRESH_FIELD);
  return (typeof raw === "number" && (ACCOUNT_REFRESH_OPTIONS as readonly number[]).includes(raw))
    ? raw : DEFAULT_ACCOUNT_REFRESH;
}

/** 会员专享档位（L1/L2）：只用来说明文案，不影响取值。 */
function isVipLevel(level: AutoModelLevel): boolean {
  return (AUTO_MODEL_VIP_LEVELS as readonly AutoModelLevel[]).includes(level);
}

/** 从 STATUS / 保存回读里解析两个通道的档位；缺项或非法项各自回落到默认档。 */
function levelsFromField(value: unknown): AutoLevels {
  const raw = fieldOf(value, AUTO_MODEL_FIELD);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_AUTO_LEVELS;
  return levelsOf(raw as AutoLevels);
}

function accountsOf(value: unknown): CloudAccountPublic[] {
  const raw = fieldOf(value, ACCOUNTS_FIELD);
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is CloudAccountPublic =>
    entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && typeof (entry as Record<string, unknown>)["id"] === "string");
}

function scheduleOf(value: unknown): ScheduleMode {
  const raw = fieldOf(value, SCHEDULE_MODE_FIELD);
  return raw === "auto" ? "auto" : "manual";
}

function activeIdOf(value: unknown): string {
  const raw = fieldOf(value, ACTIVE_ACCOUNT_ID_FIELD);
  return typeof raw === "string" ? raw : "";
}

function formatTokens(value: number): string {
  return value % 1000 === 0 ? String(value / 1000) + "K" : String(value);
}

function formatTime(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  try { return new Date(value).toLocaleString(); } catch { return "—"; }
}

/** 时间戳到分钟：诊断页展示「模型来源 · 何时更新」用，与流水时间同一口径。 */
function formatTimestampMinute(value: number): string {
  return formatMinute(new Date(value).toISOString());
}

function formatMinute(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate())
    + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

function defaultDateRange(): { from: string; to: string } {
  const pad = (part: number) => String(part).padStart(2, "0");
  const label = (date: Date) => date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  const to = new Date();
  const from = new Date(to.getFullYear(), to.getMonth(), to.getDate() - 29);
  return { from: label(from), to: label(to) };
}

const PANELS: readonly SettingsPanel[] = ["accounts", "models", "capabilities", "diagnostics"];
const PANEL_KEY: Record<SettingsPanel, keyof CardCopy> = {
  accounts: "tabAccounts",
  models: "tabModels",
  capabilities: "tabCapabilities",
  diagnostics: "tabDiagnostics",
};

export function DumateModelCard(props: CardInjected): React.ReactElement {
  const { t } = props;
  const [panel, setPanel] = React.useState<SettingsPanel>("accounts");
  const [state, setState] = React.useState<CardState>(() => initialCardState([]));
  const [catalog, setCatalog] = React.useState<(DumateCatalogSnapshot & { source?: string }) | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [detecting, setDetecting] = React.useState(false);
  const [configured, setConfigured] = React.useState(false);
  const [accounts, setAccounts] = React.useState<CloudAccountPublic[]>([]);
  const [connection, setConnection] = React.useState<CloudConnectionSnapshot | null>(null);
  const [login, setLogin] = React.useState<CloudLoginState | null>(null);
  const [loginBusy, setLoginBusy] = React.useState(false);
  const [accountRefresh, setAccountRefresh] = React.useState<number>(DEFAULT_ACCOUNT_REFRESH);
  const [savedRefresh, setSavedRefresh] = React.useState<number>(DEFAULT_ACCOUNT_REFRESH);
  const [scheduleMode, setScheduleMode] = React.useState<ScheduleMode>("manual");
  const [savedSchedule, setSavedSchedule] = React.useState<ScheduleMode>("manual");
  const [activeAccountId, setActiveAccountId] = React.useState<string>("");
  const [connectNotice, setConnectNotice] = React.useState<string | null>(null);
  const [points, setPoints] = React.useState<PointsView | null>(null);
  const [queryAccount, setQueryAccount] = React.useState<string>("");
  const [queryFrom, setQueryFrom] = React.useState(() => defaultDateRange().from);
  const [queryTo, setQueryTo] = React.useState(() => defaultDateRange().to);
  const [queryPage, setQueryPage] = React.useState(1);
  const pointsRequest = React.useRef(0);
  /** 设置类字段的写入序号：只有最后发出的那一轮整 STATUS 可以回写设置，旧轮次晚到也不许覆盖。 */
  const settingsRequest = React.useRef(0);
  /** 账号投影的写入序号：重查回执与 STATUS 都改账号，同样只让最新一次落地。 */
  const accountsRequest = React.useRef(0);
  const [checkIns, setCheckIns] = React.useState<Record<string, "checkingIn" | "checkedIn" | "checkInFailed">>({});
  const [draws, setDraws] = React.useState<Record<string, "drawing" | "drawFailed">>({});
  const [autoSaving, setAutoSaving] = React.useState<string | null>(null);
  const [autoError, setAutoError] = React.useState<string | null>(null);
  const autoRevision = React.useRef(0);
  const retryDelay = React.useRef(STATUS_RETRY_BASE_MS);
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposed = React.useRef(false);
  const loadRef = React.useRef<() => Promise<void>>(async () => {});
  const detectRef = React.useRef<() => Promise<void>>(async () => {});

  React.useEffect(() => () => {
    pointsRequest.current++;
    disposed.current = true;
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
  }, []);

  const scheduleRetry = React.useCallback(() => {
    if (disposed.current) return;
    const delay = retryDelay.current;
    retryDelay.current = nextRetryDelay(delay);
    if (retryTimer.current !== null) clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      void loadRef.current();
    }, delay);
  }, []);

  /**
   * 只有整轮 STATUS 才带设置类字段；单独的账号投影响应（CONNECT_ROUTE 的刷新回执）不含它们，
   * 拿它当 STATUS 用会把模型草稿、预算、刷新频率和调度模式一起清成默认值。
   */
  const applySettings = React.useCallback((status: Record<string, unknown>, ids: readonly string[]) => {
    const savedIds = enabledIdsOf(status);
    const savedBudgets = budgetsOf(status);
    const nextSchedule = scheduleOf(status);
    setScheduleMode((currentDraft) => currentDraft === savedSchedule ? nextSchedule : currentDraft);
    setSavedSchedule(nextSchedule);
    // 频率未在编辑中时才用已保存值刷新，避免轮询覆盖草稿。
    setAccountRefresh((currentDraft) => currentDraft === savedRefresh ? refreshOf(status) : currentDraft);
    setSavedRefresh(refreshOf(status));
    const savedAuto = levelsFromField(status);
    setState((previous) => refreshCard(
      previous.dirty ? previous : initialCardState(savedIds, savedBudgets, savedAuto), ids,
    ));
  }, [savedRefresh, savedSchedule]);

  /** 账号公开投影：任何带 accounts 的响应都能更新它，与设置草稿互不影响。 */
  const applyAccounts = React.useCallback((status: Record<string, unknown>) => {
    setConfigured(status["configured"] === true);
    setConnection(asSnapshot<CloudConnectionSnapshot>(status["connection"]));
    setAccounts(accountsOf(status));
    setLogin(asSnapshot<CloudLoginState>(status["login"]));
    setActiveAccountId(activeIdOf(status));
  }, []);

  const load = React.useCallback(async () => {
    const revision = autoRevision.current;
    const settings = ++settingsRequest.current;
    const accounts = ++accountsRequest.current;
    setBusy(true);
    setError(null);
    try {
      const [catalogResponse, statusResponse] = await Promise.all([
        fetch(CATALOG_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" }),
        fetch(STATUS_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" }),
      ]);
      const readiness = classifyRouteReadiness(
        { status: catalogResponse.status, ok: catalogResponse.ok } as RouteReply,
        { status: statusResponse.status, ok: statusResponse.ok } as RouteReply,
      );
      if (readiness === "unmounted") {
        setRetrying(true);
        scheduleRetry();
        return;
      }
      if (readiness === "error") throw new Error("HTTP " + catalogResponse.status + "/" + statusResponse.status);
      const snapshot = (await catalogResponse.json()) as DumateCatalogSnapshot & { source?: string };
      const status = (await statusResponse.json()) as Record<string, unknown>;
      const ids = snapshot.models.map((model) => model.id);
      setCatalog(snapshot);
      if (revision === autoRevision.current) {
        // 两个来源分别判定：设置只认最后发出的整轮 STATUS；账号只认最后发出的账号写入。
        if (accounts === accountsRequest.current) applyAccounts(status);
        if (settings === settingsRequest.current) applySettings(status, ids);
      }
      if (retryTimer.current !== null) { clearTimeout(retryTimer.current); retryTimer.current = null; }
      retryDelay.current = STATUS_RETRY_BASE_MS;
      setRetrying(false);
    } catch {
      if (retryTimer.current !== null) { clearTimeout(retryTimer.current); retryTimer.current = null; }
      setError(t("error"));
      setRetrying(false);
    } finally {
      setBusy(false);
    }
  }, [t, scheduleRetry, applyAccounts, applySettings]);

  /** 立即刷新：只重新拉取账号池/登录等公开状态，不动模型草稿。 */
  const refreshAccounts = React.useCallback(async () => {
    const revision = autoRevision.current;
    const settings = ++settingsRequest.current;
    const accounts = ++accountsRequest.current;
    setDetecting(true);
    try {
      const response = await fetch(STATUS_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const status = (await response.json()) as Record<string, unknown>;
      if (revision === autoRevision.current) {
        if (accounts === accountsRequest.current) applyAccounts(status);
        if (settings === settingsRequest.current) applySettings(status, catalog?.models.map((m) => m.id) ?? state.saved);
      }
    } catch {
      setError(t("error"));
    } finally {
      setDetecting(false);
    }
  }, [t, applyAccounts, applySettings, catalog, state.saved]);

  /**
   * 打开设置页的主动刷新：让宿主按当前账号池去上游重取余额与即将过期余额，
   * 再把刷新后的公开投影合回本地，用户一进来看到的就是最新值而不是上一次的落盘快照。
   */
  const refreshPointsNow = React.useCallback(async () => {
    const revision = autoRevision.current;
    const accounts = ++accountsRequest.current;
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ refreshPoints: true }),
        cache: "no-store",
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const detail = (await response.json()) as Record<string, unknown>;
      if (detail.ok !== true) throw new Error("refresh rejected");
      // 只合账号投影：这个响应不携带模型清单/预算/刷新频率/调度，交给 applyStatus 会清空草稿。
      if (revision === autoRevision.current && accounts === accountsRequest.current) applyAccounts(detail);
    } catch {
      // 主动刷新失败不影响已展示的落盘快照，也不打断页面其它交互。
    }
  }, [applyAccounts]);

  /** 「从 DuMate 刷新」：POST CATALOG_ROUTE 让宿主重取云端实时目录，成功后整轮刷新目录与设置。 */
  const refreshCatalog = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(CATALOG_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ refreshCatalog: true }),
        cache: "no-store",
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const detail = (await response.json()) as DumateCatalogResponse;
      // 云端取不到时宿主保留旧目录；按原因如实提示，而不是假装刷新成功。
      if (detail.refreshed !== true) {
        const reason = detail.refreshFailure;
        setError(reason === "no-account" ? t("refreshCatalogNoAccount")
          : reason === "session-expired" ? t("refreshCatalogSessionExpired")
          : t("refreshCatalogFailed"));
        if (reason === "session-expired") await load();
        return;
      }
      await load();
    } catch {
      setError(t("refreshCatalogFailed"));
    } finally {
      setBusy(false);
    }
  }, [t, load]);

  React.useEffect(() => { loadRef.current = load; }, [load]);
  React.useEffect(() => { detectRef.current = refreshAccounts; }, [refreshAccounts]);
  React.useEffect(() => { void load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);
  React.useEffect(() => {
    void refreshPointsNow();
    /* eslint-disable-line react-hooks/exhaustive-deps */
  }, [props.openRevision]);

  /** 能力页频率 > 0 时按间隔刷新账号池；0（关闭）时不轮询，仍可手动刷新。 */
  React.useEffect(() => {
    if (accountRefresh <= 0) return;
    const handle = setInterval(() => { void detectRef.current(); }, accountRefresh * 1000);
    return () => clearInterval(handle);
  }, [accountRefresh]);

  const refreshDirty = accountRefresh !== savedRefresh;
  const scheduleDirty = scheduleMode !== savedSchedule;
  const allDirty = state.dirty || refreshDirty || scheduleDirty;

  /**
   * 保存：SAVE_ROUTE 是插件自有、权威的落盘写入；响应回读的 value 是提交凭据。
   * 不调用 settingsScope.set —— 其参数形态在不同宿主版本上不一致，且 set() resolve 不等于已落盘。
   */
  const save = React.useCallback(async () => {
    const next = saveCard(state);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(SAVE_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({
          [ENABLED_MODEL_IDS_FIELD]: [...next.saved],
          [CONTEXT_BUDGETS_FIELD]: { ...next.budgets },
          [ACCOUNT_REFRESH_FIELD]: accountRefresh,
          [AUTO_MODEL_FIELD]: { ...next.autoLevels },
        }),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const detail = (await response.json()) as { ok?: boolean; value?: unknown };
      if (detail.ok !== true) throw new Error("save rejected");
      const committed = enabledIdsOf(detail.value);
      const committedBudgets = budgetsOf(detail.value);
      const committedRefresh = refreshOf(detail.value);
      const committedAuto = levelsFromField(detail.value);
      if (committed.length !== next.saved.length
        || committed.some((id, i) => id !== next.saved[i])
        || !sameBudgets(committedBudgets, next.budgets)
        || committedRefresh !== accountRefresh
        || committedAuto.text !== next.autoLevels.text || committedAuto.mm !== next.autoLevels.mm) {
        throw new Error("read-back mismatch");
      }
      setState(next);
      setSavedRefresh(committedRefresh);
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }, [state, accountRefresh, t]);

  /** 持久化调度模式（与账号池变更一样走 CONNECT_ROUTE 即时写入）。 */
  const setSchedule = React.useCallback(async (mode: ScheduleMode) => {
    setScheduleMode(mode);
    setConnectNotice(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ setSchedule: true, [SCHEDULE_MODE_FIELD]: mode }),
      });
      const detail = (await response.json()) as { ok?: boolean };
      if (!response.ok || detail.ok !== true) throw new Error("schedule rejected");
      setSavedSchedule(mode);
    } catch {
      setConnectNotice(t("error"));
      await refreshAccounts();
    }
  }, [t, refreshAccounts]);

  /** 添加账号：POST LOGIN_ROUTE 启动内置浏览器登录，随后轮询登录状态。 */
  const startLogin = React.useCallback(async () => {
    const failureText = (code?: string | null) => {
      const known = ["browser-launch-failed", "window-closed", "login-timeout", "account-save-failed", "no-display", "cookie-rejected"];
      return code && known.includes(code) ? t("loginFailed") + " (" + code + ")" : t("loginFailed");
    };
    setLoginBusy(true);
    setConnectNotice(null);
    try {
      const startResponse = await fetch(LOGIN_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ login: true }),
        cache: "no-store",
      });
      if (!startResponse.ok) {
        const detail = (await startResponse.json().catch(() => null)) as { login?: CloudLoginState } | null;
        if (detail?.login?.phase === "failed") setLogin(detail.login);
        setConnectNotice(failureText(detail?.login?.error));
        return;
      }
      // 轮询 GET LOGIN_ROUTE，最多 15 分钟（与登录窗口超时一致）；每 1.5 秒一次。
      const deadline = Date.now() + 15 * 60 * 1000;
      let phase = "";
      let failure: string | null = "login-timeout";
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const pollResponse = await fetch(LOGIN_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" });
        if (!pollResponse.ok) throw new Error("status-unavailable");
        const detail = (await pollResponse.json()) as { ok?: boolean; login?: CloudLoginState };
        const current = detail.login;
        if (current) setLogin(current);
        if (current?.phase === "failed") failure = current.error ?? null;
        phase = current?.phase ?? "";
        if (phase === "success" || phase === "failed") break;
      }
      if (phase === "success") {
        setConnectNotice(t("loginDone"));
      } else {
        setConnectNotice(failureText(failure));
      }
      await load();
    } catch {
      setConnectNotice(t("error"));
    } finally {
      setLoginBusy(false);
    }
  }, [t, load]);

  const removeAccount = React.useCallback(async (id: string) => {
    setConnectNotice(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ removeAccount: true, id }),
      });
      const detail = (await response.json()) as { ok?: boolean };
      if (!response.ok || detail.ok !== true) setConnectNotice(t("error"));
      else await load();
    } catch {
      setConnectNotice(t("error"));
    }
  }, [t, load]);

  const setActive = React.useCallback(async (id: string) => {
    setActiveAccountId(id);
    setConnectNotice(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ setActive: true, id }),
      });
      const detail = (await response.json()) as { ok?: boolean };
      if (!response.ok || detail.ok !== true) throw new Error("setActive rejected");
    } catch {
      setConnectNotice(t("error"));
      await refreshAccounts();
    }
  }, [t, refreshAccounts]);

  const toggleEnabled = React.useCallback(async (id: string, enabled: boolean) => {
    setConnectNotice(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ enableAccount: true, id, enabled }),
      });
      const detail = (await response.json()) as { ok?: boolean };
      if (!response.ok || detail.ok !== true) setConnectNotice(t("error"));
      else await load();
    } catch {
      setConnectNotice(t("error"));
    }
  }, [t, load]);

  async function saveAutoCheckIn(id: string, enabled: boolean) {
    setAutoSaving(id);
    setAutoError(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ setAutoCheckIn: true, id, enabled }),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error("setAutoCheckIn rejected");
      autoRevision.current++;
      setAccounts(previous => previous.map(account => account.id === id ? { ...account, autoCheckIn: enabled } : account));
    } catch {
      setAutoError(id);
    } finally {
      setAutoSaving(null);
    }
  }

  async function saveAutoDraw(id: string, enabled: boolean) {
    setAutoSaving(id);
    setAutoError(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ setAutoDraw: true, id, enabled }),
      });
      if (!response.ok || (await response.json()).ok !== true) throw new Error("setAutoDraw rejected");
      autoRevision.current++;
      setAccounts(previous => previous.map(account => account.id === id ? { ...account, autoDraw: enabled } : account));
    } catch {
      setAutoError(id);
    } finally {
      setAutoSaving(null);
    }
  }

  async function checkInNow(id: string) {
    setCheckIns(prev => ({ ...prev, [id]: "checkingIn" }));
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST", headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ checkInNow: true, id }),
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true) throw new Error("check-in failed");
      setCheckIns(prev => ({ ...prev, [id]: "checkedIn" }));
    } catch {
      setCheckIns(prev => ({ ...prev, [id]: "checkInFailed" }));
    }
  }

  async function drawNow(id: string) {
    setDraws(prev => ({ ...prev, [id]: "drawing" }));
    try {
      const response = await fetch(DRAW_ROUTE, {
        method: "POST", headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ id }),
      });
      const result = await response.json();
      if (!response.ok || result.ok !== true) throw new Error("draw failed");
      setAccounts(previous => previous.map(account => account.id === id
        ? { ...account, lastDraw: result.draw ?? { kind: "unconfirmed" } } : account));
      setDraws(prev => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } catch {
      setDraws(prev => ({ ...prev, [id]: "drawFailed" }));
    }
  }

  async function readPoints(id: string, options?: { from?: string; to?: string; page?: number; tab?: "charge" | "usage" }) {
    const request = ++pointsRequest.current;
    const from = options?.from ?? queryFrom;
    const to = options?.to ?? queryTo;
    const page = options?.page ?? queryPage;
    const tab = options?.tab ?? points?.tab ?? "charge";
    setQueryAccount(id);
    setQueryFrom(from);
    setQueryTo(to);
    setQueryPage(page);
    setPoints({ id, from, to, page, limit: POINTS_PAGE_SIZE, tab, total: null, phase: "loading" });
    const params = new URLSearchParams({ accountId: id, from, to, page: String(page), limit: String(POINTS_PAGE_SIZE) });
    try {
      const response = await fetch(POINTS_ROUTE + "?" + params, { method: "GET", cache: "no-store" });
      if (!response.ok) throw new Error("points request failed");
      const detail = (await response.json()) as Record<string, unknown>;
      if (detail.ok !== true) throw new Error("points rejected");
      const balance = typeof detail.balance === "number" ? detail.balance : null;
      const expiring = detail.expiring !== null && typeof detail.expiring === "object"
        ? detail.expiring as PointsExpiry : null;
      if (request === pointsRequest.current) {
        setPoints({
          id, from, to, page, limit: POINTS_PAGE_SIZE, tab,
          balance, expiring, records: (detail.records ?? null) as PointsRecord[] | null,
          total: typeof detail.total === "number" ? detail.total : null, phase: "ready",
        });
        if (balance !== null) setAccounts(previous => previous.map(account => account.id === id
          ? { ...account, points: { balance, expiring, updatedAt: Date.now() } satisfies PointsSnapshot }
          : account));
      }
    } catch {
      if (request === pointsRequest.current) setPoints({ id, from, to, page, limit: POINTS_PAGE_SIZE, tab, total: null, phase: "error" });
    }
  }

  const selectedAccountId = queryAccount || points?.id || accounts.find(account => account.active)?.id || accounts[0]?.id || "";
  const selectedAccount = accounts.find(account => account.id === selectedAccountId);
  const selectedDisplay = selectedAccount ? displayPoints(selectedAccount, points) : null;
  const selectedExpiry = selectedDisplay === null ? null : expiringLabel(selectedDisplay.expiring, t);
  const statusLabel = error ?? (retrying ? t("retrying") : allDirty ? t("dirty") : t("clean"));
  const models = catalog?.models ?? [];
  // 只显示目录里真实存在的「自动」通：catalog 折叠出哪条通道，这里才画哪一块。
  const autoTracks = AUTO_MODEL_TRACKS.filter((track) => models.some((model) => model.id === autoGroupIdOf(track)));
  const modeLabel = connection?.mode === "cloud" ? "cloud" : t("unconfigured");

  const accountsPanel = (
    <div role="tabpanel" id={"dumate-panel-accounts"} aria-labelledby={"dumate-tab-accounts"}>
      <section aria-label={t("accountPoolTitle")} className="dm-block">
        <h3>{t("accountPoolTitle")}</h3>
        <span className="dm-hint">{t("accountPoolHint")}</span>
        <div className="dm-row">
          <button className="dm-primary" type="button" onClick={() => startLogin()} disabled={busy || loginBusy}>
            {loginBusy ? t("loginBusy") : t("addAccount")}
          </button>
          <a href="https://login.bce.baidu.com/?redirect=https%3A%2F%2Fconsole.bce.baidu.com%2F" target="_blank" rel="noopener noreferrer">{t("officialLogin")}</a>
        </div>
        {connectNotice !== null && <span role="status">{connectNotice}</span>}
        {!accounts.length ? <p className="dm-hint">{t("noAccounts")}</p> : <div>
          {accounts.map(account => {
            const shown = displayPoints(account, points);
            const expiry = shown === null ? null : expiringLabel(shown.expiring, t);
            return <div className="dm-account" role="group" aria-label={account.nickname} key={account.id}>
            <div><strong>{account.nickname}</strong>{account.lastError === "session-expired"
              ? <span role="alert" className="dm-session-expired"> · {t("sessionExpired")}</span>
              : account.lastError && <span> · {t("accountStatusError")}</span>}
              <span className="dm-account-balance">{t("pointsBalance")}: {shown !== null ? shown.balance ?? t("pointsUnknown") : points?.id === account.id && points.phase === "loading" ? t("pointsLoading") : "—"}</span>
              {expiry !== null && <small className="dm-account-expiring">{expiry}</small>}</div>
            <small className="dm-subtle">{t("lastUsed")}: {formatTime(account.lastUsedAt)}</small>
            <div className="dm-account-controls">
              <label><input type="checkbox" checked={account.enabled} onChange={e => void toggleEnabled(account.id, e.target.checked)} />{t("columnEnable")}</label>
              <label><input type="checkbox" checked={account.autoCheckIn === true} disabled={autoSaving !== null}
                aria-label={t("autoCheckIn") + ": " + account.nickname} onChange={e => saveAutoCheckIn(account.id, e.target.checked)} />{t("autoCheckIn")}</label>
              <label><input type="checkbox" checked={account.autoDraw === true} disabled={autoSaving !== null}
                aria-label={t("autoDraw") + ": " + account.nickname} onChange={e => saveAutoDraw(account.id, e.target.checked)} />{t("autoDraw")}</label>
              {autoError === account.id && <span role="alert">{t("autoSaveFailed")}</span>}
              <label><input type="radio" name="dumate-active-account" checked={account.active} disabled={!account.enabled}
                onChange={() => void setActive(account.id)} />{t("activeAccountLabel")}</label>
            </div>
            <div className="dm-row"><button className="dm-action" type="button" disabled={checkIns[account.id] === "checkingIn"} onClick={() => checkInNow(account.id)}>{t(checkIns[account.id] === "checkingIn" ? "checkingIn" : "checkInNow")}</button>
              {checkIns[account.id] === "checkingIn" && <span role="status">{t("checkingIn")}</span>}
              {checkIns[account.id] === "checkedIn" && <span role="status">{t("checkInDone")}</span>}
              {checkIns[account.id] === "checkInFailed" && <span role="alert">{t("checkInFailed")}</span>}
              <button className="dm-action" type="button" disabled={draws[account.id] === "drawing"} onClick={() => drawNow(account.id)}>{t(draws[account.id] === "drawing" ? "drawing" : "drawNow")}</button>
              {draws[account.id] === "drawFailed" && <span role="alert">{t("drawFailed")}</span>}
              {account.lastDraw && <span role="status">{drawLabel(account.lastDraw, t)}</span>}
              <button className="dm-action" type="button" onClick={() => readPoints(account.id)}>{points?.id === account.id ? t("refreshPoints") : t("viewPoints")}</button>
              {account.lastError === "session-expired" && <button className="dm-action dm-primary" type="button"
                disabled={loginBusy} onClick={() => startLogin()}>{loginBusy ? t("reloginRunning") : t("relogin")}</button>}
              <button className="dm-action" type="button" onClick={() => void removeAccount(account.id)}>{t("removeAccount")}</button></div>
          </div>;
          })}
        </div>}
      </section>
      <section aria-label={t("pointsRecords")} className="dm-block dm-points">
        <h3>{t("pointsRecords")}</h3>
        {selectedAccount ? (
          <>
            <div className="dm-points-balance">
              <strong>{selectedDisplay !== null ? selectedDisplay.balance ?? t("pointsUnknown") : "—"}</strong>
              <span>{selectedAccount.nickname} · {t("pointsBalance")}</span>
              {selectedExpiry !== null && <span className="dm-points-expiring">{selectedExpiry}</span>}
            </div>
            <div className="dm-points-controls">
              <label><span>{t("pointsSelectAccount")}</span>
                <select aria-label={t("pointsSelectAccount")} value={selectedAccountId}
                  onChange={(e) => { const id = e.target.value; setQueryAccount(id); void readPoints(id, { page: 1, tab: points?.tab ?? "charge" }); }}>
                  {accounts.map(account => <option key={account.id} value={account.id}>{account.nickname}</option>)}
                </select>
              </label>
              <label><span>{t("pointsFrom")}</span>
                <input type="date" aria-label={t("pointsFrom")} value={queryFrom} onChange={(e) => setQueryFrom(e.target.value)} />
              </label>
              <label><span>{t("pointsTo")}</span>
                <input type="date" aria-label={t("pointsTo")} value={queryTo} onChange={(e) => setQueryTo(e.target.value)} />
              </label>
              <button className="dm-action" type="button" aria-label={t("pointsSearch")}
                onClick={() => void readPoints(selectedAccountId, { from: queryFrom, to: queryTo, page: 1, tab: points?.tab ?? "charge" })}>{t("pointsSearch")}</button>
            </div>
            <span className="dm-hint">{t("pointsScope")}</span>
            <div role="tablist" aria-label={t("pointsRecords")} className="dm-points-tabs">
              <button type="button" role="tab" aria-selected={points?.tab !== "usage"} className={points?.tab !== "usage" ? "dm-active" : ""}
                onClick={() => points && points.id === selectedAccountId ? setPoints({ ...points, tab: "charge" }) : void readPoints(selectedAccountId, { page: queryPage, tab: "charge" })}>{t("pointsRecordCharge")}</button>
              <button type="button" role="tab" aria-selected={points?.tab === "usage"} className={points?.tab === "usage" ? "dm-active" : ""}
                onClick={() => points && points.id === selectedAccountId ? setPoints({ ...points, tab: "usage" }) : void readPoints(selectedAccountId, { page: queryPage, tab: "usage" })}>{t("pointsRecordUsage")}</button>
            </div>
            {points && points.id === selectedAccountId && points.phase !== "ready"
              ? <p role="status">{t(points.phase === "loading" ? "pointsLoading" : "pointsFailed")}</p>
              : <div className="dm-points-scroll">
                  <ul>
                    {points && points.id === selectedAccountId && points.phase === "ready" && points.records && points.records.length
                      ? points.records.filter(record => record.kind === (points.tab === "usage" ? "usage" : "charge")).map((record, i) => (
                        <li key={i}><span>{formatMinute(record.time)}</span><span>{pointsDescription(record, t)}{record.expiresAt && <small className="dm-points-expiry">{t("pointsExpires").replace("{time}", formatMinute(record.expiresAt))}</small>}</span><strong className={record.amount >= 0 ? "dm-points-plus" : "dm-points-minus"}>{record.amount >= 0 ? "+" : ""}{record.amount}</strong></li>
                      ))
                      : <li className="dm-points-empty">{t("pointsEmpty")}</li>}
                  </ul>
                </div>}
            <div className="dm-points-pager">
              <button className="dm-action" type="button" disabled={queryPage <= 1} aria-label={t("pointsPrev")}
                onClick={() => void readPoints(selectedAccountId, { page: Math.max(1, queryPage - 1), tab: points?.tab ?? "charge" })}>{t("pointsPrev")}</button>
              <span>{t("pointsPage").replace("{page}", String(queryPage))}</span>
              <button className="dm-action" type="button" aria-label={t("pointsNext")}
                onClick={() => void readPoints(selectedAccountId, { page: queryPage + 1, tab: points?.tab ?? "charge" })}>{t("pointsNext")}</button>
            </div>
          </>
        ) : <p className="dm-hint">{t("noAccounts")}</p>}
      </section>
      <section aria-label={t("scheduleLabel")} className="dm-block">
        <h3>{t("scheduleLabel")}</h3>
        <span className="dm-hint">{t("scheduleHint")}</span>
        <div className="dm-options"><label>
          <input
            type="radio"
            name="dumate-schedule-mode"
            checked={scheduleMode === "manual"}
            onChange={() => void setSchedule("manual")}
            aria-label={t("scheduleManual")}
          />
          <span>{t("scheduleManual")}</span>
        </label>
        <label>
          <input
            type="radio"
            name="dumate-schedule-mode"
            checked={scheduleMode === "auto"}
            onChange={() => void setSchedule("auto")}
            aria-label={t("scheduleAuto")}
          />
          <span>{t("scheduleAuto")}</span>
        </label>
        </div>
        <label>
          <span>{t("activeAccountLabel")}</span>
          <select
            disabled={!accounts.length}
            value={activeAccountId}
            onChange={(e) => void setActive(e.target.value)}
            aria-label={t("activeAccountLabel")}
          >
            {accounts.length === 0 ? <option value="">—</option> : accounts.map((account) => (
              <option key={account.id} value={account.id}>{account.nickname}</option>
            ))}
          </select>
        </label>
      </section>
    </div>
  );

  const modelsPanel = (
    <div role="tabpanel" id={"dumate-panel-models"} aria-labelledby={"dumate-tab-models"}>
      <div className="dm-row">
        <button type="button" onClick={() => void refreshCatalog()} disabled={busy}>{t("refresh")}</button>
        <button type="button" onClick={save} disabled={!allDirty || busy}>{t("save")}</button>
        <button type="button" onClick={() => {
          setState((p) => discardCard(p));
          setAccountRefresh(savedRefresh);
          setScheduleMode(savedSchedule);
        }} disabled={!allDirty || busy}>{t("discard")}</button>
      </div>
      <section aria-label={t("accountPoolTitle")} className="dm-block dm-model-accounts">
        <h3>{t("accountPoolTitle")}</h3>
        {accounts.length === 0 ? <p className="dm-hint">{t("noAccounts")}</p> : accounts.map(account => {
          const shown = displayPoints(account, points);
          return (
          <button key={account.id} type="button" className={"dm-model-account" + (account.active ? " dm-active" : "")}
            onClick={() => { setQueryAccount(account.id); void readPoints(account.id, { page: 1, tab: "charge" }); }}>
            <strong>{account.nickname}</strong>
            <span>{t("pointsBalance")}: {shown !== null ? shown.balance ?? t("pointsUnknown") : "—"}</span>
          </button>
          );
        })}
      </section>
      {catalog !== null && autoTracks.length > 0 && (
        <section aria-label={autoGroupIdOf("text")} className="dm-block dm-auto-model">
          <h3>{t("autoModelTitle")}</h3>
          <p className="dm-hint">{t("autoHint")}</p>
          {autoTracks.map((track) => {
            const levels = autoLevelsOf(track);
            const current = state.autoLevels[track];
            return (
              <div key={track} className="dm-auto-track">
                <div className="dm-auto-track-head">
                  <code>{autoGroupIdOf(track)}</code>
                  <span>{track === "text" ? t("autoTrackText") : t("autoTrackMm")}</span>
                  {levels.length < 2 ? <span className="dm-hint">{t("autoFixedLevel")}</span> : null}
                </div>
                {levels.length < 2 ? null : (
                  <div className="dm-row">
                    {levels.map((level) => (
                      <button key={level} type="button"
                        className={"dm-auto-option" + (current === level ? " dm-active" : "")}
                        onClick={() => setState((p) => setAutoLevel(p, track, level))}>
                        {AUTO_MODEL_LEVEL_LABELS[level]}{isVipLevel(level) ? " · " + t("autoVip") : ""}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
      {catalog === null ? <p>{retrying ? t("retrying") : t("empty")}</p> : (
        <table>
          <thead><tr>
            <th>{t("columnEnable")}</th><th>{t("columnModel")}</th>
            <th>{t("columnMaxContext")}</th><th>{t("columnContextBudget")}</th>
          </tr></thead>
          <tbody>
            {models.map((model) => {
              const nativeWindow = model.contextWindow;
              const options = budgetOptions(nativeWindow);
              const active = selectedBudget(nativeWindow, state.budgets[model.id]);
              return (
                <tr key={DUMATE_PROVIDER + "/" + model.id}>
                  <td data-label={t("columnEnable")}><input type="checkbox" checked={state.draft.includes(model.id)} onChange={() => setState((p) => toggleCard(p, model.id))} aria-label={model.id} /></td>
                  <td data-label={t("columnModel")}><span>
                    <code>{model.id}</code>
                    {model.name && model.name !== model.id ? " · " + model.name : ""}
                    {model.creditMultiplier !== null ? " · x" + model.creditMultiplier : ""}
                    {model.cli ? " · " + t("cli") : ""}
                  </span></td>
                  <td data-label={t("columnMaxContext")}>{nativeWindow === null ? t("contextUnknown") : formatTokens(nativeWindow)}</td>
                  <td data-label={t("columnContextBudget")}>
                    {options.length > 0 ? (
                      <select
                        value={String(active ?? DEFAULT_CONTEXT_BUDGET)}
                        onChange={(e) => setState((p) => setBudget(p, model.id, Number(e.target.value)))}
                        aria-label={t("columnContextBudget")}
                      >
                        {options.map((option) => (
                          <option key={String(option)} value={String(option)}>
                            {formatTokens(option)}{option === DEFAULT_CONTEXT_BUDGET ? "" : " · " + t("columnMaxContext")}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span>{t("fixed")}{nativeWindow === null ? "" : " · " + formatTokens(nativeWindow)}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {catalog === null ? null : <p>{catalog.totalModels} · {catalog.cliModels} {t("cli")}</p>}
    </div>
  );

  const capabilitiesPanel = (
    <div role="tabpanel" id={"dumate-panel-capabilities"} aria-labelledby={"dumate-tab-capabilities"}>
      <section aria-label={t("capabilityTitle")} className="dm-block">
        <h3>{t("capabilityTitle")}</h3>
        <span className="dm-hint">{t("capabilityHint")}</span>
        <label>
          <span>{t("refreshRateLabel")}</span>
          <select
            value={String(accountRefresh)}
            onChange={(e) => setAccountRefresh(Number(e.target.value))}
            aria-label={t("refreshRateLabel")}
          >
            {ACCOUNT_REFRESH_OPTIONS.map((option) => (
              <option key={String(option)} value={String(option)}>
                {option === 0 ? t("refreshRateOff") : String(option) + "s"}
              </option>
            ))}
          </select>
        </label>
        <span className="dm-hint">{t("refreshRateHint")}</span>
      </section>
      <div className="dm-row">
        <button type="button" onClick={save} disabled={!allDirty || busy}>{t("save")}</button>
        <button type="button" onClick={() => {
          setState((p) => discardCard(p));
          setAccountRefresh(savedRefresh);
          setScheduleMode(savedSchedule);
        }} disabled={!allDirty || busy}>{t("discard")}</button>
      </div>
    </div>
  );

  const diagnosticsPanel = (
    <div role="tabpanel" id={"dumate-panel-diagnostics"} aria-labelledby={"dumate-tab-diagnostics"}>
      <section aria-label={t("diagnosticTitle")} className="dm-block">
        <h3>{t("diagnosticTitle")}</h3>
        <span className="dm-hint">{t("diagnosticHint")}</span>
        <span aria-label={t("diagConnection")}>{t("diagConnection")}: {modeLabel}</span>
        <span aria-label={t("diagSource")}>{t("diagSource")}: {catalogSourceLabel(catalog?.source, catalog?.discoveredAt, t)}</span>
        <span aria-label={t("diagModels")}>{t("diagModels")}: {catalog?.totalModels ?? 0}</span>
        <span aria-label={t("diagEnabled")}>{t("diagEnabled")}: {state.saved.length}</span>
        <span aria-label={t("diagStatus")}>{t("diagStatus")}: {statusLabel}</span>
        <span>{connection?.baseUrl ?? t("contextUnknown")}</span>
      </section>
    </div>
  );

  const panels: Record<SettingsPanel, React.ReactElement> = {
    accounts: accountsPanel,
    models: modelsPanel,
    capabilities: capabilitiesPanel,
    diagnostics: diagnosticsPanel,
  };

  return (
    <section className="dm-settings" aria-label={t("title")}>
      <header>
        <h2>{t("title")}</h2>
        <div role="status" className="dm-subtle">{t(configured ? "configured" : "unconfigured")} · {statusLabel}</div>
      </header>
      <div className="dm-layout">
        <div role="tablist" aria-label={t("panelAria")} className="dm-nav">
          {PANELS.map((id, index) => (
            <React.Fragment key={id}>
            {index === 1 && <small aria-hidden="true">{t("moreSettings")}</small>}
            <button
              type="button"
              role="tab"
              id={"dumate-tab-" + id}
              aria-selected={panel === id}
              aria-controls={"dumate-panel-" + id}
              className={id === "accounts" ? "dm-main-tab" : undefined}
              tabIndex={panel === id ? 0 : -1}
              onKeyDown={event => {
                const next = event.key === "Home" ? 0 : event.key === "End" ? PANELS.length - 1
                  : (event.key === "ArrowRight" || event.key === "ArrowDown") ? (index + 1) % PANELS.length
                  : (event.key === "ArrowLeft" || event.key === "ArrowUp") ? (index + PANELS.length - 1) % PANELS.length : -1;
                if (next < 0) return;
                event.preventDefault();
                setPanel(PANELS[next]);
                event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
              }}
              onClick={() => setPanel(id)}
            >
              {t(PANEL_KEY[id])}
            </button>
            </React.Fragment>
          ))}
        </div>
        <div className="dm-content">{PANELS.map((id) => (
          <div key={id} hidden={panel !== id}>{panels[id]}</div>
        ))}</div>
      </div>
    </section>
  );
}
