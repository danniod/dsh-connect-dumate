/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准；dingminhua/dsh-connect-trae（MIT, Copyright (c) 2026 LaoDing）——表现形式参照
 * 参考了什么：模型管理卡片的「刷新目录 → 勾选模型 → 显式保存」交互、settingsScope 的 getSnapshot / subscribe 用法，
 *             逐模型 contextBudget 的 fieldset + radio 布局，以及把 404/503 解释为「宿主尚无此路由」并指数退避重试的节奏
 * 改动了什么：桌面端 webServer 尚未挂载时自动退避重试而不是永久显示读取失败；模型行精简为「名称/id · 倍率 · 最大上下文 · 预算单选」；
 *             最大上下文 ≤200K 固定使用最大值，>200K 默认 200K 且只能切到模型最大值，未知上限不显示预算控件；
 *             radio 用 fieldset + flex-wrap 避免窄屏挤压；保存同时提交启用清单与预算并逐项回读确认；未对真实宿主/SDK 运行时验证。
 */
import React from "react";
import {
  CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, DUMATE_PROVIDER,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD,
  type CardCopy, type DumateCatalogSnapshot,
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

export function DumateModelCard(props: CardInjected): React.ReactElement {
  const { t } = props;
  const [state, setState] = React.useState<CardState>(() => initialCardState([]));
  const [catalog, setCatalog] = React.useState<DumateCatalogSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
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
      const status = (await statusResponse.json()) as unknown;
      const ids = snapshot.models.map((model) => model.id);
      const savedIds = enabledIdsOf(status);
      const savedBudgets = budgetsOf(status);
      setCatalog(snapshot);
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
   * 未对真实宿主/SDK 运行时验证（A4）。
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

  const statusLabel = error ?? (retrying ? t("retrying") : state.dirty ? t("dirty") : t("clean"));
  const models = catalog?.models ?? [];

  return (
    <section aria-label={t("title")}>
      <header>
        <h2>{t("title")}</h2>
        <p>{t("subtitle")}</p>
      </header>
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
