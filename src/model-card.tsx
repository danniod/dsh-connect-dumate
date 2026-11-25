/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dingminhua/dsh-connect-trae（MIT, Copyright (c) 2026 LaoDing）——表现形式参照
 * 参考了什么：设置页按「账号/模型/能力/诊断」分区的 tab 结构、settingsScope 的 getSnapshot / subscribe 用法，
 *             逐模型 contextBudget 的下拉选择、以及把 404/503 解释为「宿主尚无此路由」并指数退避重试的节奏
 * 改动了什么：0.2.4 起把单页卡片拆成四个 tab（账号/模型/能力/诊断），沿用 role=tablist / role=tabpanel；
 *             账号 tab 主动检测（立即检测 + 按能力页频率轮询）并展示占位账号名、登录方式、积分；
 *             模型 tab 用设置页勾选启用的模型，上下文预算从 radio 改为下拉框；
 *             能力 tab 提供账号刷新频率下拉（关闭/15/30/60/300 秒），随显式保存一起落盘；
 *             诊断 tab 只读展示公开连接/来源/模型数/状态，绝不含凭据或真实账号身份；
 *             连接表单 Key 仍用非受控 ref 读取、提交后立即清空、绝不进入组件状态或回显。
 */
import React from "react";
import {
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, REWARDS_ROUTE, DUMATE_PROVIDER,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNT_REFRESH_OPTIONS, DEFAULT_ACCOUNT_REFRESH, AUTO_SIGNIN_FIELD, AUTO_DRAW_FIELD,
  type CardCopy, type DumateCatalogSnapshot, type SettingsPanel,
  type DumateAccountSnapshot, type DumateCreditsSnapshot, type ConnectionSnapshot,
  type RewardsSnapshot, type RewardsResponse,
} from "./contract";
import {
  DEFAULT_CONTEXT_BUDGET, budgetOptions, selectedBudget, normaliseContextBudgets,
} from "./context-budget";
import {
  STATUS_RETRY_BASE_MS, classifyRouteReadiness, nextRetryDelay,
  initialCardState, refreshCard, toggleCard, setBudget, saveCard, discardCard,
  sameBudgets, type CardState, type RouteReply,
} from "./card-state";

export interface CardInjected {
  t: (key: keyof CardCopy) => string;
  settingsScope?: {
    getSnapshot(): { value?: unknown };
    subscribe(listener: () => void): () => void;
  };
}

interface PublicIdentity { uin: string; nickname: string }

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

function refreshOf(value: unknown): number {
  const raw = fieldOf(value, ACCOUNT_REFRESH_FIELD);
  return (typeof raw === "number" && (ACCOUNT_REFRESH_OPTIONS as readonly number[]).includes(raw))
    ? raw : DEFAULT_ACCOUNT_REFRESH;
}

function formatTokens(value: number): string {
  return value % 1000 === 0 ? String(value / 1000) + "K" : String(value);
}

function creditLabel(value: number | null): string {
  return value === null ? "—" : "x" + String(value);
}

function formatTime(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  try { return new Date(value).toLocaleString(); } catch { return "—"; }
}

const tableStyle: React.CSSProperties = { width: "100%", borderCollapse: "collapse" };
const boxStyle: React.CSSProperties = {
  display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem",
  border: "1px solid currentColor", borderRadius: "6px", padding: "0.5rem", margin: "0 0 0.75rem",
};
const rowStyle: React.CSSProperties = {
  display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem",
};
const fieldTitleStyle: React.CSSProperties = { flexBasis: "100%", margin: 0, fontSize: "1rem" };
const hintStyle: React.CSSProperties = { flexBasis: "100%", opacity: 0.8 };
const labelStyle: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: "0.25rem", whiteSpace: "nowrap",
};
const selectStyle: React.CSSProperties = { maxWidth: "100%" };
const tablistStyle: React.CSSProperties = {
  display: "flex", flexWrap: "wrap", gap: "0.25rem",
  borderBottom: "1px solid currentColor", margin: "0.5rem 0 0.75rem",
};
const tabStyle = (active: boolean): React.CSSProperties => ({
  padding: "0.35rem 0.75rem", cursor: "pointer",
  border: "1px solid currentColor", borderBottom: active ? "2px solid currentColor" : "1px solid transparent",
  borderRadius: "6px 6px 0 0", background: active ? "rgba(127,127,127,0.15)" : "transparent",
  fontWeight: active ? 700 : 400,
});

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
  const [catalog, setCatalog] = React.useState<DumateCatalogSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [detecting, setDetecting] = React.useState(false);
  const [baseUrl, setBaseUrl] = React.useState("");
  const [configured, setConfigured] = React.useState(false);
  const [connecting, setConnecting] = React.useState(false);
  const [connectStatus, setConnectStatus] = React.useState<string | null>(null);
  const [autoBusy, setAutoBusy] = React.useState(false);
  const [account, setAccount] = React.useState<DumateAccountSnapshot | null>(null);
  const [credits, setCredits] = React.useState<DumateCreditsSnapshot | null>(null);
  const [identity, setIdentity] = React.useState<PublicIdentity | null>(null);
  const [connection, setConnection] = React.useState<ConnectionSnapshot | null>(null);
  const [source, setSource] = React.useState<string | null>(null);
  const [accountRefresh, setAccountRefresh] = React.useState<number>(DEFAULT_ACCOUNT_REFRESH);
  const [savedRefresh, setSavedRefresh] = React.useState<number>(DEFAULT_ACCOUNT_REFRESH);
  const [autoSignin, setAutoSignin] = React.useState<boolean>(false);
  const [autoDraw, setAutoDraw] = React.useState<boolean>(false);
  const [rewards, setRewards] = React.useState<RewardsSnapshot | null>(null);
  const [rewardsBusy, setRewardsBusy] = React.useState(false);
  const [rewardsNotice, setRewardsNotice] = React.useState<string | null>(null);
  const keyRef = React.useRef<HTMLInputElement>(null);
  const retryDelay = React.useRef(STATUS_RETRY_BASE_MS);
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposed = React.useRef(false);
  const loadRef = React.useRef<() => Promise<void>>(async () => {});
  const detectRef = React.useRef<() => Promise<void>>(async () => {});

  React.useEffect(() => {
    const scope = props.settingsScope;
    if (!scope) return;
    const sync = () => setState((previous) =>
      previous.dirty
        ? previous
        : initialCardState(enabledIdsOf(scope.getSnapshot().value), previous.savedBudgets));
    sync();
    return scope.subscribe(sync);
  }, [props.settingsScope]);

  React.useEffect(() => () => {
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

  const applyStatus = React.useCallback((status: Record<string, unknown>, ids: readonly string[]) => {
    const savedIds = enabledIdsOf(status);
    const savedBudgets = budgetsOf(status);
    setBaseUrl(typeof status["baseUrl"] === "string" ? status["baseUrl"] as string : "");
    setConfigured(status["configured"] === true);
    setAccount(asSnapshot<DumateAccountSnapshot>(status["account"]));
    setCredits(asSnapshot<DumateCreditsSnapshot>(status["credits"]));
    setIdentity(asSnapshot<PublicIdentity>(status["identity"]));
    setConnection(asSnapshot<ConnectionSnapshot>(status["connection"]));
    setSource(typeof status["source"] === "string" ? status["source"] as string : null);
    const statusAutoSignin = status[AUTO_SIGNIN_FIELD] === true;
    const statusAutoDraw = status[AUTO_DRAW_FIELD] === true;
    setAutoSignin(statusAutoSignin);
    setAutoDraw(statusAutoDraw);
    setRewards(asSnapshot<RewardsSnapshot>(status["rewards"]));
    // 频率未在编辑中时才用已保存值刷新，避免轮询覆盖草稿。
    setAccountRefresh((currentDraft) => currentDraft === savedRefresh ? refreshOf(status) : currentDraft);
    setSavedRefresh(refreshOf(status));
    setState((previous) => refreshCard(
      previous.dirty ? previous : initialCardState(savedIds, savedBudgets), ids,
    ));
  }, [savedRefresh]);

  const load = React.useCallback(async () => {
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
      const snapshot = (await catalogResponse.json()) as DumateCatalogSnapshot;
      const status = (await statusResponse.json()) as Record<string, unknown>;
      const ids = snapshot.models.map((model) => model.id);
      setCatalog(snapshot);
      applyStatus(status, ids);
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
  }, [t, scheduleRetry, applyStatus]);

  /** 立即检测：只重新拉取公开账号/积分状态，不动模型草稿。 */
  const detectAccount = React.useCallback(async () => {
    setDetecting(true);
    try {
      const response = await fetch(STATUS_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const status = (await response.json()) as Record<string, unknown>;
      applyStatus(status, catalog?.models.map((m) => m.id) ?? state.saved);
    } catch {
      setError(t("error"));
    } finally {
      setDetecting(false);
    }
  }, [t, applyStatus, catalog, state.saved]);

  React.useEffect(() => { loadRef.current = load; }, [load]);
  React.useEffect(() => { detectRef.current = detectAccount; }, [detectAccount]);
  React.useEffect(() => { void load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);

  /** 能力页频率 > 0 时按间隔主动检测账号；0（关闭）时不轮询，仍可手动立即检测。 */
  React.useEffect(() => {
    if (accountRefresh <= 0) return;
    const handle = setInterval(() => { void detectRef.current(); }, accountRefresh * 1000);
    return () => clearInterval(handle);
  }, [accountRefresh]);

  const refreshDirty = accountRefresh !== savedRefresh;
  // 开关的草稿状态以 rewards 快照里的已保存值为基准；快照未到时以当前值为基准（不算脏）。
  const savedAutoSignin = rewards?.autoSignin ?? autoSignin;
  const savedAutoDraw = rewards?.autoDraw ?? autoDraw;
  const rewardsDirty = autoSignin !== savedAutoSignin || autoDraw !== savedAutoDraw;
  const allDirty = state.dirty || refreshDirty || rewardsDirty;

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
          [AUTO_SIGNIN_FIELD]: autoSignin,
          [AUTO_DRAW_FIELD]: autoDraw,
        }),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const detail = (await response.json()) as { ok?: boolean; value?: unknown };
      if (detail.ok !== true) throw new Error("save rejected");
      const committed = enabledIdsOf(detail.value);
      const committedBudgets = budgetsOf(detail.value);
      const committedRefresh = refreshOf(detail.value);
      const committedSignin = fieldOf(detail.value, AUTO_SIGNIN_FIELD) === true;
      const committedDraw = fieldOf(detail.value, AUTO_DRAW_FIELD) === true;
      if (committed.length !== next.saved.length
        || committed.some((id, i) => id !== next.saved[i])
        || !sameBudgets(committedBudgets, next.budgets)
        || committedRefresh !== accountRefresh
        || committedSignin !== autoSignin || committedDraw !== autoDraw) {
        throw new Error("read-back mismatch");
      }
      setState(next);
      setSavedRefresh(committedRefresh);
      setRewards((p) => p ? { ...p, autoSignin: committedSignin, autoDraw: committedDraw } : p);
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }, [state, accountRefresh, autoSignin, autoDraw, t]);

  /** 连接：Key 仅从非受控 input 读取，提交后无论成败都清空，绝不进入组件状态或回显。 */
  const connect = React.useCallback(async () => {
    const key = keyRef.current?.value ?? "";
    setConnecting(true);
    setConnectStatus(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ baseUrl, inappKey: key }),
      });
      const detail = (await response.json()) as { ok?: boolean; error?: string | null; totalModels?: number };
      if (!response.ok || detail.ok !== true) {
        setConnectStatus(detail.error ?? t("error"));
      } else {
        setConnectStatus(t("connected") + " · " + String(detail.totalModels ?? 0));
        await load();
      }
    } catch {
      setConnectStatus(t("error"));
    } finally {
      if (keyRef.current) keyRef.current.value = "";
      setConnecting(false);
    }
  }, [baseUrl, load, t]);

  /** 自动同步：只请求本机发现，不传 Key；从手填回退恢复自动模式时也不需要任何凭据。 */
  const autoSync = React.useCallback(async () => {
    setAutoBusy(true);
    setConnectStatus(null);
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ auto: true }),
      });
      const detail = (await response.json()) as { ok?: boolean; error?: string | null };
      if (!response.ok || detail.ok !== true) setConnectStatus(detail.error ?? t("error"));
      else setConnectStatus(t("autoMode") + " · " + t("connected"));
      await load();
    } catch {
      setConnectStatus(t("error"));
    } finally {
      setAutoBusy(false);
    }
  }, [load, t]);

  const statusLabel = error ?? (retrying ? t("retrying") : allDirty ? t("dirty") : t("clean"));
  const models = catalog?.models ?? [];
  const modeLabel = connection?.mode === "auto" ? t("autoMode")
    : connection?.mode === "manual" ? t("manualMode") : t("unconfigured");
  const availablePoints = credits?.availablePoints;
  const pointsLabel = credits === null || availablePoints === null || availablePoints === undefined
    ? t("contextUnknown") : String(availablePoints);
  const accountName = identity?.nickname || "<nickname>";

  const accountsPanel = (
    <div role="tabpanel" id={"dumate-panel-accounts"} aria-labelledby={"dumate-tab-accounts"}>
      <section aria-label={t("accountTitle")} style={boxStyle}>
        <h3 style={fieldTitleStyle}>{t("accountTitle")}</h3>
        <span style={hintStyle}>
          {account?.connected === true ? t("loggedIn") : t("loggedOut")}
          {account?.isActive === true ? " · " + t("loggedIn") : ""}
        </span>
        <span aria-label={t("accountName")}>{t("accountName")}: <code>{accountName}</code></span>
        <span aria-label={t("loginType")}>{t("loginType")}: {account?.loginType ?? t("contextUnknown")}</span>
        <span aria-label={t("lastLogin")}>{t("lastLogin")}: {formatTime(account?.lastSuccessfulLoginAt ?? account?.lastLogin ?? null)}</span>
        <span aria-label={t("creditsLabel")}>{t("creditsLabel")}: {pointsLabel}</span>
        {credits?.stale === true ? <span>{t("creditsStale")}</span> : null}
        {credits?.throttled === true ? <span>{t("throttled")}</span> : null}
        <button type="button" onClick={() => void detectAccount()} disabled={busy || detecting}>
          {detecting ? t("accountDetecting") : t("accountDetect")}
        </button>
        <button type="button" onClick={autoSync} disabled={busy || autoBusy}>{t("autoSync")}</button>
      </section>
      <section aria-label={t("connectionTitle")} style={boxStyle}>
        <h3 style={fieldTitleStyle}>{t("connectionTitle")}</h3>
        <span style={hintStyle}>{t("connectionHint")}</span>
        <label style={labelStyle}>
          <span>{t("baseUrlLabel")}</span>
          <input
            type="text"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            aria-label={t("baseUrlLabel")}
            placeholder="http://127.0.0.1:PORT/api/qianfanproxy/v1"
            size={48}
          />
        </label>
        <label style={labelStyle}>
          <span>{t("inappKeyLabel")}</span>
          <input type="password" ref={keyRef} aria-label={t("inappKeyLabel")} autoComplete="off" size={28} />
        </label>
        <button type="button" onClick={connect} disabled={busy || connecting}>{t("connect")}</button>
        <span>{configured ? t("configured") : t("unconfigured")}</span>
        {connectStatus !== null ? <span>{connectStatus}</span> : null}
      </section>
    </div>
  );

  const modelsPanel = (
    <div role="tabpanel" id={"dumate-panel-models"} aria-labelledby={"dumate-tab-models"}>
      <div style={rowStyle}>
        <button type="button" onClick={() => void load()} disabled={busy}>{t("refresh")}</button>
        <button type="button" onClick={save} disabled={!allDirty || busy}>{t("save")}</button>
        <button type="button" onClick={() => {
          setState((p) => discardCard(p));
          setAccountRefresh(savedRefresh);
          setAutoSignin(rewards?.autoSignin ?? false);
          setAutoDraw(rewards?.autoDraw ?? false);
        }} disabled={!allDirty || busy}>{t("discard")}</button>
      </div>
      {catalog === null ? <p>{retrying ? t("retrying") : t("empty")}</p> : (
        <table style={tableStyle}>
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
                  <td><input type="checkbox" checked={state.draft.includes(model.id)} onChange={() => setState((p) => toggleCard(p, model.id))} aria-label={model.id} /></td>
                  <td>
                    <code>{model.id}</code>{" · "}{model.name}{" · "}{creditLabel(model.creditMultiplier)}
                    {model.cli ? " · " + t("cli") : ""}
                  </td>
                  <td>{nativeWindow === null ? t("contextUnknown") : formatTokens(nativeWindow)}</td>
                  <td>
                    {options.length > 0 ? (
                      <select
                        style={selectStyle}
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

  /** 手动触发签到/抽奖；只发写请求，不改动任何模型草稿。 */
  const runRewardsNow = React.useCallback(async (action: "signin" | "draw" | "both") => {
    setRewardsBusy(true);
    setRewardsNotice(null);
    try {
      const response = await fetch(REWARDS_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ action }),
      });
      const detail = (await response.json()) as RewardsResponse;
      setRewards(detail.rewards ?? null);
      if (!response.ok || detail.ok !== true) setRewardsNotice(detail.error ?? t("error"));
      else setRewardsNotice(t("runResult") + ": " + (detail.action ?? "ok"));
    } catch {
      setRewardsNotice(t("error"));
    } finally {
      setRewardsBusy(false);
    }
  }, [t]);

  /** 丢弃签到/抽奖草稿：回到已保存的快照值。 */
  const discardRewardsEdits = React.useCallback(() => {
    setAutoSignin(rewards?.autoSignin ?? false);
    setAutoDraw(rewards?.autoDraw ?? false);
  }, [rewards]);

  const rewardsPanel = (
    <section aria-label={t("rewardsTitle")} style={boxStyle}>
      <h3 style={fieldTitleStyle}>{t("rewardsTitle")}</h3>
      <span style={hintStyle}>{t("rewardsHint")}</span>
      <label style={labelStyle}>
        <input type="checkbox" checked={autoSignin} onChange={(e) => setAutoSignin(e.target.checked)} aria-label={t("autoSigninLabel")} />
        <span>{t("autoSigninLabel")}</span>
      </label>
      <span style={hintStyle}>{t("autoSigninHint")}</span>
      <label style={labelStyle}>
        <input type="checkbox" checked={autoDraw} onChange={(e) => setAutoDraw(e.target.checked)} aria-label={t("autoDrawLabel")} />
        <span>{t("autoDrawLabel")}</span>
      </label>
      <span style={hintStyle}>{t("autoDrawHint")}</span>
      <div style={rowStyle}>
        <span aria-label={t("signinStatus")}>{t("signinStatus")}: {rewards?.signinDone ? t("signinDone") : t("signinPending")}</span>
        <span aria-label={t("drawStatusLabel")}>{t("drawStatusLabel")}: {rewards?.drawDone ? t("drawDone") : t("drawPending")}</span>
        {rewards?.remainingDraws !== null && rewards?.remainingDraws !== undefined
          ? <span aria-label={t("drawRemaining")}>{t("drawRemaining")}: {rewards.remainingDraws}</span>
          : null}
        {rewards?.lastPrize ? <span>{t("runResult")}: {rewards.lastPrize}</span> : null}
        {rewards?.physicalPrizeNotice ? <span>{t("physicalPrizeHint")}</span> : null}
        {rewards?.lastError === "session-expired" || rewards?.lastError === "rewardsNeedLogin"
          ? <span>{t("rewardsNeedLogin")}</span> : null}
      </div>
      <div style={rowStyle}>
        <button type="button" onClick={() => void runRewardsNow("both")} disabled={rewardsBusy || busy}>
          {rewardsBusy ? t("running") : t("runNow")}
        </button>
        {rewardsNotice !== null ? <span>{rewardsNotice}</span> : null}
      </div>
    </section>
  );

  const capabilitiesPanel = (
    <div role="tabpanel" id={"dumate-panel-capabilities"} aria-labelledby={"dumate-tab-capabilities"}>
      <section aria-label={t("capabilityTitle")} style={boxStyle}>
        <h3 style={fieldTitleStyle}>{t("capabilityTitle")}</h3>
        <span style={hintStyle}>{t("capabilityHint")}</span>
        <label style={labelStyle}>
          <span>{t("refreshRateLabel")}</span>
          <select
            style={selectStyle}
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
        <span style={hintStyle}>{t("refreshRateHint")}</span>
      </section>
      {rewardsPanel}
      <div style={rowStyle}>
        <button type="button" onClick={save} disabled={!allDirty || busy}>{t("save")}</button>
        <button type="button" onClick={() => {
          setState((p) => discardCard(p));
          setAccountRefresh(savedRefresh);
          discardRewardsEdits();
        }} disabled={!allDirty || busy}>{t("discard")}</button>
      </div>
    </div>
  );

  const diagnosticsPanel = (
    <div role="tabpanel" id={"dumate-panel-diagnostics"} aria-labelledby={"dumate-tab-diagnostics"}>
      <section aria-label={t("diagnosticTitle")} style={boxStyle}>
        <h3 style={fieldTitleStyle}>{t("diagnosticTitle")}</h3>
        <span style={hintStyle}>{t("diagnosticHint")}</span>
        <span aria-label={t("diagConnection")}>{t("diagConnection")}: {modeLabel}</span>
        <span aria-label={t("diagSource")}>{t("diagSource")}: {source ?? t("contextUnknown")}</span>
        <span aria-label={t("diagModels")}>{t("diagModels")}: {catalog?.totalModels ?? 0}</span>
        <span aria-label={t("diagEnabled")}>{t("diagEnabled")}: {state.saved.length}</span>
        <span aria-label={t("diagStatus")}>{t("diagStatus")}: {statusLabel}</span>
        <span>{t("baseUrlLabel")}: {baseUrl || t("contextUnknown")}</span>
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
    <section aria-label={t("title")}>
      <header>
        <h2>{t("title")}</h2>
        <p>{t("subtitle")}</p>
      </header>
      <div role="status">{statusLabel}</div>
      <div role="tablist" aria-label={t("panelAria")} style={tablistStyle}>
        {PANELS.map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={"dumate-tab-" + id}
            aria-selected={panel === id}
            aria-controls={"dumate-panel-" + id}
            style={tabStyle(panel === id)}
            onClick={() => setPanel(id)}
          >
            {t(PANEL_KEY[id])}
          </button>
        ))}
      </div>
      {PANELS.map((id) => (
        <div key={id} hidden={panel !== id}>{panels[id]}</div>
      ))}
    </section>
  );
}
