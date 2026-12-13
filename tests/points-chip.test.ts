/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：tests/model-card.test.ts 的极简 React hooks / jsx-runtime mock 与结构断言写法；tests/model-entry.test.ts 的 dialog 断言
 * 改动了什么：验证输入框积分徽标的渲染层：隐藏条件、品牌+余额文案、账号池行（活跃/停用/异常/到期）、
 *             STATUS→CONNECT 取数与失败退化、齿轮先关小窗再打开设置弹窗并递增 openRevision。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// hook 顺序（见 src/points-chip.tsx）：useSyncExternalStore 不占槽位，故状态槽为
// 0=pool、1=opens、2=小窗 ref、3=设置弹窗 ref、4=请求序号 ref，5=挂载取数 effect。
const H = vi.hoisted(() => {
  let hookIndex = 0;
  const states: any[] = [];
  const effects: Array<() => void | (() => void)> = [];
  return {
    states,
    effects,
    reset() { hookIndex = 0; },
    clearStates() { states.length = 0; effects.length = 0; },
    /** 测试里手动触发已登记的 effect：极简桩没有 React 的提交阶段。 */
    runEffects() { for (const effect of effects.splice(0, effects.length)) effect(); },
    useEffect(effect: () => void | (() => void)) { hookIndex++; effects.push(effect); },
    useState<T>(initial: T | (() => T)): [T, (value: T | ((prev: T) => T)) => void] {
      const i = hookIndex++;
      if (!(i in states)) states[i] = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (value: T | ((prev: T) => T)) => {
        states[i] = typeof value === "function" ? (value as (prev: T) => T)(states[i]) : value;
      };
      return [states[i], set];
    },
    useRef<T>(initial: T): { current: T } {
      const i = hookIndex++;
      if (!(i in states)) states[i] = { current: initial };
      return states[i];
    },
    useSyncExternalStore<T>(_subscribe: (listener: () => void) => () => void, getSnapshot: () => T): T {
      return getSnapshot();
    },
  };
});

vi.mock("react", () => ({
  default: {
    useState: (initial: any) => H.useState(initial),
    useRef: (initial: any) => H.useRef(initial),
    useEffect: (effect: any) => H.useEffect(effect),
    useSyncExternalStore: (subscribe: any, getSnapshot: any) => H.useSyncExternalStore(subscribe, getSnapshot),
  },
}));

vi.mock("react/jsx-dev-runtime", () => ({
  jsxDEV: (type: any, props: any) => ({ type, props }),
  Fragment: Symbol("Fragment"),
}));

vi.mock("react/jsx-runtime", () => ({
  jsx: (type: any, props: any, key?: any) => ({
    type, props: { ...(props ?? {}), ...(key !== undefined ? { key } : {}) },
  }),
  jsxs: (type: any, props: any, key?: any) => ({
    type, props: { ...(props ?? {}), ...(key !== undefined ? { key } : {}) },
  }),
  Fragment: Symbol("Fragment"),
}));

import { DumatePointsChip } from "../src/points-chip";
import { DumateModelCard } from "../src/model-card";
import { modelStyle } from "../src/model-style";
import { zh } from "../src/locale";
import { CHIP_BRAND, type ChipInjected, type ChipSelectionState, type ChipStore } from "../src/chip-state";
import { CONNECT_ROUTE, DUMATE_PROVIDER, STATUS_ROUTE, type CardCopy } from "../src/contract";

const t = (key: keyof CardCopy) => zh[key] as string;
const settingsScope = { getSnapshot: () => ({}), subscribe: () => () => {} };
const settingsDialog = { showModal: vi.fn(), close: vi.fn() };
/** 小窗是 popover 面板：假节点只应答组件真正用到的方法与属性（真浏览器里 showPopover 进 top layer）。 */
const panelNode = {
  open: false,
  offsetWidth: 0,
  style: {} as Record<string, string>,
  matches: (selector: string) => selector === ":popover-open" && panelNode.open,
  showPopover: vi.fn(() => { panelNode.open = true; }),
  hidePopover: vi.fn(() => { panelNode.open = false; }),
  /** 面板内的元素：用于判定 pointerdown 落在面板里（不该收起）。 */
  contains: (target: any) => target === panelInner,
};
const panelInner = { nodeType: 1 };
const chipInner = { nodeType: 1 };
const chipButton = {
  rect: { left: 120, top: 300 },
  getBoundingClientRect() { return chipButton.rect; },
  contains: (target: any) => target === chipInner,
};

type Node = { type: any; props: any };
function walk(node: any, out: Node[] = []): Node[] {
  if (node === null || node === undefined || typeof node === "boolean") return out;
  if (Array.isArray(node)) { for (const child of node) walk(child, out); return out; }
  if (typeof node === "object" && "type" in node) {
    out.push(node as Node);
    walk((node as Node).props?.children, out);
  }
  return out;
}
const byType = (nodes: Node[], type: string) => nodes.filter((n) => n.type === type);
const textOf = (tree: any) => walk(tree).map((n) => n.props?.children)
  .flat(Infinity).filter((c) => typeof c === "string").join("\n");

/** 徽标的可读文本：品牌与余额是两个 span，取整个按钮子树的字符串再归一空白。 */
const toggleText = (tree: any) => textOf(toggleOf(tree)).replace(/\s+/g, " ").trim();

function storeOf(state: ChipSelectionState): ChipStore<ChipSelectionState> {
  return { getSnapshot: () => state, subscribe: () => () => {} };
}

function propsOf(state: ChipSelectionState | null): ChipInjected {
  return { t, settingsScope, model: state === null ? null : storeOf(state) };
}

const DUMATE_SELECTION: ChipSelectionState = { current: { provider: DUMATE_PROVIDER, model: "model-text" } };

/** 每次用例前重建状态槽：settingsDialog / 小窗面板 / 徽标按钮三个 ref 固定为假 DOM 节点，其余由组件自己初始化。 */
function setup() {
  H.clearStates();
  H.states[2] = { current: settingsDialog };
  H.states[3] = { current: panelNode };
  H.states[4] = { current: chipButton };
  panelNode.open = false;
  panelNode.style = {};
  chipButton.rect = { left: 120, top: 300 };
}

function render(props: ChipInjected): Node | null {
  H.reset();
  return DumatePointsChip(props) as unknown as Node | null;
}

const toggleOf = (tree: any) => byType(walk(tree), "button").find((n) => n.props["aria-haspopup"] === "dialog")!;
const gearOf = (tree: any) => byType(walk(tree), "button").find((n) => n.props["aria-label"] === zh.moreSettings)!;
const poolSheetOf = (tree: any) => byType(walk(tree), "div").find((n) => n.props.className === "dm-chip-dialog")!;
const settingsSheetOf = (tree: any) => byType(walk(tree), "dialog")[0]!;

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("hidden branches", () => {
  it("renders nothing without a model store or outside the dumate provider", () => {
    setup();
    expect(render({ t, model: null })).toBeNull();
    expect(render(propsOf({ current: { provider: "deepseek", model: "chat" } }))).toBeNull();
    expect(render(propsOf({ current: null }))).toBeNull();
  });
});

describe("chip button", () => {
  it("shows the brand plus the active balance and carries the sheet styles itself", () => {
    setup();
    const tree = render(propsOf(DUMATE_SELECTION))!;
    const toggle = toggleOf(tree);
    expect(toggleText(tree)).toBe(CHIP_BRAND + " · —");
    expect(toggle.props["aria-label"]).toBe(zh.pointsBalance);
    expect(toggle.props["aria-haspopup"]).toBe("dialog");
    const styles = byType(walk(tree), "style");
    expect(styles).toHaveLength(1);
    expect(styles[0].props.children).toBe(modelStyle);
    expect(poolSheetOf(tree).props.popover).toBe("manual");
    expect(byType(walk(tree), "dialog").map((n) => n.props.className)).toEqual(["dm-dialog"]);
  });
});

const statusPayload = {
  accounts: [
    { id: "a1", uid: "u1", nickname: "Alpha", enabled: true, active: false, lastError: null,
      points: { balance: 7.4, expiring: { amount: 3, expiresAt: "2027-01-01T00:00:00.000Z" }, updatedAt: 1 } },
    { id: "a2", uid: "u2", nickname: "", enabled: false, active: true, lastError: "cookie expired", points: null },
  ],
  activeAccountId: "a2",
  configured: true,
};
const connectPayload = {
  ok: true,
  accounts: [
    { id: "a1", uid: "u1", nickname: "Alpha", enabled: true, active: true, lastError: null,
      points: { balance: 12.6, expiring: { amount: 3, expiresAt: "2027-01-01T00:00:00.000Z" }, updatedAt: 2 } },
    { id: "a2", uid: "u2", nickname: "", enabled: false, active: false, lastError: "cookie expired", points: null },
  ],
  activeAccountId: "a1",
};

describe("account pool sheet", () => {
  it("reads STATUS then refreshes through CONNECT and lists every row", async () => {
    setup();
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      void init;
      if (url === STATUS_ROUTE) return Response.json(statusPayload);
      if (url === CONNECT_ROUTE) return Response.json(connectPayload);
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    const props = propsOf(DUMATE_SELECTION);
    await toggleOf(render(props)).props.onClick();
    expect(request.mock.calls.map(([url]) => url)).toEqual([STATUS_ROUTE, CONNECT_ROUTE]);
    expect(request.mock.calls[0][1]).toMatchObject({
      method: "GET", headers: { accept: "application/json" }, cache: "no-store",
    });
    expect(request.mock.calls[1][1]).toMatchObject({
      method: "POST",
      headers: { "content-type": "application/json", "x-dsh-dumate-write": "1" },
      body: JSON.stringify({ refreshPoints: true }),
    });
    expect(panelNode.showPopover).toHaveBeenCalledOnce();

    const tree = render(props)!;
    const rows = byType(walk(tree), "li");
    expect(rows).toHaveLength(2);
    expect(rows[0].props.className).toContain("dm-chip-row-active");
    expect(rows[1].props.className).toContain("dm-chip-row-disabled");
    const text = textOf(tree);
    expect(toggleText(tree)).toBe(CHIP_BRAND + " · 13");
    // 徽标不再出现「+」：加号改成品牌与余额之间的「·」分隔符。
    expect(toggleText(tree)).not.toContain("+");
    expect(byType(walk(toggleOf(tree)), "span").some((n: any) => n.props.className === "dm-chip-sep")).toBe(true);
    expect(text).toContain("Alpha");
    expect(text).toContain("u2");
    expect(text).toContain(zh.activeAccountLabel);
    expect(text).toContain(zh.accountDisabled);
    expect(text).toContain(zh.accountStatusError);
    expect(text).toContain(zh.pointsExpiring + ": 3 · " + zh.pointsExpires.replace("{time}", "2027-01-01 08:00"));
  });

  it("keeps the STATUS pool when the CONNECT refresh fails", async () => {
    setup();
    const request = vi.fn(async (url: string) => {
      if (url === STATUS_ROUTE) return Response.json(statusPayload);
      throw new Error("offline");
    });
    vi.stubGlobal("fetch", request);
    const props = propsOf(DUMATE_SELECTION);
    await toggleOf(render(props)).props.onClick();
    const tree = render(props)!;
    expect(toggleText(tree)).toBe(CHIP_BRAND + " · —");
    expect(byType(walk(tree), "li")).toHaveLength(2);
    expect(textOf(tree)).toContain(zh.accountStatusError);
  });

  it("degenerates to the empty pool when STATUS is unavailable instead of failing the sheet", async () => {
    setup();
    const request = vi.fn(async (url: string) => {
      if (url === STATUS_ROUTE) return Response.json({ ok: false }, { status: 503 });
      return Response.json({ ok: false, error: "no-account" });
    });
    vi.stubGlobal("fetch", request);
    const props = propsOf(DUMATE_SELECTION);
    await toggleOf(render(props)).props.onClick();
    const tree = render(props)!;
    expect(byType(walk(tree), "li")).toHaveLength(0);
    expect(textOf(tree)).toContain(zh.noAccounts);
    expect(toggleText(tree)).toBe(CHIP_BRAND + " · —");
  });

  it("survives a transport error on open", async () => {
    setup();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const props = propsOf(DUMATE_SELECTION);
    toggleOf(render(props)).props.onClick();
    expect(textOf(render(props))).toContain(zh.noAccounts);
  });
});

describe("gear into the plugin settings", () => {
  it("closes the pool sheet, opens the settings dialog and re-arms openRevision", () => {
    setup();
    const props = propsOf(DUMATE_SELECTION);
    const tree = render(props);
    toggleOf(tree).props.onClick();
    expect(panelNode.open).toBe(true);

    gearOf(poolSheetOf(tree)).props.onClick();
    expect(panelNode.open).toBe(false);
    expect(settingsDialog.showModal).toHaveBeenCalledOnce();

    const first = settingsSheetOf(render(props));
    const card = walk(first).find((n) => n.type === DumateModelCard)!;
    expect(card.props.openRevision).toBe(1);
    expect(card.props.t).toBe(t);
    expect(card.props.settingsScope).toBe(settingsScope);

    const close = byType(walk(first), "button").find((n) => n.props["aria-label"] === zh.closeSettings)!;
    close.props.onClick();
    expect(settingsDialog.close).toHaveBeenCalledOnce();
    gearOf(poolSheetOf(render(props))).props.onClick();
    expect(settingsDialog.showModal).toHaveBeenCalledTimes(2);
    const again = walk(settingsSheetOf(render(props))).find((n) => n.type === DumateModelCard)!;
    expect(again.props.openRevision).toBe(2);
  });
});

describe("anchored pool sheet", () => {
  it("sits just above the chip and stays inside the viewport", () => {
    setup();
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 900 });
    toggleOf(render(propsOf(DUMATE_SELECTION))).props.onClick();
    // 底边 = 视口高 - 徽标顶边 + 8（120px 左对齐；900 - 300 + 8 = 608）。
    expect(panelNode.style.left).toBe("120px");
    expect(panelNode.style.bottom).toBe("608px");
    expect(panelNode.style.right).toBe("auto");
    expect(panelNode.style.top).toBe("auto");

    // 徽标贴到右边缘时向左收进视口（800 - 320 - 8 = 472）。
    setup();
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 900 });
    chipButton.rect = { left: 760, top: 300 };
    toggleOf(render(propsOf(DUMATE_SELECTION))).props.onClick();
    expect(panelNode.style.left).toBe("472px");
  });

  it("keeps only a title, a gear and the rows, and opens once however often it is clicked", () => {
    setup();
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 900 });
    const tree = render(propsOf(DUMATE_SELECTION))!;
    const sheet = poolSheetOf(tree);
    expect(sheet.props.popover).toBe("manual");
    expect(sheet.props.role).toBe("dialog");
    expect(byType(walk(sheet), "button").map((n) => n.props["aria-label"])).toEqual([zh.moreSettings]);
    expect(textOf(sheet)).not.toContain(zh.accountPoolHint);

    toggleOf(tree).props.onClick();
    toggleOf(tree).props.onClick();
    expect(panelNode.showPopover).toHaveBeenCalledOnce();
  });

  it("closes on a press outside the panel or on Escape, and stays open for presses inside", () => {
    setup();
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 900 });
    const listeners = new Map<string, (event: any) => void>();
    vi.stubGlobal("document", {
      addEventListener: (type: string, fn: (event: any) => void) => { listeners.set(type, fn); },
      removeEventListener: (type: string, fn: (event: any) => void) => { if (listeners.get(type) === fn) listeners.delete(type); },
    });
    const tree = render(propsOf(DUMATE_SELECTION))!;
    toggleOf(tree).props.onClick();
    expect([...listeners.keys()]).toEqual(["pointerdown", "keydown"]);

    listeners.get("pointerdown")!({ target: panelInner });
    expect(panelNode.open).toBe(true);

    listeners.get("pointerdown")!({ target: { nodeType: 1 } });
    expect(panelNode.open).toBe(false);
    expect(listeners.size).toBe(0);

    toggleOf(render(propsOf(DUMATE_SELECTION))).props.onClick();
    expect(panelNode.open).toBe(true);
    listeners.get("keydown")!({ key: "Escape" });
    expect(panelNode.open).toBe(false);
  });

  it("toggles shut when the chip itself is pressed while the panel is open", () => {
    setup();
    vi.stubGlobal("window", { innerWidth: 800, innerHeight: 900 });
    const listeners = new Map<string, (event: any) => void>();
    vi.stubGlobal("document", {
      addEventListener: (type: string, fn: (event: any) => void) => { listeners.set(type, fn); },
      removeEventListener: () => {},
    });
    const tree = render(propsOf(DUMATE_SELECTION))!;
    toggleOf(tree).props.onClick();
    expect(panelNode.showPopover).toHaveBeenCalledOnce();

    // pointerdown 先收起面板并压掉紧随的 click：按钮是开关，不是「关了又开」。
    listeners.get("pointerdown")!({ target: chipInner });
    expect(panelNode.open).toBe(false);
    toggleOf(tree).props.onClick();
    expect(panelNode.showPopover).toHaveBeenCalledOnce();
    expect(panelNode.open).toBe(false);

    toggleOf(tree).props.onClick();
    expect(panelNode.showPopover).toHaveBeenCalledTimes(2);
  });
});
const mountPayload = {
  accounts: [
    { id: "a1", uid: "u1", nickname: "Alpha", enabled: true, active: true, lastError: null,
      points: { balance: 8.6, expiring: null, updatedAt: 3 } },
  ],
  activeAccountId: "a1",
  configured: true,
};
// roundPoints(8.6) = 9：徽标与设置页同一取整口径。
const mountedBalance = CHIP_BRAND + " · 9";

describe("balance on mount", () => {
  it("reads STATUS on mount so the active balance shows before the sheet is opened", async () => {
    setup();
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      void init;
      if (url === STATUS_ROUTE) return Response.json(mountPayload);
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    const props = propsOf(DUMATE_SELECTION);

    // 渲染本身不发请求：桩里 effect 由 runEffects 显式执行，等效于真实 React 的提交阶段。
    expect(toggleText(render(props)!)).toBe(CHIP_BRAND + " · —");
    expect(request).not.toHaveBeenCalled();

    H.runEffects();
    await vi.waitFor(() => expect(toggleText(render(props)!)).toBe(mountedBalance));
    expect(request.mock.calls.map(([url]) => url)).toEqual([STATUS_ROUTE]);
  });

  it("keeps the mount read read-only instead of firing CONNECT", async () => {
    setup();
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      void init;
      if (url === STATUS_ROUTE) return Response.json(mountPayload);
      if (url === CONNECT_ROUTE) return Response.json(connectPayload);
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    const props = propsOf(DUMATE_SELECTION);

    render(props);
    H.runEffects();
    await vi.waitFor(() => expect(toggleText(render(props)!)).toBe(mountedBalance));

    expect(request.mock.calls.map(([url]) => url)).not.toContain(CONNECT_ROUTE);
    for (const [, init] of request.mock.calls) {
      expect((init?.headers as Record<string, string>)["x-dsh-dumate-write"]).toBeUndefined();
    }
  });

  it("stays off the network while the chip is hidden", async () => {
    setup();
    const request = vi.fn(async (url: string) => { throw new Error("unexpected route " + url); });
    vi.stubGlobal("fetch", request);

    expect(render(propsOf({ current: { provider: "deepseek", model: "chat" } }))).toBeNull();
    expect(render({ t, model: null })).toBeNull();
    H.runEffects();

    expect(request).not.toHaveBeenCalled();
  });
});

