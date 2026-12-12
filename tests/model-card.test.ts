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
import { en, zh } from "../src/locale";
import {
  CATALOG_ROUTE, CONNECT_ROUTE, DRAW_ROUTE, LOGIN_ROUTE, STATUS_ROUTE, POINTS_PAGE_SIZE,
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNTS_FIELD, SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD, AUTO_MODEL_FIELD, type CardCopy,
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
    expect(tabs.map(n => n.props.tabIndex)).toEqual([0, -1, -1, -1]);
    const focus = vi.fn();
    tabs[0].props.onKeyDown({ key: "End", preventDefault: vi.fn(), currentTarget: {
      closest: () => ({ querySelectorAll: () => [{}, {}, {}, {focus}] }),
    } });
    expect(focus).toHaveBeenCalledOnce();
    H.reset();
    expect(byRole(walk(DumateModelCard({t})), "tab").map(n => n.props["aria-selected"])).toEqual([false, false, false, true]);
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


  const accountsFixture = [
    { id: "a/b?", nickname: "Alpha", enabled: true },
    { id: "b", nickname: "Beta", enabled: true, autoCheckIn: true, autoDraw: true },
  ];
  function renderAccounts() {
    H.reset();
    return walk(DumateModelCard({ t }));
  }
  function setupAccounts() {
    H.clearStates();
    H.states[8] = accountsFixture;
    return renderAccounts();
  }
  function pointsButton(nodes: Node[], index: number) {
    return byType(nodes, "button").filter(n => [zh.viewPoints, zh.refreshPoints].includes(n.props.children))[index];
  }
  function pointsContent() {
    const section = renderAccounts().find(n => n.type === "section" && n.props["aria-label"] === zh.pointsRecords)!;
    const nodes = walk(section);
    const contents = nodes.flatMap(n => [n.props.children].flat().filter(c => typeof c === "string" || typeof c === "number"));
    const activeTab = nodes.find(n => n.props?.role === "tab" && n.props["aria-selected"] === true)?.props.children;
    const records = nodes.find(n => n.props?.className === "dm-points-scroll");
    return contents.concat(activeTab === zh.pointsRecordUsage ? [zh.pointsRecordUsage] : [],
      records ? walk(records).flatMap(n => [n.props.children].flat().filter(c => typeof c === "string" || typeof c === "number")) : []);
  }

  it("shows manual draw results only on the requested account and yields to refreshed draw history", async () => {
    const nodes = setupAccounts();
    const request = vi.fn(async (url: string) => {
      if (url === DRAW_ROUTE) return Response.json({ ok: true, draw: { kind: "points", points: 0 } });
      // 「从 DuMate 刷新」成功后宿主回 refreshed:true，卡片再整轮重取目录与账号投影。
      if (url === CATALOG_ROUTE) return Response.json({ refreshed: true, models: [] });
      if (url === STATUS_ROUTE) return Response.json({ [ACCOUNTS_FIELD]: accountsFixture.map((account, i) => ({
        ...account, lastDraw: i ? { kind: "prize", name: "Mug" } : { kind: "points", points: 12 },
      })) });
      throw new Error("unexpected route");
    });
    const statuses = (nickname: string) => {
      const group = byRole(renderAccounts(), "group").find(n => n.props["aria-label"] === nickname)!;
      return byRole(walk(group), "status").map(n => n.props.children);
    };
    vi.stubGlobal("fetch", request);
    try {
      await byType(nodes, "button").filter(n => n.props.children === zh.drawNow)[0].props.onClick();
      expect(request).toHaveBeenCalledWith(DRAW_ROUTE, expect.objectContaining({ method: "POST",
        body: JSON.stringify({ id: "a/b?" }) }));
      expect(statuses("Alpha")).toContain("最近抽奖：抽到 0 积分");
      expect(statuses("Beta")).toEqual([]);
      byType(nodes, "button").find(n => n.props.children === zh.refresh)!.props.onClick();
      await vi.waitFor(() => expect(statuses("Alpha")).toContain("最近抽奖：抽到 12 积分"));
      expect(statuses("Alpha")).not.toContain("最近抽奖：抽到 0 积分");
      expect(statuses("Beta")).toContain(zh.drawPrize + "Mug");
    } finally { vi.unstubAllGlobals(); }
  });

  it("refreshes the catalogue from DuMate through a guarded POST and reloads on success", async () => {
    const nodes = setupAccounts();
    const cloudModel = model("glm-5", "GLM-5", 1000000);
    const request = vi.fn(async (url: string) => {
      // POST 是「从 DuMate 刷新」，GET 是随后的整轮目录重取；两者都要回云端目录。
      if (url === CATALOG_ROUTE) return Response.json({ refreshed: true, source: "cloud", totalModels: 1, cliModels: 0, models: [cloudModel] });
      if (url === STATUS_ROUTE) return Response.json({ [ACCOUNTS_FIELD]: accountsFixture });
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      await byType(nodes, "button").find(n => n.props.children === zh.refresh)!.props.onClick();
      expect(request).toHaveBeenCalledWith(CATALOG_ROUTE, expect.objectContaining({
        method: "POST", headers: expect.objectContaining({ "x-dsh-dumate-write": "1" }),
        body: JSON.stringify({ refreshCatalog: true }),
      }));
      // 成功后重新拉 STATUS，并展示云端实时目录里的模型。
      await vi.waitFor(() => {
        const text = walk(renderAccounts()).flatMap(n => [n.props.children].flat(Infinity).filter(c => typeof c === "string")).join("");
        expect(text).toContain("glm-5");
      });
      expect(request.mock.calls.some(([url]) => url === STATUS_ROUTE)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("reports a failed DuMate refresh instead of pretending the catalog changed", async () => {
    const nodes = setupAccounts();
    const request = vi.fn(async (url: string) => {
      if (url === CATALOG_ROUTE) return Response.json({ refreshed: false, models: [] });
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      await byType(nodes, "button").find(n => n.props.children === zh.refresh)!.props.onClick();
      // 失败通过头部状态行如实显示，不伪装成已刷新。
      await vi.waitFor(() => {
        const text = walk(renderAccounts()).flatMap(n => [n.props.children].flat(Infinity).filter(c => typeof c === "string"));
        expect(text).toContain(zh.refreshCatalogFailed);
      });
      expect(request.mock.calls.some(([url]) => url === STATUS_ROUTE)).toBe(false);
    } finally { vi.unstubAllGlobals(); }
  });

  it("flags an expired session on the account row and offers a re-login action", async () => {
    H.clearStates(); H.reset();
    H.states[8] = [{ ...accountsFixture[0], lastError: "session-expired" }];
    const nodes = walk(DumateModelCard({ t }));
    const group = byRole(nodes, "group").find(n => n.props["aria-label"] === "Alpha")!;
    const alerts = byRole(walk(group), "alert").map(n => n.props.children);
    expect(alerts.join("")).toContain(zh.sessionExpired);
    const relogin = byType(walk(group), "button").find(n => n.props.children === zh.relogin);
    expect(relogin).toBeDefined();

    const request = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === LOGIN_ROUTE && init?.method === "POST") return Response.json({ ok: true });
      if (url === LOGIN_ROUTE) return Response.json({ ok: true, login: { phase: "success", error: null, account: null } });
      if (url === CATALOG_ROUTE) return Response.json({ models: [] });
      if (url === STATUS_ROUTE) return Response.json({});
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      await relogin!.props.onClick();
      expect(request.mock.calls.some(call => call[0] === LOGIN_ROUTE && call[1]?.method === "POST")).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it("does not claim a session expiry for other account errors", () => {
    H.clearStates(); H.reset();
    H.states[8] = [{ ...accountsFixture[0], lastError: "token-exchange-failed" }];
    const group = byRole(walk(DumateModelCard({ t })), "group").find(n => n.props["aria-label"] === "Alpha")!;
    const texts = walk(group).flatMap(n => [n.props.children].flat(Infinity).filter(c => typeof c === "string"));
    expect(texts).toContain(zh.accountStatusError);
    expect(texts.join("")).not.toContain(zh.sessionExpired);
    expect(byType(walk(group), "button").some(n => n.props.children === zh.relogin)).toBe(false);
  });

  it("keeps the check-in button independent from the draw button", async () => {
    const nodes = setupAccounts();
    const request = vi.fn().mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", request);
    try {
      await byType(nodes, "button").filter(n => n.props.children === zh.checkInNow)[0].props.onClick();
      expect(request).toHaveBeenCalledExactlyOnceWith(CONNECT_ROUTE, expect.objectContaining({ method: "POST",
        body: JSON.stringify({ checkInNow: true, id: "a/b?" }) }));
      expect(byType(nodes, "button").map(n => n.props.children)).toContain(zh.drawNow);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([
    [zh, ["重新登录", "添加账号", "立即抽奖"], ["稍后", "立即抽奖"], ["是否已消耗", "当天不会自动重抽", "官方页面"]],
    [en, ["fresh login", "Add account", "Draw now"], ["Draw now", "retry later"], ["whether a draw chance was used", "not retry automatically today", "official page"]],
  ] as const)("shows account-specific recovery instructions in each locale", (copy, login, later, uncertain) => {
    H.clearStates(); H.reset();
    H.states[8] = ["loginRequired", "statusUnavailable", "unconfirmed"].map(kind => ({
      id: kind, nickname: kind, enabled: true, lastDraw: { kind },
    }));
    const groups = byRole(walk(DumateModelCard({ t: key => copy[key] })), "group");
    for (const [kind, phrases] of [["loginRequired", login], ["statusUnavailable", later], ["unconfirmed", uncertain]] as const) {
      const group = groups.find(n => n.props["aria-label"] === kind)!;
      const [status] = byRole(walk(group), "status");
      for (const phrase of phrases) expect(status.props.children).toContain(phrase);
    }
  });

  it("distinguishes skipped draws from unconfirmed results in the public projection", () => {
    H.clearStates();
    H.states[8] = accountsFixture.map((a, i) => ({ ...a, lastDraw: { kind: i ? "unconfirmed" : "skipped" } }));
    const groups = byRole(renderAccounts(), "group").filter(n => ["Alpha", "Beta"].includes(n.props["aria-label"]));
    expect(groups.map(group => byRole(walk(group), "status").map(n => n.props.children))).toEqual([[zh.drawSkipped], [zh.drawUnconfirmed]]);
  });

  it("saves the chosen account's opt-in only on success and identifies a failed save", async () => {
    const boxes = (nodes: Node[]) => byType(nodes, "input").filter(n => n.props["aria-label"]?.startsWith(zh.autoCheckIn));
    const initial = boxes(setupAccounts());
    expect(initial.map(n => n.props.checked)).toEqual([false, true]);
    const request = vi.fn().mockResolvedValueOnce(Response.json({ ok: false })).mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal("fetch", request);
    try {
      await initial[0].props.onChange({ target: { checked: true } });
      const failed = renderAccounts();
      expect(byRole(failed, "alert").map(n => n.props.children)).toContain(zh.autoSaveFailed);
      expect(boxes(failed).map(n => n.props.checked)).toEqual([false, true]);
      await boxes(failed)[0].props.onChange({ target: { checked: true } });
      expect(request).toHaveBeenCalledWith(CONNECT_ROUTE, expect.objectContaining({ method: "POST",
        headers: expect.objectContaining({ "x-dsh-dumate-write": "1" }), body: JSON.stringify({ setAutoCheckIn: true, id: "a/b?", enabled: true }) }));
      expect(boxes(renderAccounts()).map(n => n.props.checked)).toEqual([true, true]);
      expect(byRole(renderAccounts(), "alert")).toHaveLength(0);
    } finally { vi.unstubAllGlobals(); }
  });

  it("saves the account's autoDraw opt-in independently from autoCheckIn", async () => {
    const boxes = (nodes: Node[]) => byType(nodes, "input").filter(n => n.props["aria-label"]?.startsWith(zh.autoDraw));
    const initial = boxes(setupAccounts());
    expect(initial.map(n => n.props.checked)).toEqual([false, true]);
    const request = vi.fn().mockResolvedValue(Response.json({ ok: true }));
    vi.stubGlobal("fetch", request);
    try {
      await initial[0].props.onChange({ target: { checked: true } });
      expect(request).toHaveBeenCalledWith(CONNECT_ROUTE, expect.objectContaining({ method: "POST",
        headers: expect.objectContaining({ "x-dsh-dumate-write": "1" }), body: JSON.stringify({ setAutoDraw: true, id: "a/b?", enabled: true }) }));
      expect(boxes(renderAccounts()).map(n => n.props.checked)).toEqual([true, true]);
      // autoCheckIn 勾选框不受影响。
      expect(byType(renderAccounts(), "input").filter(n => n.props["aria-label"]?.startsWith(zh.autoCheckIn)).map(n => n.props.checked)).toEqual([false, true]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("shows the persisted points snapshot rounded to whole points before any query", () => {
    H.clearStates();
    H.states[8] = [
      { ...accountsFixture[0], points: { balance: 31.5, expiring: { amount: 6, expiresAt: "2026-01-03T00:00:00.000Z" }, updatedAt: 1 } },
      accountsFixture[1],
    ];
    const group = byRole(renderAccounts(), "group").find(n => n.props["aria-label"] === "Alpha")!;
    const text = walk(group).flatMap(n => [n.props.children].flat(Infinity).filter(c => typeof c === "string" || typeof c === "number"));
    expect(text).toContain(32);
    expect(text).toContain(zh.pointsExpiring + ": 6 · " + zh.pointsExpires.replace("{time}", "2026-01-03 08:00"));
  });

  it("keeps points bound to the latest account and refresh; distinguishes zero, empty, unknown and failure", async () => {
    const nodes = setupAccounts();
    let finish!: (response: Response) => void;
    const request = vi.fn().mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(Response.json({ ok: true, balance: 0, records: [] }))
      .mockResolvedValueOnce(Response.json({ ok: true, balance: null, records: null }))
      .mockResolvedValueOnce(Response.json({ ok: true, balance: 5, expiring: { amount: 2.5, expiresAt: "2026-01-03T00:00:00.000Z" }, records: [
        { time: "2026-01-01", description: "free_grant", amount: 5, kind: "charge", expiresAt: "2026-01-02" },
        { time: "2025-12-31", description: "point_clear", amount: -2, kind: "charge" },
        { time: "2025-12-30", description: "reward", amount: 3, kind: "charge" },
      ] }))
      .mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", request);
    try {
      const stale = pointsButton(nodes, 0).props.onClick();
      const [requestUrl, requestInit] = request.mock.calls[0]!;
      const pointsUrl = new URL(String(requestUrl), "http://localhost");
      expect(pointsUrl.pathname).toBe("/api/dsh-connect-dumate/points");
      expect(pointsUrl.searchParams.get("accountId")).toBe("a/b?");
      expect(pointsUrl.searchParams.get("page")).toBe("1");
      expect(pointsUrl.searchParams.get("limit")).toBe(String(POINTS_PAGE_SIZE));
      expect(pointsUrl.searchParams.get("from")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(pointsUrl.searchParams.get("to")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(requestInit).toEqual(expect.objectContaining({ method: "GET" }));
      expect(pointsContent()).toContain(zh.pointsLoading);
      await pointsButton(renderAccounts(), 1).props.onClick();
      finish(Response.json({ ok: true, balance: 100, records: null }));
      await stale;
      expect(pointsContent()).toEqual(expect.arrayContaining(["Beta", 0, zh.pointsEmpty]));
      expect(pointsContent()).not.toContain(100);
      const refresh = () => byType(renderAccounts(), "button").find(n => n.props.children === zh.refreshPoints)!.props.onClick();
      await refresh();
      expect(pointsContent()).toContain(zh.pointsUnknown);
      await refresh();
      expect(pointsContent()).toEqual(expect.arrayContaining([5, "2026-01-01 08:00", zh.pointsGrantFree, zh.pointsGrantClear, zh.pointsGrantReward, zh.pointsExpires.replace("{time}", "2026-01-02 08:00"), -2]));
      await refresh();
      expect(pointsContent()).toContain(zh.pointsFailed);
      expect(pointsContent()).toContain(5);
      expect(pointsContent()).toContain(zh.pointsExpiring + ": 3 · " + zh.pointsExpires.replace("{time}", "2026-01-03 08:00"));
    } finally { vi.unstubAllGlobals(); }
  });

  /** 依次执行本次渲染注册的 effect：模拟 React 挂载后的副作用。 */
  async function runEffects() {
    for (const effect of [...H.effects]) await effect();
  }
  const accountText = (nickname: string) => walk(
    byRole(renderAccounts(), "group").find(n => n.props["aria-label"] === nickname)!,
  ).flatMap(n => [n.props.children].flat(Infinity).filter(c => typeof c === "string" || typeof c === "number"));

  it("asks the host for fresh points on open and merges the rounded projection back", async () => {
    H.clearStates(); H.reset();
    H.states[8] = [{ ...accountsFixture[0], points: { balance: 8, expiring: null, updatedAt: 1 } }];
    walk(DumateModelCard({ t, openRevision: 1 }));
    // 宿主在刷新后返回的公开投影；STATUS 也回同一份，避免首次 load 覆盖。
    const projection = { [ACCOUNTS_FIELD]: [
      { ...accountsFixture[0], points: { balance: 24.5, expiring: { amount: 6.4, expiresAt: "2026-01-03T00:00:00.000Z" }, updatedAt: 2 } },
    ] };
    const request = vi.fn(async (url: string) => {
      if (url === CONNECT_ROUTE) return Response.json({ ok: true, ...projection });
      if (url === CATALOG_ROUTE) return Response.json({ models: [] });
      if (url === STATUS_ROUTE) return Response.json(projection);
      throw new Error("unexpected route");
    });
    vi.stubGlobal("fetch", request);
    try {
      await runEffects();
      // 打开设置页即主动重查，而不是只信上一次的落盘快照。
      expect(request).toHaveBeenCalledWith(CONNECT_ROUTE, expect.objectContaining({
        method: "POST", headers: expect.objectContaining({ "x-dsh-dumate-write": "1" }),
        body: JSON.stringify({ refreshPoints: true }),
      }));
      await vi.waitFor(() => {
        expect(accountText("Alpha")).toContain(25);
        expect(accountText("Alpha")).toContain(zh.pointsExpiring + ": 6 · " + zh.pointsExpires.replace("{time}", "2026-01-03 08:00"));
      });
    } finally { vi.unstubAllGlobals(); }
  });

  it("ignores a slow earlier STATUS reply so the fresh on-open value wins", async () => {
    H.clearStates(); H.reset();
    H.states[8] = [{ ...accountsFixture[0], points: { balance: 8, expiring: null, updatedAt: 1 } }];
    // 预置一份未保存的模型草稿：重查响应只带账号投影，绝不能把草稿清空。
    H.states[1] = {
      draft: ["big"], saved: [], budgets: {}, savedBudgets: {},
      autoLevels: { text: "L2", mm: "L0" }, savedAutoLevels: { text: "L0", mm: "L0" }, dirty: true,
    };
    H.states[12] = 15;
    walk(DumateModelCard({ t, openRevision: 1 }));
    let releaseStale!: () => void;
    // 首轮 STATUS 是完整的：既有旧账号投影，也带已保存设置（草稿脏，故应被保留）。
    const staleStatus = new Promise<Response>(resolve => { releaseStale = () => resolve(Response.json({
      [ACCOUNTS_FIELD]: [{ ...accountsFixture[0], points: { balance: 8, expiring: null, updatedAt: 1 } }],
      [ENABLED_MODEL_IDS_FIELD]: [], [CONTEXT_BUDGETS_FIELD]: {}, [ACCOUNT_REFRESH_FIELD]: 60,
    })); });
    let firstStatus = true;
    const fresh = { ...accountsFixture[0], points: { balance: 99, expiring: null, updatedAt: 3 } };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      // 目录里仍有草稿选中的模型，故「草稿被清空」只能是重查回执被当成整 STATUS 用了。
      if (url === CATALOG_ROUTE) return Response.json({ models: [model("big", "Big", 1000000)] });
      if (url === STATUS_ROUTE) {
        if (firstStatus) { firstStatus = false; return staleStatus; }
        return Response.json({ [ACCOUNTS_FIELD]: [fresh] });
      }
      if (url === CONNECT_ROUTE) return Response.json({ ok: true, [ACCOUNTS_FIELD]: [fresh] });
      throw new Error("unexpected route");
    }));
    try {
      await runEffects();
      // 首次 load 的 STATUS 还没回来，重查结果先落；随后旧响应到达也不得覆盖。
      await vi.waitFor(() => expect(accountText("Alpha")).toContain(99));
      releaseStale();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(accountText("Alpha")).toContain(99);
      // 重查响应只合账号投影：模型草稿与草稿中的刷新频率都不被清空。
      expect(H.states[1].draft).toEqual(["big"]);
      expect(byType(renderAccounts(), "select").find(n => n.props?.["aria-label"] === zh.refreshRateLabel)!.props.value).toBe("15");
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps the cached points when the on-open refresh fails", async () => {
    H.clearStates(); H.reset();
    H.states[8] = [{ ...accountsFixture[0], points: { balance: 8, expiring: null, updatedAt: 1 } }];
    walk(DumateModelCard({ t, openRevision: 1 }));
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === CATALOG_ROUTE) return Response.json({ models: [] });
      if (url === STATUS_ROUTE) return Response.json({});
      throw new Error("offline");
    }));
    try {
      await runEffects();
      expect(accountText("Alpha")).toContain(8);
      expect(byRole(renderAccounts(), "alert")).toHaveLength(0);
    } finally { vi.unstubAllGlobals(); }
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

  it("names the model source and the time the cloud catalogue was last fetched", () => {
    H.clearStates(); H.reset();
    H.states[2] = {
      provider: "dumate", totalModels: 2, cliModels: 0, discoveredAt: Date.UTC(2026, 11, 12, 2, 20),
      models: [model("a", "A", 128000), model("b", "B", 128000)], source: "cloud",
    };
    const nodes = walk(DumateModelCard({ t }));
    const row = nodes.find(n => n.props?.["aria-label"] === zh.diagSource)!;
    const text = [row.props.children].flat(Infinity).filter(c => typeof c === "string" || typeof c === "number").join("");
    expect(text).toContain(zh.diagSource);
    expect(text).toContain(zh.diagSourceCloud);
    // 更新时间按本地时区到分钟；TZ 在 vitest.config.ts 固定为 Asia/Shanghai。
    expect(text).toContain(zh.diagSourceUpdated.replace("{time}", "2026-12-12 10:20"));
  });

  it("shows the fallback source without pretending the catalogue came from the cloud", () => {
    H.clearStates(); H.reset();
    H.states[2] = { provider: "dumate", totalModels: 1, cliModels: 0, discoveredAt: 0, models: [model("m", "M", 128000)], source: "fallback" };
    const nodes = walk(DumateModelCard({ t }));
    const row = nodes.find(n => n.props?.["aria-label"] === zh.diagSource)!;
    const text = [row.props.children].flat(Infinity).filter(c => typeof c === "string" || typeof c === "number").join("");
    expect(text).toContain(zh.diagSourceFallback);
    expect(text).not.toContain(zh.diagSourceCloud);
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
      expect(request.mock.calls.some(call => call[0] === LOGIN_ROUTE && call[1]?.method === "POST")).toBe(true);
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
      draft: ["big"], saved: [], budgets: {}, savedBudgets: {},
      autoLevels: { text: "L2", mm: "L0" }, savedAutoLevels: { text: "L0", mm: "L0" }, dirty: true,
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
        expect(body[AUTO_MODEL_FIELD]).toEqual({ text: "L2", mm: "L0" });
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

describe("auto model panel", () => {
  /** 两个合成条目 + 六个真实子项，模拟真实目录。 */
  function catalogWithAuto() {
    const children = ["text", "mm"].flatMap((track) => ["L0", "L1", "L2"].map((level) => ({
      ...model("dm-auto-model/" + track + "." + level, "Auto " + track + level, 1000000),
      auto: { track, level }, autoGroup: null,
    })));
    return {
      provider: "dumate", totalModels: 8, cliModels: 0, discoveredAt: 0,
      models: [
        { ...model("dm-auto-model/text", "自动 · 文本", 1000000), auto: null, autoGroup: "text",
          reasoningTiers: ["L0", "L1", "L2"], reasoning: true, multimodalFlag: false },
        { ...model("dm-auto-model/mm", "自动 · 多模态", 1000000), auto: null, autoGroup: "mm",
          reasoningTiers: ["L0"], reasoning: false, multimodalFlag: true },
        ...children,
      ],
    };
  }

  it("renders one row per channel and only the tiers that channel really has", () => {
    H.clearStates(); H.reset();
    H.states[2] = catalogWithAuto();
    const nodes = walk(DumateModelCard({ t }));
    const section = nodes.find((n) => n.props?.className?.includes("dm-auto-model"))!;
    const blocks = walk(section.props.children).filter((n) => n.props?.className === "dm-auto-track");
    expect(blocks).toHaveLength(2);
    const heads = blocks.map((b) => walk(b.props.children).find((n) => n.props?.className === "dm-auto-track-head")!);
    expect(heads.map((h) => walk(h.props.children).find((n) => n.type === "code")!.props.children))
      .toEqual(["dm-auto-model/text", "dm-auto-model/mm"]);
    // 文本三档 + 多模态单档（不画档位按钮，只给说明）。
    const textButtons = walk(blocks[0].props.children).filter((n) => n.props?.className?.includes("dm-auto-option"));
    const label = (parts: unknown[]): string => parts.flat(Infinity).filter((p) => p !== "").join("");
    expect(textButtons.map((n) => label(n.props.children))).toEqual([
      "Standard", "Turbo · " + zh.autoVip, "Ultra · " + zh.autoVip,
    ]);
    const mmButtons = walk(blocks[1].props.children).filter((n) => n.props?.className?.includes("dm-auto-option"));
    expect(mmButtons).toHaveLength(0);
    expect(walk(blocks[1].props.children).some((n) => n.props?.children === zh.autoFixedLevel)).toBe(true);
  });

  it("does not render the panel when the catalog has no auto entry", () => {
    H.clearStates(); H.reset();
    H.states[2] = { provider: "dumate", totalModels: 1, cliModels: 0, models: [model("m", "M", 128000)], discoveredAt: 0 };
    const nodes = walk(DumateModelCard({ t }));
    expect(nodes.some((n) => n.props?.className?.includes("dm-auto-model"))).toBe(false);
  });
});
