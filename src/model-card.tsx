/**
 * 参考了谁：dingminhua/dsh-connect-workbuddy（MIT, Copyright (c) 2026 LaoDing）；dingminhua/dsh-connect-trae（MIT, Copyright (c) 2026 LaoDing）——插件外观与结构的基准
 * 参考了什么：模型管理卡片的「刷新目录 → 勾选模型 → 显式保存」交互与表格布局，以及 settingsScope 的 getSnapshot / subscribe 用法
 * 改动了什么：表格扩展到 credits 倍率、reasoning 档位、多模态状态、上下文/输出上限与 CLI 标记；
 *             刷新只重建草稿（saved 永不被刷新改写）、保存必须显式点击；provider + model id 为唯一连接键；
 *             多模态未核实显式标注；保存以插件自有 SAVE_ROUTE 为权威写入并回读确认，settingsScope 仅作只读镜像（避免依赖未核实的 set 语义）；
 *             诊断不含凭据；未对真实宿主/SDK 运行时验证。
 */
import React from "react";
import { CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, DUMATE_PROVIDER, ENABLED_MODEL_IDS_FIELD, type CardCopy, type DumateCatalogSnapshot } from "./contract";
import { modalityOf } from "./native-modality";
import { initialCardState, refreshCard, toggleCard, saveCard, discardCard, type CardState } from "./card-state";

export interface CardInjected {
  t: (key: keyof CardCopy) => string;
  settingsScope?: {
    getSnapshot(): { value?: unknown };
    subscribe(listener: () => void): () => void;
  };
}

function enabledIdsOf(value: unknown): readonly string[] {
  if (!value || typeof value !== "object") return [];
  const field = (value as Record<string, unknown>)[ENABLED_MODEL_IDS_FIELD];
  return Array.isArray(field) ? field.filter((id): id is string => typeof id === "string") : [];
}

function creditLabel(value: number | null): string {
  return value === null ? "—" : "x" + String(value);
}

function limitsLabel(contextWindow: number | null, maxOutputTokens: number | null): string {
  return [contextWindow, maxOutputTokens].map((n) => (n === null ? "—" : String(n))).join(" / ");
}

export function DumateModelCard(props: CardInjected): React.ReactElement {
  const { t } = props;
  const [state, setState] = React.useState<CardState>(() => initialCardState([]));
  const [catalog, setCatalog] = React.useState<DumateCatalogSnapshot | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    const scope = props.settingsScope;
    if (!scope) return;
    const sync = () => setState(initialCardState(enabledIdsOf(scope.getSnapshot().value)));
    sync();
    return scope.subscribe(sync);
  }, [props.settingsScope]);

  const load = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const [catalogResponse, statusResponse] = await Promise.all([
        fetch(CATALOG_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" }),
        fetch(STATUS_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" }),
      ]);
      if (!catalogResponse.ok || !statusResponse.ok) throw new Error("HTTP " + catalogResponse.status + "/" + statusResponse.status);
      const snapshot = (await catalogResponse.json()) as DumateCatalogSnapshot;
      const status = (await statusResponse.json()) as { enabledModelIds?: unknown };
      const ids = snapshot.models.map((model) => model.id);
      const savedIds = enabledIdsOf(status.enabledModelIds);
      setCatalog(snapshot);
      setState((previous) => previous.dirty
        ? refreshCard(previous, ids)
        : refreshCard(initialCardState(savedIds), ids));
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }, [t]);

  /**
   * 保存：SAVE_ROUTE 是插件自有、权威的落盘写入；响应回读的 value 是提交凭据。
   * 不调用 settingsScope.set —— 其参数形态在不同宿主版本上不一致（一参整对象 / 两参 field+value），
   * 且 set() resolve 不等于已落盘。未对真实宿主/SDK 运行时验证（A4）。
   */
  const save = React.useCallback(async () => {
    const next = saveCard(state);
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(SAVE_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ [ENABLED_MODEL_IDS_FIELD]: [...next.saved] }),
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const detail = (await response.json()) as { ok?: boolean; value?: unknown };
      if (detail.ok !== true) throw new Error("save rejected");
      const committed = enabledIdsOf(detail.value);
      if (committed.length !== next.saved.length || committed.some((id, i) => id !== next.saved[i])) {
        throw new Error("read-back mismatch");
      }
      setState(next);
    } catch {
      setError(t("error"));
    } finally {
      setBusy(false);
    }
  }, [state, t]);

  const statusLabel = state.dirty ? t("dirty") : t("clean");
  const models = catalog?.models ?? [];

  return (
    <section aria-label={t("title")}>
      <header>
        <h2>{t("title")}</h2>
        <p>{t("subtitle")}</p>
      </header>
      <div role="status">{error ?? statusLabel}</div>
      <div>
        <button type="button" onClick={load} disabled={busy}>{t("refresh")}</button>
        <button type="button" onClick={save} disabled={!state.dirty || busy}>{t("save")}</button>
        <button type="button" onClick={() => setState((p) => discardCard(p))} disabled={!state.dirty || busy}>{t("discard")}</button>
      </div>
      {catalog === null ? <p>{t("empty")}</p> : (
        <table>
          <thead><tr>
            <th>{t("columnEnable")}</th><th>{t("columnId")}</th><th>{t("columnName")}</th>
            <th>{t("columnCredits")}</th><th>{t("columnReasoning")}</th>
            <th>{t("columnMultimodal")}</th><th>{t("columnLimits")}</th>
          </tr></thead>
          <tbody>
            {models.map((model) => {
              const modality = modalityOf(model.id);
              return (
                <tr key={DUMATE_PROVIDER + "/" + model.id}>
                  <td><input type="checkbox" checked={state.draft.includes(model.id)} onChange={() => setState((p) => toggleCard(p, model.id))} aria-label={model.id} /></td>
                  <td><code>{model.id}</code>{model.cli ? " · " + t("cli") : ""}</td>
                  <td>{model.name}</td>
                  <td>{creditLabel(model.creditMultiplier)}</td>
                  <td>{model.reasoning ? model.reasoningTiers.join(", ") : "—"}</td>
                  <td>{model.multimodalFlag === null ? "—" : String(model.multimodalFlag)} · {modality.status === "pending" ? t("pending") : t("verified")}</td>
                  <td>{limitsLabel(model.contextWindow, model.maxOutputTokens)}</td>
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
