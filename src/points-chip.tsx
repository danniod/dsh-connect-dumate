/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：src/model-entry.tsx:17-26 的 dialog + useRef + useState(opens) 懒加载写法；
 *             src/model-card.tsx:59-62 的 expiringLabel 口径与 :350-368 的 CONNECT 回执只合并账号投影；
 *             src/chip-state.ts 的纯逻辑（选择判定、账号池投影、余额文案）与 src/model-style.ts 的既有类名/变量
 * 改动了什么：把占位骨架补成完整的输入框积分徽标：dumate 选中时渲染「品牌+余额」按钮，
 *             点开的小窗是 popover="manual" 面板（top layer，不被工具栏裁剪；点空白/点徽标/Esc 由组件自己的
 *             document 监听收起），开启时贴到徽标上方 8px，并按 STATUS→CONNECT 顺序取账号池逐行列出余额/到期/停用/异常，
 *             齿轮先关小窗再打开插件设置弹窗并按 openRevision 懒加载 DumateModelCard；
 *             徽标根元素自带 <style>{modelStyle}</style>，因为 composer 工具栏从未挂载过设置页样式表。
 */
import React from "react";
import { DumateModelCard } from "./model-card";
import { modelStyle } from "./model-style";
import {
  CHIP_BRAND, CHIP_SEPARATOR, EMPTY_POOL, activeAccountOf, balanceText, dumateSelected, poolRows, readPool,
  type ChipInjected, type ChipPool, type ChipRow, type ChipSelectionState, type ChipStore,
} from "./chip-state";
import { CONNECT_ROUTE, STATUS_ROUTE, roundPoints, type PointsExpiry } from "./contract";

/** 到期时间到分钟：与设置页积分流水同一口径（src/model-card.tsx:173 的 formatMinute）。 */
function formatMinute(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  const pad = (part: number) => String(part).padStart(2, "0");
  return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate())
    + " " + pad(date.getHours()) + ":" + pad(date.getMinutes());
}

/** 小窗一行里的到期文案；没有到期积分时整行不渲染。 */
function expiringLabelOf(expiring: PointsExpiry | null, t: ChipInjected["t"]): string | null {
  if (expiring === null) return null;
  return t("pointsExpiring") + ": " + roundPoints(expiring.amount) + " · "
    + t("pointsExpires").replace("{time}", formatMinute(expiring.expiresAt));
}

/** 账号行：活跃标记在前，停用/异常各自一行说明；全部用既有 locale 键。 */
function poolRowElement(row: ChipRow, t: ChipInjected["t"]): React.ReactElement {
  const expiring = expiringLabelOf(row.expiring, t);
  return <li
    key={row.id}
    className={"dm-chip-row" + (row.active ? " dm-chip-row-active" : "") + (row.enabled ? "" : " dm-chip-row-disabled")}
  >
    <span className="dm-chip-name">{row.name}{row.active && <em>{t("activeAccountLabel")}</em>}</span>
    <strong className="dm-chip-balance">{row.balance}</strong>
    {expiring !== null && <small className="dm-chip-expiring">{expiring}</small>}
    {!row.enabled && <small className="dm-chip-flag">{t("accountDisabled")}</small>}
    {row.failed && <small className="dm-chip-flag dm-chip-flag-error">{t("accountStatusError")}</small>}
  </li>;
}

interface ChipBinding {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ChipSelectionState;
}

const HIDDEN_SELECTION: ChipSelectionState = { current: null };
const HIDDEN_BINDING: ChipBinding = { subscribe: () => () => {}, getSnapshot: () => HIDDEN_SELECTION };
const bindings = new WeakMap<object, ChipBinding>();

/** 同一份 store 只包一次，让 subscribe / getSnapshot 的引用跨渲染稳定（useSyncExternalStore 的前提）。 */
function bindingOf(store: ChipStore<ChipSelectionState> | null): ChipBinding {
  if (store === null) return HIDDEN_BINDING;
  const cached = bindings.get(store);
  if (cached !== undefined) return cached;
  const binding: ChipBinding = {
    subscribe: (listener) => store.subscribe(listener),
    getSnapshot: () => store.getSnapshot(),
  };
  bindings.set(store, binding);
  return binding;
}

export function DumatePointsChip(props: ChipInjected): React.ReactElement | null {
  const { t, model } = props;
  const binding = bindingOf(model);
  const selection = React.useSyncExternalStore(binding.subscribe, binding.getSnapshot);
  const [pool, setPool] = React.useState<ChipPool>(EMPTY_POOL);
  const [opens, setOpens] = React.useState(0);
  const settingsDialog = React.useRef<HTMLDialogElement>(null);
  // 小窗是 popover 面板而非 modal dialog：靠 toggle 的矩形定位，故两个 ref 都要留。
  const panel = React.useRef<HTMLDivElement>(null);
  const toggle = React.useRef<HTMLButtonElement>(null);
  // 每次取数递增：挂载读取与点开小窗共用同一序号，后返回的旧请求不覆盖新一轮的账号池。
  const request = React.useRef(0);
  // 点徽标关窗时，pointerdown 已收起面板，紧随其后的 click 不该再把它打开。
  const suppressNextOpen = React.useRef(false);
  /** 只读地取一次账号池；非 2xx 与抛错都退化到空池，不抛错、不阻塞渲染。 */
  async function readStatus(ticket: number): Promise<void> {
    try {
      const response = await fetch(STATUS_ROUTE, { method: "GET", headers: { accept: "application/json" }, cache: "no-store" });
      const next = response.ok ? readPool(await response.json()) : EMPTY_POOL;
      if (ticket === request.current) setPool(next);
    } catch {
      if (ticket === request.current) setPool(EMPTY_POOL);
    }
  }

  const visible = model !== null && dumateSelected(selection);
  // 可见即取数：选中 dumate 后徽标立刻显示当前账号余额，不必等用户点开小窗；挂载只发只读 STATUS。
  React.useEffect(() => {
    if (!visible) return;
    void readStatus(++request.current);
  }, [visible, model]);

  // 徽标消失（切模型/卸载）时摘掉可能还挂着的 document 监听，避免小窗背后的监听泄漏。
  React.useEffect(() => () => listen(false), []);

  // 隐藏分支不渲染任何东西（含 style），但上面的 hooks 已全部走完，调用顺序恒定。
  if (!visible) return null;
  const rows = poolRows(pool);

  /** 原生 dialog 已打开时再 showModal 会抛 InvalidStateError，这里只开一次。 */
  function show(dialog: HTMLDialogElement | null): void {
    if (dialog !== null && !dialog.open) dialog.showModal();
  }

  /** 小窗落在 top layer：不会被 composer 工具栏的 overflow 裁掉；关闭由下面的监听器决定。 */
  function openPanel(): void {
    const node = panel.current;
    if (node === null || typeof node.showPopover !== "function") return;
    if (typeof node.matches === "function" && node.matches(":popover-open")) return;
    node.showPopover();
    placePanel(node);
    listen(true);
  }

  /** 面板之外按下指针、或按 Esc，都收起小窗；点在面板里不动它。 */
  function onDocumentPointerDown(event: Event): void {
    const target = event.target as Node | null;
    const node = panel.current;
    const chip = toggle.current;
    if (target !== null && node !== null && node.contains(target)) return;
    // 点在徽标上：先收起并压掉紧随其后的 click，让按钮成为真正的开关而不是「关了又开」。
    if (target !== null && chip !== null && chip.contains(target)) suppressNextOpen.current = true;
    closePanel();
  }

  function onDocumentKeyDown(event: Event): void {
    if ((event as KeyboardEvent).key === "Escape") closePanel();
  }

  /** 只在小窗开着时挂 document 监听，收起即摘掉，输入框里的事件不受影响。 */
  function listen(active: boolean): void {
    if (typeof document === "undefined") return;
    const attach = active ? document.addEventListener : document.removeEventListener;
    attach.call(document, "pointerdown", onDocumentPointerDown, true);
    attach.call(document, "keydown", onDocumentKeyDown, true);
  }

  /** 贴到徽标上方 8px：底边对徽标顶边，左右不越出视口。 */
  function placePanel(node: HTMLDivElement): void {
    const anchor = toggle.current;
    if (anchor === null || typeof anchor.getBoundingClientRect !== "function") return;
    if (typeof window === "undefined") return;
    const chip = anchor.getBoundingClientRect();
    const width = node.offsetWidth > 0 ? node.offsetWidth : 320;
    const left = Math.max(8, Math.min(chip.left, window.innerWidth - width - 8));
    node.style.left = left + "px";
    node.style.right = "auto";
    node.style.bottom = (window.innerHeight - chip.top + 8) + "px";
    node.style.top = "auto";
  }

  /** 关小窗：齿轮跳走前先收起来，避免设置弹窗背后还压着一层。 */
  function closePanel(): void {
    listen(false);
    const node = panel.current;
    if (node === null || typeof node.hidePopover !== "function") return;
    if (typeof node.matches === "function" && !node.matches(":popover-open")) return;
    node.hidePopover();
  }

  /** 点徽标：pointerdown 若已经把开着的面板收起，这次 click 只负责吃掉自己。 */
  function togglePool(): Promise<void> | void {
    if (suppressNextOpen.current) {
      suppressNextOpen.current = false;
      return;
    }
    return openPool();
  }

  /** 打开小窗：先读 STATUS 的账号池，再让宿主刷新积分；两段失败只退化到空池/上次数据，不抛错。 */
  async function openPool(): Promise<void> {
    openPanel();
    const ticket = ++request.current;
    await readStatus(ticket);
    // 期间又被点开/切走：这一轮的读已经过时，别再让写请求压上去。
    if (ticket !== request.current) return;
    try {
      const response = await fetch(CONNECT_ROUTE, {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
        body: JSON.stringify({ refreshPoints: true }),
        cache: "no-store",
      });
      if (!response.ok) return;
      const detail = (await response.json()) as Record<string, unknown>;
      // 只合并账号投影：这条回执不携带目录/预算/调度，整轮刷新会把设置页草稿清空。
      if (detail.ok === true && ticket === request.current) setPool(readPool(detail));
    } catch {
      // 刷新余额失败保持 STATUS 已给出的账号池，不打断小窗里的其它交互。
    }
  }

  /** 齿轮：先关账号池小窗，再按 model-entry 的写法打开设置弹窗并递增 openRevision。 */
  function openSettings(): void {
    closePanel();
    setOpens((current) => current + 1);
    show(settingsDialog.current);
  }

  return <span className="dm-chip">
    {/* composer 工具栏不挂载设置页样式表，徽标必须自带；小窗与设置弹窗共用这一个 style。 */}
    <style>{modelStyle}</style>
    <button
      type="button"
      ref={toggle}
      className="dm-chip-toggle"
      aria-haspopup="dialog"
      aria-label={t("pointsBalance")}
      title={t("pointsBalance")}
      onClick={togglePool}
    >
      <span className="dm-chip-brand">{CHIP_BRAND}</span>
      <span className="dm-chip-sep" aria-hidden="true">{CHIP_SEPARATOR}</span>
      <span className="dm-chip-balance">{balanceText(activeAccountOf(pool))}</span>
    </button>
    {/* popover="manual"：顶层面板，不被工具栏裁剪；内容只留标题、齿轮与账号行，收起靠点空白/点徽标/Esc。 */}
    <div ref={panel} popover="manual" className="dm-chip-dialog" role="dialog" aria-label={t("accountPoolTitle")}>
      <div className="dm-chip-head">
        <strong>{t("accountPoolTitle")}</strong>
        <button type="button" className="dm-chip-gear" aria-label={t("moreSettings")} title={t("moreSettings")} onClick={openSettings}>⚙</button>
      </div>
      {rows.length === 0
        ? <p className="dm-chip-empty">{t("noAccounts")}</p>
        : <ul className="dm-chip-pool">{rows.map((row) => poolRowElement(row, t))}</ul>}
    </div>
    <dialog ref={settingsDialog} className="dm-dialog" aria-label={t("title")}>
      <div><button type="button" className="dm-close" aria-label={t("closeSettings")} title={t("closeSettings")} onClick={() => settingsDialog.current?.close()}>×</button></div>
      {opens > 0 && <DumateModelCard t={props.t} settingsScope={props.settingsScope} openRevision={opens} />}
    </dialog>
  </span>;
}
