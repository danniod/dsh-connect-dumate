/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dingminhua/dsh-connect-trae（MIT, Copyright (c) 2026 LaoDing）——表现形式参照
 * 参考了什么：模型管理卡片的「刷新目录 → 勾选模型 → 显式保存」交互、settingsScope 的 getSnapshot / subscribe 用法，
 *             逐模型 contextBudget 的 fieldset + radio 布局，以及把 404/503 解释为「宿主尚无此路由」并指数退避重试的节奏
 * 改动了什么：桌面端 webServer 尚未挂载时自动退避重试而不是永久显示读取失败；模型行精简为「名称/id · 倍率 · 最大上下文 · 预算单选」；
 *             最大上下文 ≤200K 固定使用最大值，>200K 默认 200K 且只能切到模型最大值，未知上限不显示预算控件；
 *             radio 用 fieldset + flex-wrap 避免窄屏挤压；保存同时提交启用清单与预算并逐项回读确认；
 *             新增连接表单（回环基址 + Inapp Key）：Key 用非受控 ref 读取、提交后立即清空、绝不进入组件状态或回显；
 *             0.2.0 追加本机账号公开状态 / 实时积分 / 连接模式 / 目录来源区块与「自动同步本机 DuMate」按钮，
 *             该按钮只发 {auto:true}，不传任何凭据，身份始终保持占位符。
 */
import React from "react";
import {
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, DUMATE_PROVIDER,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD,
  type CardCopy, type DumateCatalogSnapshot,
  type DumateAccountSnapshot, type DumateCreditsSnapshot, type ConnectionSnapshot,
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

function formatTokens(value: number): string {
  return value % 1000 === 0 ? String(value / 1000) + "K" : String(value);
}

function creditLabel(value: number | null): string {
  return value === null ? "—" : "x" + String(value);
}

const tableStyle: React.CSSProperties = { width: "100%", borderCollapse: "collapse" };
const fieldsetStyle: React.CSSProperties = {
  display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem",
  border: 0, margin: 0, padding: 0, minWidth: 0,
};
const legendStyle: React.CSSProperties = { float: "left", marginRight: "0.5rem" };
const radioLabelStyle: React.CSSProperties = {
  display: "inline-flex", alignItems: "center", gap: "0.25rem", whiteSpace: "nowrap",
};
const accountStyle: React.CSSProperties = {
  display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem",
  border: "1px solid currentColor", borderRadius: "6px", padding: "0.5rem", margin: "0 0 0.75rem",
};
const connectionStyle: React.CSSProperties = {
  display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem",
  border: "1px solid currentColor", borderRadius: "6px", padding: "0.5rem", margin: "0 0 0.75rem",
};

export function DumateModelCard(props: CardInjected): React.ReactElement {
  const { t } = props;
  const [state, setState] = React.useState<CardState>(() => initialCardState([]));
  const [catalog, setCatalog] = React.useState<DumateCatalogSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [baseUrl, setBaseUrl] = React.useState("");
  const [configured, setConfigured] = React.useState(false);
  const [connecting, setConnecting] = React.useState(false);
  const [connectStatus, setConnectStatus] = React.useState<string | null>(null);
  const [autoBusy, setAutoBusy] = React.useState(false);
  const [account, setAccount] = React.useState<DumateAccountSnapshot | null>(null);
  const [credits, setCredits] = React.useState<DumateCreditsSnapshot | null>(null);
  const [connection, setConnection] = React.useState<ConnectionSnapshot | null>(null);
  const [source, setSource] = React.useState<string | null>(null);
  const keyRef = React.useRef<HTMLInputElement>(null);
  const retryDelay = React.useRef(STATUS_RETRY_BASE_MS);
  const retryTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposed = React.useRef(false);
  const loadRef = React.useRef<() => Promise<void>>(async () => {});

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
      const savedIds = enabledIdsOf(status);
      const savedBudgets = budgetsOf(status);
      setCatalog(snapshot);
      setBaseUrl(typeof status["baseUrl"] === "string" ? status["baseUrl"] as string : "");
      setConfigured(status["configured"] === true);
      setAccount(asSnapshot<DumateAccountSnapshot>(status["account"]));
      setCredits(asSnapshot<DumateCreditsSnapshot>(status["credits"]));
      setConnection(asSnapshot<ConnectionSnapshot>(status["connection"]));
      setSource(typeof status["source"] === "string" ? status["source"] as string : null);
      setState((previous) => refreshCard(
        previous.dirty ? previous : initialCardState(savedIds, savedBudgets), ids,
      ));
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
  }, [t, scheduleRetry]);

  React.useEffect(() => { loadRef.current = load; }, [load]);
  React.useEffect(() => { void load(); /* eslint-disable-line react-hooks/exhaustive-deps */ }, []);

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
        }),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const detail = (await response.json()) as { ok?: boolean; value?: unknown };
      if (detail.ok !== true) throw new Error("save rejected");
      const committed = enabledIdsOf(detail.value);
      const committedBudgets = budgetsOf(detail.value);
      if (committed.length !== next.saved.length
        || committed.some((id, i) => id !== next.saved[i])
        || !sameBudgets(committedBudgets, next.budgets)) {
        throw new Error("read-back mismatch");
      }
      setState(next);
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }, [state, t]);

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

  const statusLabel = error ?? (retrying ? t("retrying") : state.dirty ? t("dirty") : t("clean"));
  const models = catalog?.models ?? [];
  const modeLabel = connection?.mode === "auto" ? t("autoMode")
    : connection?.mode === "manual" ? t("manualMode") : t("unconfigured");
  const availablePoints = credits?.availablePoints;
  const pointsLabel = credits === null || availablePoints === null || availablePoints === undefined
    ? t("contextUnknown") : String(availablePoints);

  return (
    <section aria-label={t("title")}>
      <header>
        <h2>{t("title")}</h2>
        <p>{t("subtitle")}</p>
      </header>
      <section aria-label={t("accountTitle")} style={accountStyle}>
        <h3 style={{ flexBasis: "100%", margin: 0 }}>{t("accountTitle")}</h3>
        <span aria-label={t("accountTitle")}>{account?.connected === true ? t("loggedIn") : t("loggedOut")}</span>
        <span aria-label={t("creditsLabel")}>{t("creditsLabel")}: {pointsLabel}</span>
        {credits?.stale === true ? <span>{t("creditsStale")}</span> : null}
        {credits?.throttled === true ? <span>{t("throttled")}</span> : null}
        <span aria-label={t("syncSource")}>{t("syncSource")}: {source ?? t("contextUnknown")}</span>
        <span>{modeLabel}</span>
        <button type="button" onClick={autoSync} disabled={busy || autoBusy}>{t("autoSync")}</button>
      </section>
      <section aria-label={t("connectionTitle")} style={connectionStyle}>
        <h3 style={{ flexBasis: "100%", margin: 0 }}>{t("connectionTitle")}</h3>
        <span style={{ flexBasis: "100%" }}>{t("connectionHint")}</span>
        <label style={radioLabelStyle}>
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
        <label style={radioLabelStyle}>
          <span>{t("inappKeyLabel")}</span>
          <input type="password" ref={keyRef} aria-label={t("inappKeyLabel")} autoComplete="off" size={28} />
        </label>
        <button type="button" onClick={connect} disabled={busy || connecting}>{t("connect")}</button>
        <span>{configured ? t("configured") : t("unconfigured")}</span>
        {connectStatus !== null ? <span>{connectStatus}</span> : null}
      </section>
      <div role="status">{statusLabel}</div>
      <div>
        <button type="button" onClick={load} disabled={busy}>{t("refresh")}</button>
        <button type="button" onClick={save} disabled={!state.dirty || busy}>{t("save")}</button>
        <button type="button" onClick={() => setState((p) => discardCard(p))} disabled={!state.dirty || busy}>{t("discard")}</button>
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
                      <fieldset style={fieldsetStyle} aria-label={t("columnContextBudget")}>
                        <legend style={legendStyle}>{t("columnContextBudget")}</legend>
                        {options.map((option) => (
                          <label key={String(option)} style={radioLabelStyle}>
                            <input
                              type="radio"
                              name={"dumate-budget-" + model.id}
                              value={String(option)}
                              checked={active === option}
                              onChange={() => setState((p) => setBudget(p, model.id, option))}
                            />
                            <span>{formatTokens(option)}{option === DEFAULT_CONTEXT_BUDGET ? "" : " · " + t("columnMaxContext")}</span>
                          </label>
                        ))}
                      </fieldset>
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
    </section>
  );
}
