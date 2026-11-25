/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：设置页 0.2.4 tab 化的组件结构测试。用极小的 React hooks mock 渲染 DumateModelCard 函数组件：
 *             验证四个 role=tab / 四个 role=tabpanel、账号 tab 的立即检测与占位账号名/积分、
 *             能力 tab 的刷新频率下拉、诊断 tab 只读、模型 tab 的上下文预算为 <select>（> 200K 两档、≤ 200K 固定）。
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
import type { CardCopy } from "../src/contract";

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

describe("DumateModelCard tab structure", () => {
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

  it("shows the account detect button, placeholder name and credits on the accounts tab", () => {
    H.clearStates(); H.reset();
    const nodes = walk(DumateModelCard({ t }));
    const buttons = byType(nodes, "button").map((n) => n.props?.children);
    expect(buttons).toContain(zh.accountDetect);
    const allText = nodes
      .map((n) => n.props?.children)
      .flat(Infinity)
      .filter((c) => typeof c === "string")
      .join("\n");
    expect(allText).toContain("<nickname>");
    expect(allText).toContain(zh.creditsLabel);
    expect(allText).toContain(zh.loginType);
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
    // 128K 模型固定显示，不应出现第二个预算下拉框。
    const fixedTexts = nodes.map((n) => n.props?.children).filter((c) => typeof c === "string");
    expect(fixedTexts.some((c) => c.includes("128K"))).toBe(true);
  });
});
