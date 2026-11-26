/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：设置页 0.3.0云端账号池 tab 结构测试。用极小的 React hooks mock 渲染 DumateModelCard 函数组件：
 *             验证四个 role=tab / 四个 role=tabpanel、账号 tab 的添加账号按钮与 Cookie 回退输入、
 *             调度模式 radio 与活跃账号下拉、能力 tab 的刷新频率下拉、诊断 tab 只读、
 *             模型 tab 的上下文预算为 <select>（> 200K 两档、≤ 200K 固定）。
 *             不启动浏览器、不发真实请求，纯结构断言。
 */
import { describe, it, expect, vi } from "vitest";

const H = vi.hoisted(() => {
  let hookIndex = 0;
  const states: any[] = [];
  const effects: Array<() => void | (() => void)> = [];
  return {
    reset() { hookIndex = 0; effects.length = 0; },
    clearStates() { states.length = 0; },
    states,
    effects,
    useState<T>(initial: T | (() => T)): [T, (value: T | ((prev: T) => T)) => void] {
      const i = hookIndex++;
      if (!(i in states)) states[i] = typeof initial === "function" ? (initial as () => T)() : initial;
      const set = (value: T | ((prev: T) => T)) => {
        states[i] = typeof value === "function" ? (value as (prev: T) => T)(states[i]) : value;
      };
      return [states[i], set];
    },
    useEffect(fn: () => void | (() => void)) { effects.push(fn); },
    useRef<T>(initial: T): { current: T } {
      const i = hookIndex++;
      if (!(i in states)) states[i] = { current: initial };
      return states[i];
    },
    useCallback<T>(fn: T): T { return fn; },
  };
});

vi.mock("react", () => ({
  default: {
    useState: (initial: any) => H.useState(initial),
    useEffect: (fn: any) => H.useEffect(fn),
    useRef: (initial: any) => H.useRef(initial),
    useCallback: (fn: any) => H.useCallback(fn),
  },
}));

vi.mock("react/jsx-dev-runtime", () => ({
  jsxDEV: (type: any, props: any) => ({ type, props }),
  Fragment: Symbol("Fragment"),
}));

vi.mock("react/jsx-runtime", () => ({
  jsx: (type: any, props: any, key?: any) => ({
    type,
    props: { ...(props ?? {}), ...(key !== undefined ? { key } : {}) },
  }),
  jsxs: (type: any, props: any, key?: any) => ({
    type,
    props: { ...(props ?? {}), ...(key !== undefined ? { key } : {}) },
  }),
  Fragment: Symbol("Fragment"),
}));

import { DumateModelCard } from "../src/model-card";
import { zh } from "../src/locale";
import {
  CATALOG_ROUTE, CONNECT_ROUTE, LOGIN_ROUTE, STATUS_ROUTE,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNTS_FIELD, SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD, type CardCopy,
} from "../src/contract";

const t = (key: keyof CardCopy) => zh[key] as string;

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
const byRole = (nodes: Node[], role: string) => nodes.filter((n) => n.props?.role === role);

const model = (id: string, name: string, contextWindow: number): any => ({
  id, name, cli: "", creditMultiplier: 1, contextWindow, maxOutputTokens: 64000,
  reasoningTiers: [], reasoning: "", multimodalFlag: false, rawFieldKeys: [],
});

describe("DumateModelCard cloud account pool tab structure", () => {
  it("renders four tabs and four tabpanels with the expected labels", () => {
    H.clearStates(); H.reset();
    const tree = DumateModelCard({ t });
    const nodes = walk(tree);
    const tabs = byRole(nodes, "tab");
    const panels = byRole(nodes, "tabpanel");
    expect(tabs).toHaveLength(4);
    expect(panels).toHaveLength(4);
    expect(tabs.map((n) => n.props.id)).toEqual([
      "dumate-tab-accounts", "dumate-tab-models", "dumate-tab-capabilities", "dumate-tab-diagnostics",
    ]);
    const texts = nodes.map((n) => n.props?.children).filter((c) => typeof c === "string");
    expect(texts).toContain(zh.tabAccounts);
    expect(texts).toContain(zh.tabModels);
    expect(texts).toContain(zh.tabCapabilities);
    expect(texts).toContain(zh.tabDiagnostics);
  });

  it("shows the add-account button, empty pool hint without a cookie input on the accounts tab", () => {
    H.clearStates(); H.reset();
    const nodes = walk(DumateModelCard({ t }));
    const buttons = byType(nodes, "button").map((n) => n.props?.children);
    expect(buttons).toContain(zh.addAccount);
    expect(byType(nodes, "input").some(n => n.props.type === "password")).toBe(false);
    const allText = nodes
      .map((n) => n.props?.children)
      .flat(Infinity)
      .filter((c) => typeof c === "string")
      .join("\n");
    expect(allText).toContain(zh.noAccounts);
    expect(allText).toContain(zh.scheduleLabel);
    expect(allText).toContain(zh.scheduleManual);
    expect(allText).toContain(zh.scheduleAuto);
  });

  it("renders the account table from the status projection", () => {
    H.clearStates(); H.reset();
    // 状态数组：panel(0)、state(1)、catalog(2)、error(3)、retrying(4)、busy(5)、detecting(6)、configured(7)、accounts(8)…
    H.states[8] = [
      { id: "a", enabled: true, uid: "100", nickname: "云端用户", lastUsedAt: null, lastError: null, active: true, configured: true },
    ];
    const nodes = walk(DumateModelCard({ t }));
    const allText = nodes.map((n) => n.props?.children).flat(Infinity).filter((c) => typeof c === "string").join("\n");
    expect(allText).toContain("云端用户");
    expect(allText).not.toContain("100");
    expect(byType(nodes, "button").map((n) => n.props?.children)).toContain(zh.removeAccount);
  });

  it("uses a select for the active account and radios for schedule mode", () => {
    H.clearStates(); H.reset();
    H.states[8] = [
      { id: "a", enabled: true, uid: "100", nickname: "云端用户", lastUsedAt: null, lastError: null, active: true, configured: true },
      { id: "b", enabled: true, uid: "200", nickname: "另一账号", lastUsedAt: null, lastError: null, active: false, configured: true },
    ];
    const nodes = walk(DumateModelCard({ t }));
    const selects = byType(nodes, "select");
    const activeSelect = selects.find((n) => n.props?.["aria-label"] === zh.activeAccountLabel);
    expect(activeSelect).toBeDefined();
    const options = walk(activeSelect!.props.children).filter((n) => n.type === "option");
    expect(options.map(n => n.props.children)).toEqual(["云端用户", "另一账号"]);
    expect(options.map((n) => n.props.value)).toEqual(["a", "b"]);
    const radios = byType(nodes, "input").filter((n) => n.props?.type === "radio");
    expect(radios.some((n) => n.props.name === "dumate-schedule-mode")).toBe(true);
  });

  it("uses a select for the account refresh rate on the capabilities tab", () => {
    H.clearStates(); H.reset();
    const nodes = walk(DumateModelCard({ t }));
    const selects = byType(nodes, "select");
    const refreshSelect = selects.find((n) => n.props?.["aria-label"] === zh.refreshRateLabel);
    expect(refreshSelect).toBeDefined();
    const options = walk(refreshSelect!.props.children).filter((n) => n.type === "option");
    expect(options.map((n) => n.props.value)).toEqual(["0", "15", "30", "60", "300"]);
  });

  it("keeps diagnostics read-only (no input/select/button)", () => {
    H.clearStates(); H.reset();
    const nodes = walk(DumateModelCard({ t }));
    const diagnostics = nodes.find((n) => n.props?.role === "tabpanel" && n.props?.id === "dumate-panel-diagnostics");
    expect(diagnostics).toBeDefined();
    const content = walk(diagnostics!.props.children);
    expect(byType(content, "input")).toHaveLength(0);
    expect(byType(content, "select")).toHaveLength(0);
    expect(byType(content, "button")).toHaveLength(0);
  });

  it("uses a select for context budgets: two tiers above 200K, fixed below", () => {
    H.clearStates(); H.reset();
    // catalog 是第 3 个 useState（index 2）；预设一个 1M 与一个 128K 模型。
    H.states[2] = {
      provider: "dumate", totalModels: 2, cliModels: 0,
      models: [model("big", "Big", 1000000), model("small", "Small", 128000)],
      discoveredAt: 0,
    };
    const nodes = walk(DumateModelCard({ t }));
    const selects = byType(nodes, "select");
    const budgetSelects = selects.filter((n) => n.props?.["aria-label"] === zh.columnContextBudget);
    expect(budgetSelects).toHaveLength(1);
    const options = walk(budgetSelects[0].props.children).filter((n) => n.type === "option");
    expect(options.map((n) => n.props.value)).toEqual(["200000", "1000000"]);
    const fixedTexts = nodes.map((n) => n.props?.children).filter((c) => typeof c === "string");
    expect(fixedTexts.some((c) => c.includes("128K"))).toBe(true);
  });

  it("starts the login flow through the login route and polls it", async () => {
    H.clearStates(); H.reset();
    const nodes = walk(DumateModelCard({ t }));
    const addButton = byType(nodes, "button").find((n) => n.props?.children === zh.addAccount)!;
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === LOGIN_ROUTE && init?.method === "POST") {
        expect(init.body).toBe(JSON.stringify({ login: true }));
        return Response.json({ ok: true });
      }
      if (url === LOGIN_ROUTE) return Response.json({ ok: true, login: { phase: "success", error: null, account: { id: "a", enabled: true, uid: "100", nickname: "云端用户", lastUsedAt: null, lastError: null, active: true, configured: true } } });
      if (url === CATALOG_ROUTE) return Response.json({ models: [] });
      if (url === STATUS_ROUTE) return Response.json({});
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      await addButton.props.onClick();
      expect(request.mock.calls.some(([url, init]) => url === LOGIN_ROUTE && init?.method === "POST")).toBe(true);
      expect(request.mock.calls.some(([url]) => url === CATALOG_ROUTE)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("hides stale login failure before a new attempt", () => {
    H.clearStates(); H.reset(); H.states[10] = {phase: "failed"};
    expect(byRole(walk(DumateModelCard({t})), "status").map(n => n.props.children)).not.toContain(zh.loginFailed);
  });

  it("saves enabled ids, budgets and refresh rate through the save route", async () => {
    H.clearStates(); H.reset();
    // 预设 catalog 与已保存状态。
    H.states[1] = {
      draft: ["big"], saved: [], budgets: {}, savedBudgets: {}, dirty: true,
    };
    H.states[2] = {
      provider: "dumate", totalModels: 1, cliModels: 0,
      models: [model("big", "Big", 1000000)], discoveredAt: 0,
    };
    const nodes = walk(DumateModelCard({ t }));
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/dsh-connect-dumate/save") {
        const body = JSON.parse(init?.body as string);
        expect(body[ENABLED_MODEL_IDS_FIELD]).toEqual(["big"]);
        expect(body[CONTEXT_BUDGETS_FIELD]).toEqual({});
        expect(body[ACCOUNT_REFRESH_FIELD]).toBe(60);
        expect(init?.headers).toMatchObject({ "x-dsh-dumate-write": "1" });
        return Response.json({ ok: true, value: body });
      }
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      const saveButton = byType(nodes, "button").find((n) => n.props?.children === zh.save)!;
      await saveButton.props.onClick();
    } finally { vi.unstubAllGlobals(); }
  });

  it("sets schedule mode through the connect route", async () => {
    H.clearStates(); H.reset();
    const nodes = walk(DumateModelCard({ t }));
    const autoRadio = byType(nodes, "input").find((n) => n.props?.type === "radio" && n.props["aria-label"] === zh.scheduleAuto)!;
    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === CONNECT_ROUTE) {
        expect(init?.body).toBe(JSON.stringify({ setSchedule: true, [SCHEDULE_MODE_FIELD]: "auto" }));
        return Response.json({ ok: true });
      }
      if (url === CATALOG_ROUTE) return Response.json({ models: [] });
      if (url === STATUS_ROUTE) return Response.json({});
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      const pending = autoRadio.props.onChange({ target: { checked: true } });
      await pending;
      expect(request.mock.calls.some(([url]) => url === CONNECT_ROUTE)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });
});
