/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的宿主装配单测：用假宿主验证四条路由、归属头、账号池写操作、凭据隔离、缓存目录首刻可见、
 *             启用清单与逐模型上下文预算的保存回读及发现目录换算；不引用上游源码。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { apply, Config, name, inject } from "../src/index";
import {
  PLUGIN_ID, CORDIS_ROW_ID, DUMATE_PROVIDER, CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, DRAW_ROUTE, LOGIN_ROUTE, POINTS_ROUTE,
  CLOUD_GATEWAY_BASE_URL, CLOUD_MODEL, ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNTS_FIELD, SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD, DEFAULT_ACCOUNT_REFRESH,
} from "../src/contract";
import { readPoints, readPointsSummary, checkIn, draw } from "../src/points-api";
vi.mock("../src/points-api", () => ({
  POINTS_PAGE_SIZE: 20, readPoints: vi.fn(), readPointsSummary: vi.fn(),
  checkIn: vi.fn(async () => {}), draw: vi.fn(async () => ({ kind: "skipped" })),
}));
import { createLoginManager } from "../src/login-service";
vi.mock("../src/login-service", async importOriginal => ({
  ...await importOriginal<typeof import("../src/login-service")>(),
  createLoginManager: vi.fn(), hasDisplay: () => true,
}));
import { readStoredSettings, writeStoredSettings } from "../src/settings-store";

const cachedModel = (id: string, name: string): any => ({ id, name });
/** 不启动真实 HTTP 服务：直接拿到注册到 webServer 的 handler，用最小 req/res 桩调用。 */
function harness() {
  const routes = new Map<string, (req: any, res: any) => void | Promise<void>>();
  const releases: string[] = [];
  const effects: (() => void)[] = [];
  const replaceCalls: string[][] = [];
  let discover: ((request: { provider?: string }) => Promise<readonly unknown[]>) | undefined;
  let adapter: any;
  const namespaces: string[] = [];
  const ctx: any = {
    llm: {
      registerAdapter: (_providers: string[], candidate: unknown) => {
        adapter = candidate;
        const release: any = () => { releases.push("adapter"); };
        release.replace = (next: string[]) => { replaceCalls.push(next); };
        return release;
      },
      registerConfigurableProviders: (entries: readonly any[]) => {
        namespaces.push(entries[0].settingsNs);
        expect(entries[0]).toMatchObject({
          provider: DUMATE_PROVIDER, settingsPath: [], declared: false,
        });
        return () => { releases.push("directory"); };
      },
      registerModelDiscovery: (ns: string, fn: any) => {
        namespaces.push(ns);
        discover = fn;
        return () => { releases.push("discovery"); };
      },
    },
    webServer: {
      register: (route: any) => {
        routes.set(route.path, route.handler);
        return () => { releases.push(route.path); };
      },
    },
    effect: (fn: () => () => void) => { effects.push(fn()); return undefined; },
    inject: (_deps: string[], callback: (c: any) => void) => { callback(ctx); return undefined; },
    on: () => undefined,
    // 故意与插件 id 不同：宿主装配不得从 Loader 条目 id 派生 settingsNs。
    fiber: { entry: { options: { id: "dsh-connect-workbuddy" } } },
    logger: { error: vi.fn(), warn: vi.fn() },
  };
  return { ctx, routes, releases, effects, namespaces, replaceCalls, getAdapter: () => adapter, getDiscover: () => discover };
}

function response() {
  const out: any = { statusCode: 0, headers: {}, body: "" };
  out.writeHead = (status: number, headers: Record<string, unknown>) => {
    out.statusCode = status;
    out.headers = headers;
  };
  out.end = (body?: string) => { out.body = body ?? ""; };
  out.json = () => JSON.parse(out.body);
  return out;
}

const LOOPBACK = { host: "127.0.0.1:64228" };
function request(method: string, extra: Record<string, string> = {}, body?: unknown): any {
  return {
    method,
    headers: { ...LOOPBACK, ...extra },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body));
    },
  };
}

let tempDir: string;
let settingsFile: string;
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
let fetchImpl: ReturnType<typeof vi.fn>;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "dumate-index-"));
  settingsFile = join(tempDir, "settings.json");
  fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => ({ result: { token: "cloud-token", expired_at: Date.now() + 3600_000 } }),
    body: null,
  }) as unknown as Response);
  globalThis.fetch = fetchImpl as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = { ...originalEnv };
});

const WEB_HOST = "https://dumate.baidu.com";
const WEB_TOKEN_ROUTE = WEB_HOST + "/api/dumate/app/token/get";
const WEB_USER_ROUTE = WEB_HOST + "/api/dumate/user/info";
const cookieText = "BDUSS=fixture-bduss;STOKEN=st";

describe("points routes", () => {
  const fixture = { consoleCookieVerified: true as const, id: "fixture", enabled: true, cookie: cookieText, createdAt: 1, lastUsedAt: null };
  const write = { "x-dsh-dumate-write": "1" };
  beforeEach(() => vi.clearAllMocks());
  it("guards reads, rejects missing/unknown/ambiguous ids and refreshes every valid GET", async () => {
    writeStoredSettings({ accounts: [fixture] }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const get = async (url: string, headers = {}, method = "GET") => {
      const res = response();
      await h.routes.get(POINTS_ROUTE)!({ ...request(method, headers), url }, res);
      return res;
    };
    const url = POINTS_ROUTE + "?accountId=fixture";
    expect((await get(url, { origin: "https://untrusted.example" })).statusCode).toBe(403);
    expect((await get(url, {}, "POST")).statusCode).toBe(405);
    for (const invalid of [POINTS_ROUTE, url + "x", url + "&accountId=fixture"]) expect((await get(invalid)).statusCode).toBe(400);
    expect(readPoints).not.toHaveBeenCalled();
    vi.mocked(readPoints).mockResolvedValueOnce({ balance: 0, expiring: null, records: [], total: 0 });
    expect((await get(url + "&from=2026-12-01&to=2026-12-08&page=2&limit=20")).json()).toEqual({ ok: true, balance: 0, expiring: null, records: [], total: 0 });
    const expiring = { amount: 449.61, expiresAt: "2026-12-08T15:59:59.000Z" };
    vi.mocked(readPoints).mockResolvedValueOnce({ balance: 0, expiring, records: [], total: 0 }).mockResolvedValueOnce({ balance: 7, expiring: null, records: null, total: null });
    expect(readPoints).toHaveBeenCalledWith(expect.objectContaining({ id: "fixture" }), { from: "2026-12-01", to: "2026-12-08", page: 2, limit: 20 });
    expect((await get(url)).json()).toEqual({ ok: true, balance: 0, expiring, records: [], total: 0 });
    expect((await get(url)).json()).toEqual({ ok: true, balance: 7, expiring: null, records: null, total: null });
    expect(checkIn).not.toHaveBeenCalled();
    h.effects.forEach(release => release());
  });

  it("persists a points snapshot and serves it from the cache after restart", async () => {
    writeStoredSettings({ accounts: [fixture] }, settingsFile);
    const expiring = { amount: 12.5, expiresAt: "2026-12-08T15:59:59.000Z" };
    vi.mocked(readPoints).mockResolvedValueOnce({ balance: 42.5, expiring, records: [], total: 0 });
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const res = response();
    await h.routes.get(POINTS_ROUTE)!({ ...request("GET"), url: POINTS_ROUTE + "?accountId=fixture" }, res);
    expect(res.statusCode).toBe(200);
    const cachePath = settingsFile + ".points.json";
    // 落盘即取整：42.5 → 43、12.5 → 13，磁盘与展示同口径。
    expect(JSON.parse(readFileSync(cachePath, "utf8"))).toEqual({
      fixture: { balance: 43, expiring: { amount: 13, expiresAt: expiring.expiresAt }, updatedAt: expect.any(Number) },
    });
    h.effects.forEach(release => release());

    const restarted = harness();
    apply(restarted.ctx, {}, { settingsFile });
    const status = response();
    await restarted.routes.get(STATUS_ROUTE)!(request("GET"), status);
    // 读回落盘快照时归一到整数展示口径：42.5 → 43、12.5 → 13。
    expect(status.json()[ACCOUNTS_FIELD][0].points).toEqual({
      balance: 43, expiring: { amount: 13, expiresAt: expiring.expiresAt }, updatedAt: expect.any(Number),
    });
    restarted.effects.forEach(release => release());
  });

  it("refreshes cached points on the configured account refresh interval", async () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      writeStoredSettings({ accounts: [fixture], accountRefreshSeconds: 15 }, settingsFile);
      vi.mocked(readPointsSummary).mockResolvedValue({ balance: 77, expiring: null });
      apply(h.ctx, {}, { settingsFile });
      expect(readPointsSummary).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(15_000);
      expect(readPointsSummary).toHaveBeenCalledWith(expect.objectContaining({ id: "fixture" }));
      const cache = JSON.parse(readFileSync(settingsFile + ".points.json", "utf8"));
      expect(cache.fixture).toMatchObject({ balance: 77, expiring: null });
    } finally {
      h.effects.forEach(release => release());
      vi.useRealTimers();
    }
  });

  it("leaves the points refresh timer off when the refresh rate is disabled", async () => {
    vi.useFakeTimers();
    const h = harness();
    try {
      writeStoredSettings({ accounts: [fixture], accountRefreshSeconds: 0 }, settingsFile);
      apply(h.ctx, {}, { settingsFile });
      await vi.advanceTimersByTimeAsync(300_000);
      expect(readPointsSummary).not.toHaveBeenCalled();
    } finally {
      h.effects.forEach(release => release());
      vi.useRealTimers();
    }
  });

  it("refreshes every enabled account on demand when the settings page opens", async () => {
    const write = { "x-dsh-dumate-write": "1" };
    writeStoredSettings({ accounts: [fixture, { ...fixture, id: "off", enabled: false }] }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const refresh = async (headers: Record<string, string> = write) => {
      const res = response();
      await h.routes.get(CONNECT_ROUTE)!(request("POST", headers, { refreshPoints: true }), res);
      return res;
    };
    try {
      // 与其它写操作同口径：缺专用头一律拒绝，且不触达上游。
      expect((await refresh({})).statusCode).toBe(403);
      expect(readPointsSummary).not.toHaveBeenCalled();
      vi.mocked(readPointsSummary).mockResolvedValue({ balance: 77.5, expiring: null });
      const res = await refresh();
      expect(res.statusCode).toBe(200);
      // 只刷新启用的账号；返回的公开投影已带上新值（取整到 78）。
      expect(readPointsSummary).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "fixture" }));
      expect(res.json().accounts.find((account: any) => account.id === "fixture").points)
        .toMatchObject({ balance: 78, expiring: null });
      expect(res.body).not.toContain(cookieText);
      // 上游失败时保留上一次的落盘快照，响应仍是 200。
      vi.mocked(readPointsSummary).mockRejectedValue(new Error("offline"));
      const stale = await refresh();
      expect(stale.statusCode).toBe(200);
      expect(stale.json().accounts.find((account: any) => account.id === "fixture").points)
        .toMatchObject({ balance: 78 });
    } finally { h.effects.forEach(release => release()); }
  });

  it("checks in the selected account without opting into automatic check-in", async () => {
    writeStoredSettings({ accounts: [fixture] }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const submit = async (id: string, headers = {}) => {
      const res = response();
      await h.routes.get(CONNECT_ROUTE)!(request("POST", headers, { checkInNow: true, id }), res);
      return res.statusCode;
    };
    expect(await submit("fixture")).toBe(403);
    expect(await submit("unknown", write)).toBe(400);
    expect(checkIn).not.toHaveBeenCalled();
    vi.mocked(checkIn).mockRejectedValueOnce(new Error("upstream failed"));
    expect(await submit("fixture", write)).toBe(502);
    expect(draw).not.toHaveBeenCalled();
    expect(await submit("fixture", write)).toBe(200);
    expect(checkIn).toHaveBeenCalledWith(expect.objectContaining({ id: "fixture" }));
    // 签到路由绝不触发抽奖。
    expect(draw).not.toHaveBeenCalled();
    expect(readStoredSettings(settingsFile).accounts?.[0].autoCheckIn).not.toBe(true);
    h.effects.forEach(release => release());
  });

  it("persists per-account autoDraw opt-in across restart and keeps it independent from autoCheckIn", async () => {
    writeStoredSettings({ accounts: [fixture] }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const set = async (id: string, enabled: unknown, headers = {}) => {
      const res = response();
      await h.routes.get(CONNECT_ROUTE)!(request("POST", headers, { setAutoDraw: true, id, enabled }), res);
      return res.statusCode;
    };
    try {
      expect(await set("fixture", true)).toBe(403);
      expect(await set("unknown", true, write)).toBe(400);
      expect(await set("fixture", "true", write)).toBe(400);
      expect(await set("fixture", true, write)).toBe(200);
      expect(readStoredSettings(settingsFile).accounts?.[0]).toMatchObject({ autoDraw: true });
      expect(readStoredSettings(settingsFile).accounts?.[0].autoCheckIn).toBeUndefined();
      let restarted: ReturnType<typeof harness> | undefined;
      try {
        h.effects.forEach(release => release());
        restarted = harness();
        apply(restarted.ctx, {}, { settingsFile });
        const res = response();
        await restarted.routes.get(CONNECT_ROUTE)!(request("POST", write, { setAutoDraw: true, id: "fixture", enabled: false }), res);
        expect(res.statusCode).toBe(200);
        expect(readStoredSettings(settingsFile).accounts?.[0].autoDraw).not.toBe(true);
      } finally { restarted?.effects.forEach(release => release()); }
    } finally { /* h 已在内层释放 */ }
  });

  it("draws only via the dedicated route; coalesces simultaneous draws and reuses uncertain results after restart until Beijing midnight", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T15:59:00Z"));
    writeStoredSettings({ accounts: [fixture] }, settingsFile);
    let finish!: () => void;
    vi.mocked(draw).mockImplementationOnce(async (_, beforePost) => {
      beforePost!();
      await new Promise<void>(resolve => { finish = resolve; });
      throw new Error("response lost");
    });
    const setup = () => {
      const h = harness();
      apply(h.ctx, {}, { settingsFile });
      return h;
    };
    let h = setup();
    const submitDraw = async (host = h) => {
      const res = response();
      await host.routes.get(DRAW_ROUTE)!(request("POST", write, { id: fixture.id }), res);
      expect(res.statusCode).toBe(200);
      return res.json();
    };
    const uncertain = { ok: true, draw: { kind: "unconfirmed" } };
    try {
      const both = Promise.all([submitDraw(), submitDraw()]);
      await vi.advanceTimersByTimeAsync(0);
      expect(draw).toHaveBeenCalledTimes(1);
      expect(checkIn).not.toHaveBeenCalled();
      finish();
      expect(await both).toEqual([uncertain, uncertain]);
      h.effects.forEach(release => release());
      const h2 = setup();
      vi.mocked(draw).mockClear();
      expect(await submitDraw(h2)).toEqual(uncertain);
      expect(draw).not.toHaveBeenCalled();
      h2.effects.forEach(release => release());
      h = setup();
      vi.setSystemTime(new Date("2026-01-01T16:00:00Z"));
      const result = { kind: "points", points: 7 } as const;
      vi.mocked(draw).mockImplementationOnce(async (_, beforePost) => { beforePost!(); return result; });
      expect(await submitDraw()).toEqual({ ok: true, draw: result });
      expect(draw).toHaveBeenCalledTimes(1);
      // 抽奖路由不会调用签到 API（autoCheckIn 未开启，故全程无签到请求）。
      expect(checkIn).not.toHaveBeenCalled();
      const res = response();
      await h.routes.get(STATUS_ROUTE)!(request("GET"), res);
      expect(res.json().accounts[0].lastDraw).toEqual(result);
      expect(res.body).not.toContain(cookieText);
    } finally {
      h.effects.forEach(release => release());
      vi.useRealTimers();
    }
  });

  it("accepts console provenance only from browser login and preserves the draw for re-login", async () => {
    writeStoredSettings({}, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const post = async (route: string, body: unknown) => {
      const res = response();
      await h.routes.get(route)!(request("POST", write, body), res);
      expect(res.statusCode).toBe(200);
      return res.json();
    };
    try {
      const { account: { id } } = await post(CONNECT_ROUTE, { addAccount: true, cookie: cookieText, consoleCookieVerified: true });
      expect(readStoredSettings(settingsFile).accounts?.[0].consoleCookieVerified).toBeUndefined();
      // 未验证 console cookie 时抽奖直接记住 loginRequired，不调用抽奖 API。
      expect(await post(DRAW_ROUTE, { id })).toEqual({ ok: true, draw: { kind: "loginRequired" } });
      expect(draw).not.toHaveBeenCalled();
      const fresh = cookieText + ";bce-long-term-sessionid=fixture";
      vi.mocked(createLoginManager).mockReturnValueOnce({ start: async () => fresh, cancel: vi.fn() });
      await post(LOGIN_ROUTE, { login: true });
      await vi.waitFor(() => expect(readStoredSettings(settingsFile).accounts).toMatchObject([{ id, cookie: fresh, consoleCookieVerified: true }]));
      vi.mocked(draw).mockClear();
      await post(DRAW_ROUTE, { id });
      expect(draw).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id, cookie: fresh }), expect.any(Function));
    } finally { h.effects.forEach(release => release()); }
  });

  it("requires a guarded boolean setting, persists opt-in across restart, and supports opt-out", async () => {
    writeStoredSettings({ accounts: [fixture] }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const set = async (id: string, enabled: unknown, headers = {}) => {
      const res = response();
      await h.routes.get(CONNECT_ROUTE)!(request("POST", headers, { setAutoCheckIn: true, id, enabled }), res);
      return res.statusCode;
    };
    expect(await set("fixture", true)).toBe(403);
    expect(await set("unknown", true, write)).toBe(400);
    expect(await set("fixture", "true", write)).toBe(400);
    expect(await set("fixture", true, write)).toBe(200);
    expect(readStoredSettings(settingsFile).accounts?.[0].autoCheckIn).toBe(true);
    h.effects.forEach(release => release());
    const restarted = harness();
    apply(restarted.ctx, {}, { settingsFile });
    expect(checkIn).toHaveBeenCalledWith(expect.objectContaining({ id: "fixture" }));
    const res = response();
    await restarted.routes.get(CONNECT_ROUTE)!(request("POST", write, { setAutoCheckIn: true, id: "fixture", enabled: false }), res);
    expect(res.statusCode).toBe(200);
    expect(readStoredSettings(settingsFile).accounts?.[0].autoCheckIn).not.toBe(true);
    restarted.effects.forEach(release => release());
  });
});

describe("cloud account pool transport", () => {
  it("adds an account by cookie, exchanges a token and streams through the fixed cloud origin", async () => {
    const h = harness();
    writeStoredSettings({}, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const headers = { "x-dsh-dumate-write": "1" };
    const res = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", headers, { addAccount: true, cookie: cookieText }), res);
    const body = res.json();
    expect(body.ok).toBe(true);
    expect(body.configured).toBe(true);
    expect(body.connection).toMatchObject({ mode: "cloud", baseUrl: CLOUD_GATEWAY_BASE_URL, accountCount: 1 });
    expect(res.body).not.toContain("BDUSS");
    expect(await h.getDiscover()!({ provider: "dumate" })).toEqual([]);
    async function stream() {
      const chunks = [];
      for await (const c of h.getAdapter().stream({ provider: "dumate", model: CLOUD_MODEL, messages: [] })) chunks.push(c);
      return chunks;
    }
    fetchImpl.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/chat/completions")) {
        return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
      }
      return { ok: true, status: 200, json: async () => ({ result: { token: "cloud-token", expired_at: Date.now() + 3600_000 } }), body: null } as unknown as Response;
    });
    expect(await stream()).toContainEqual(expect.objectContaining({ type: "text-delta", text: "ok" }));
    expect(fetchImpl.mock.calls.some((call) => String(call[0]).endsWith(WEB_TOKEN_ROUTE))).toBe(true);
    const chatCall = fetchImpl.mock.calls.find((call) => String(call[0]).endsWith("/chat/completions"));
    expect(chatCall).toBeDefined();
    const init = chatCall![1] as RequestInit;
    expect(init.headers).toMatchObject({ Authorization: "Bearer cloud-token", "X-Dumate-Client-Type": "web", "X-Dumate-Account-Id": "global" });
    expect(init.redirect).toBe("error");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: CLOUD_MODEL, stream: true });
  });

  it("does not report a saved account when the first write fails", async () => {
    const h = harness();
    writeFileSync(settingsFile, "not a directory");
    apply(h.ctx, {}, { settingsFile: join(settingsFile, "child.json") });
    const res = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { addAccount: true, cookie: cookieText }), res);
    expect(res.statusCode).toBe(500);
    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[ACCOUNTS_FIELD]).toHaveLength(0);
  });

  it("creates the missing settings file without echoing credentials and restores the account after restart", async () => {
    const h1 = harness();
    apply(h1.ctx, {}, { settingsFile });
    const res1 = response();
    await h1.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { addAccount: true, cookie: cookieText }), res1);
    expect(res1.statusCode).toBe(200);
    const status1 = response();
    await h1.routes.get(STATUS_ROUTE)!(request("GET"), status1);
    expect(status1.body).not.toContain("BDUSS");
    expect(status1.json()[ACCOUNTS_FIELD][0]).toMatchObject({ id: expect.any(String), enabled: true });
    expect(readFileSync(settingsFile, "utf8")).toContain("BDUSS=fixture-bduss");

    const h2 = harness();
    apply(h2.ctx, {}, { settingsFile });
    const status2 = response();
    await h2.routes.get(STATUS_ROUTE)!(request("GET"), status2);
    expect(status2.json()[ACCOUNTS_FIELD]).toHaveLength(1);
    expect(status2.body).not.toContain("BDUSS");
  });

  it("rejects a cookie without BDUSS and does not persist it", async () => {
    const h = harness();
    writeStoredSettings({}, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const res = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { addAccount: true, cookie: "STOKEN=abc" }), res);
    expect(res.statusCode).toBe(400);
    expect(readFileSync(settingsFile, "utf8")).toEqual("{}");
  });

  it("removes, disables and activates accounts through the connect route", async () => {
    const h = harness();
    writeStoredSettings({
      [ACCOUNTS_FIELD]: [
        { id: "a", cookie: "BDUSS=aaa;STOKEN=st", enabled: true, createdAt: 1, lastUsedAt: null, lastError: null },
        { id: "b", cookie: "BDUSS=bbb;STOKEN=st", enabled: true, createdAt: 2, lastUsedAt: null, lastError: null },
      ],
      [ACTIVE_ACCOUNT_ID_FIELD]: "a",
    }, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const write = { "x-dsh-dumate-write": "1" };

    const remove = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", write, { removeAccount: true, id: "a" }), remove);
    expect(remove.statusCode).toBe(200);
    expect(remove.json().connection.accountCount).toBe(1);
    expect(JSON.parse(readFileSync(settingsFile, "utf8"))[ACCOUNTS_FIELD]).toEqual([
      { id: "b", cookie: "BDUSS=bbb;STOKEN=st", enabled: true, createdAt: 2, lastUsedAt: null, lastError: null },
    ]);

    const disable = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", write, { enableAccount: true, id: "b", enabled: false }), disable);
    expect(disable.json().configured).toBe(false);

    const enable = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", write, { enableAccount: true, id: "b", enabled: true }), enable);
    expect(enable.json().configured).toBe(true);
    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json().configured).toBe(true);
  });

  it("sets the schedule mode and validates its closed set", async () => {
    const h = harness();
    writeStoredSettings({}, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const bad = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { setSchedule: true, [SCHEDULE_MODE_FIELD]: "random" }), bad);
    expect(bad.statusCode).toBe(400);
    const good = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { setSchedule: true, [SCHEDULE_MODE_FIELD]: "auto" }), good);
    expect(good.statusCode).toBe(200);
    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[SCHEDULE_MODE_FIELD]).toBe("auto");
  });

  it("serves the login route as idle GET and requires a write header for POST", async () => {
    const h = harness();
    writeStoredSettings({}, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const get = response();
    await h.routes.get(LOGIN_ROUTE)!(request("GET"), get);
    expect(get.json()).toEqual({ ok: true, login: { phase: "idle", error: null, account: null } });
    const denied = response();
    await h.routes.get(LOGIN_ROUTE)!(request("POST", {}, { login: true }), denied);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe("missing-write-header");
  });
});

describe("host entry", () => {
  it("exports a valid Cordis-shaped plugin", () => {
    expect(name).toBe(PLUGIN_ID);
    expect(inject).toEqual(["llm"]);
    expect(typeof Config).toBe("function");
    expect(Config.toString()).toContain("enabledModelIds?");
    expect(Config.toString()).toContain("contextBudgets?");
    expect(Config.toString()).toContain("accountRefreshSeconds?");
  });

  it("uses the independent Cordis row id even when the loader entry id differs", () => {
    expect(CORDIS_ROW_ID).toBe(PLUGIN_ID);
    expect(CORDIS_ROW_ID).toBe("dsh-connect-dumate");
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    expect(h.ctx.fiber.entry.options.id).not.toBe(CORDIS_ROW_ID);
    expect(h.namespaces).toEqual([CORDIS_ROW_ID, CORDIS_ROW_ID]);
  });

  it("registers adapter/provider/discovery plus plugin routes, and releases them on dispose", () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    expect([...h.routes.keys()].sort()).toEqual([CATALOG_ROUTE, CONNECT_ROUTE, DRAW_ROUTE, LOGIN_ROUTE, POINTS_ROUTE, SAVE_ROUTE, STATUS_ROUTE].sort());
    for (const release of h.effects) release();
    expect(h.releases).toContain("adapter");
    expect(h.releases).toContain("directory");
    expect(h.releases).toContain("discovery");
    for (const route of [CATALOG_ROUTE, CONNECT_ROUTE, DRAW_ROUTE, SAVE_ROUTE, STATUS_ROUTE, LOGIN_ROUTE, POINTS_ROUTE]) {
      expect(h.releases).toContain(route);
    }
  });

  it("never inspects the local DuMate desktop profile", async () => {
    const h = harness();
    // 本机若存在桌面 profile，插件也必须完全忽略它：目录只来自云端。
    const dir = join(tempDir, "profile", "config", "opencode");
    mkdirSync(dir, { recursive: true });
    const model = { modalities: { output: ["text"] }, limit: { output: 1024 } };
    writeFileSync(join(dir, "opencode.json"), JSON.stringify({ provider: {
      QianfanPersonalQuota: { options: { apiKey: "PRIVATE_FIXTURE" }, models: { custom: model } },
    } }));
    process.env.HOME = tempDir;
    try {
      apply(h.ctx, {}, { settingsFile });
      const res = response();
      await h.routes.get(CATALOG_ROUTE)!(request("GET"), res);
      expect(res.json()).toMatchObject({ source: "fallback", models: [{ id: CLOUD_MODEL }] });
      expect(res.body).not.toContain("custom");
      expect(res.body).not.toContain("PRIVATE_FIXTURE");
    } finally { delete process.env.HOME; }
  });

  it("refreshes the catalogue from the DuMate gateway only on a guarded POST", async () => {
    const account = { consoleCookieVerified: true as const, id: "fixture", enabled: true, cookie: cookieText, createdAt: 1, lastUsedAt: null };
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account], [ACTIVE_ACCOUNT_ID_FIELD]: "fixture" }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const post = async (headers: Record<string, string>) => {
      const res = response();
      await h.routes.get(CATALOG_ROUTE)!(request("POST", headers), res);
      return res;
    };
    try {
      // 启动时的昵称预读会发 user/info；这里只关心有没有去取模型目录。
      const gatewayCalls = () => fetchImpl.mock.calls.filter(([url]) => String(url).includes("/gateway/apis/"));
      // 与其它写操作同口径：缺专用头拒绝，且不发起目录刷新。
      expect((await post({})).statusCode).toBe(403);
      expect(gatewayCalls()).toHaveLength(0);
      // 启动时已尝试过一次云端拉取（无账号 → no-account），GET 不再重复请求。
      expect(gatewayCalls()).toHaveLength(0);
      const read = response();
      await h.routes.get(CATALOG_ROUTE)!(request("GET"), read);
      expect(read.json().refreshed).toBe(false);
      expect(read.json().source).toBe("fallback");

      fetchImpl.mockImplementation(async (url: string) => {
        if (String(url).endsWith("/api/dumate/app/token/get")) {
          return { ok: true, status: 200, json: async () => ({ result: { token: "cloud-token", expired_at: Date.now() + 3600_000 } }) } as unknown as Response;
        }
        return { ok: true, status: 200, json: async () => ({ object: "list", data: [
          { id: "glm-5", object: "model", limit: { input: 1000000, output: 128000 }, modalities: { input: ["text"], output: ["text"] } },
          { id: "qwen3-embedding-4b", object: "model", limit: { input: 8000, output: 8000 }, modalities: { input: ["text"], output: ["text"] } },
        ] }) } as unknown as Response;
      });
      const refreshed = await post({ "x-dsh-dumate-write": "1" });
      expect(refreshed.statusCode).toBe(200);
      expect(refreshed.json()).toMatchObject({ refreshed: true, source: "cloud", totalModels: 1, models: [{ id: "glm-5" }] });
      // 上游目录里的非对话条目按用途过滤掉，且凭据不回显。
      expect(refreshed.body).not.toContain("qwen3-embedding");
      expect(refreshed.body).not.toContain(cookieText);
      const gatewayCall = fetchImpl.mock.calls.find(([url]) => String(url).endsWith("/gateway/apis/v1/models"));
      expect(gatewayCall).toBeDefined();
      expect(new Headers(gatewayCall![1]!.headers).get("authorization")).toBe("Bearer cloud-token");
      // 新目录进入适配器，并发布 adapters-updated。
      expect(await h.getAdapter().listModels(DUMATE_PROVIDER)).toEqual([]);
      expect(h.replaceCalls).toEqual([[DUMATE_PROVIDER]]);
      // 刷新结果必须留得住：随后的发现与 GET 不得把它覆盖回本机目录。
      await h.getDiscover()!({});
      const after = response();
      await h.routes.get(CATALOG_ROUTE)!(request("GET"), after);
      expect(after.json()).toMatchObject({ source: "cloud", models: [{ id: "glm-5" }] });
    } finally { h.effects.forEach(release => release()); }
  });

  it("marks the account and reports the reason when the session has expired", async () => {
    const account = { consoleCookieVerified: true as const, id: "fixture", enabled: true, cookie: cookieText, createdAt: 1, lastUsedAt: null };
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account], [ACTIVE_ACCOUNT_ID_FIELD]: "fixture" }, settingsFile);
    // 换票两个域名都回 401 = 登录态失效。
    fetchImpl.mockImplementation(async () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    try {
      const res = response();
      await h.routes.get(CATALOG_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }), res);
      expect(res.json()).toMatchObject({ refreshed: false, refreshFailure: "session-expired", source: "fallback" });
      // 账号公开投影带上失效标记，卡片据此提示重新登录。
      const status = response();
      await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
      expect(status.json()[ACCOUNTS_FIELD][0].lastError).toBe("session-expired");
      expect(readStoredSettings(settingsFile).accounts?.[0].lastError).toBe("session-expired");
      // 重新登录成功后标记被清掉。
      vi.mocked(createLoginManager).mockReturnValueOnce({ start: async () => cookieText, cancel: vi.fn() });
      const login = response();
      await h.routes.get(LOGIN_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { login: true }), login);
      await vi.waitFor(() => expect(readStoredSettings(settingsFile).accounts?.[0].lastError).toBeNull());
    } finally { h.effects.forEach(release => release()); }
  });

  it("surfaces session expiry through a chat request instead of blaming a missing account", async () => {
    const account = { consoleCookieVerified: true as const, id: "fixture", enabled: true, cookie: cookieText, createdAt: 1, lastUsedAt: null };
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account], [ACTIVE_ACCOUNT_ID_FIELD]: "fixture" }, settingsFile);
    fetchImpl.mockImplementation(async () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    try {
      const chunks: any[] = [];
      for await (const chunk of h.getAdapter().stream({
        model: CLOUD_MODEL, messages: [{ role: "user", content: "hi" }],
      } as never)) chunks.push(chunk);
      const failure = (chunks.at(-1).reason as any).failure;
      expect(failure.code).toBe("SESSION_EXPIRED");
      // 同时把账号标记为失效，设置页据此显示「重新登录」。
      const status = response();
      await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
      expect(status.json()[ACCOUNTS_FIELD][0].lastError).toBe("session-expired");
    } finally { h.effects.forEach(release => release()); }
  });

  it("distinguishes a missing account from an upstream failure when refreshing", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    try {
      const res = response();
      await h.routes.get(CATALOG_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }), res);
      expect(res.json()).toMatchObject({ refreshed: false, refreshFailure: "no-account" });
    } finally { h.effects.forEach(release => release()); }
  });

  it("keeps the previous catalogue when the DuMate refresh fails", async () => {
    const account = { consoleCookieVerified: true as const, id: "fixture", enabled: true, cookie: cookieText, createdAt: 1, lastUsedAt: null };
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account], [ACTIVE_ACCOUNT_ID_FIELD]: "fixture" }, settingsFile);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    fetchImpl.mockImplementation(async () => ({ ok: false, status: 502, json: async () => ({}) }) as unknown as Response);
    try {
      const res = response();
      await h.routes.get(CATALOG_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }), res);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ refreshed: false, source: "fallback", models: [{ id: CLOUD_MODEL }] });
      expect(res.body).not.toContain(cookieText);
    } finally { h.effects.forEach(release => release()); }
  });

  it("updates picker and discovery without filtering the settings catalogue", async () => {
    const account = { consoleCookieVerified: true as const, id: "fixture", enabled: true, cookie: cookieText, createdAt: 1, lastUsedAt: null };
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account], [ACTIVE_ACCOUNT_ID_FIELD]: "fixture" }, settingsFile);
    // 目录来自云端网关：两条对话模型 + 一条非对话条目（应被过滤）。
    const cloudEntry = (id: string) => ({ id, object: "model", limit: { input: 1000000, output: 128000 }, modalities: { input: ["text"], output: ["text"] } });
    fetchImpl.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/api/dumate/app/token/get")) {
        return { ok: true, status: 200, json: async () => ({ result: { token: "cloud-token", expired_at: Date.now() + 3600_000 } }) } as unknown as Response;
      }
      if (String(url).endsWith("/user/info")) {
        return { ok: true, status: 200, json: async () => ({ result: { uid: "1", nickname: "云端用户" } }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({ object: "list", data: [cloudEntry("a"), cloudEntry("b"), cloudEntry("qwen3-embedding-4b")] }) } as unknown as Response;
    });
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    // 目录只来自云端：宿主发现时按需拉取，因此先等一次发现再断言适配器视图。
    expect(await h.getDiscover()!({})).toEqual([]);
    expect(await h.getAdapter().listModels(DUMATE_PROVIDER)).toEqual([]);
    for (const ids of [["b"], []]) {
      const saved = response();
      await h.routes.get(SAVE_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { enabledModelIds: ids }), saved);
      expect(saved.statusCode).toBe(200);
      const restarted = harness();
      apply(restarted.ctx, { enabledModelIds: ["a"] }, { settingsFile });
      expect(await restarted.getDiscover()!({})).toMatchObject(ids.map(id => ({ id })));
      expect(await restarted.getAdapter().listModels(DUMATE_PROVIDER)).toMatchObject(ids.map(id => ({ id })));
      expect(await h.getDiscover()!({})).toMatchObject(ids.map(id => ({ id })));
      expect(await h.getAdapter().listModels(DUMATE_PROVIDER)).toMatchObject(ids.map(id => ({ id })));
    }
    // 每次真正取到云端目录都会发布一次 adapters-updated（首次拉取 + 每轮发现后的刷新）。
    expect(h.replaceCalls.length).toBeGreaterThanOrEqual(2);
    expect(h.replaceCalls.every(call => call.length === 1 && call[0] === DUMATE_PROVIDER)).toBe(true);
    const catalog = response();
    await h.routes.get(CATALOG_ROUTE)!(request("GET"), catalog);
    expect(catalog.json().models).toMatchObject([{ id: "a" }, { id: "b" }]);
  });

  it("serves a cloud catalog without any local discovery and hides credentials", async () => {
    const h = harness();
    writeStoredSettings({ [ACCOUNTS_FIELD]: [{ id: "a", cookie: cookieText, enabled: true, createdAt: 1, lastUsedAt: null, lastError: null }] }, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const catalog = response();
    await h.routes.get(CATALOG_ROUTE)!(request("GET"), catalog);
    expect(catalog.json()).toMatchObject({
      ok: true, fromCache: false,
      provider: DUMATE_PROVIDER,
      models: [{ id: CLOUD_MODEL }],
      connection: { mode: "cloud", configured: true, accountCount: 1 },
      source: "fallback",
    });
    expect(catalog.body).not.toContain("BDUSS");
  });

  it("status exposes public account projections without the cookie", async () => {
    const h = harness();
    writeStoredSettings({
      [ACCOUNTS_FIELD]: [{ id: "a", cookie: cookieText, enabled: true, uid: "100", nickname: "云端用户", createdAt: 1, lastUsedAt: null, lastError: null }],
      [ACTIVE_ACCOUNT_ID_FIELD]: "a",
    }, settingsFile);
    apply(h.ctx, {}, { settingsFile });
    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    const body = status.json();
    expect(body.configured).toBe(true);
    expect(body[ACCOUNTS_FIELD]).toEqual([{
      id: "a", enabled: true, uid: "100", nickname: "云端用户",
      lastUsedAt: null, lastError: null, active: true, configured: true, points: null,
    }]);
    expect(status.body).not.toContain("BDUSS");
  });

  it("save requires the write header, rejects invalid fields, persists and reads back", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const save = h.routes.get(SAVE_ROUTE)!;

    const denied = response();
    await save(request("POST", {}, { [ENABLED_MODEL_IDS_FIELD]: ["a"] }), denied);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe("missing-write-header");

    const invalid = response();
    await save(request("POST", { "x-dsh-dumate-write": "1" }, { [ENABLED_MODEL_IDS_FIELD]: [3] }), invalid);
    expect(invalid.statusCode).toBe(400);

    const accepted = response();
    await save(request("POST", { "x-dsh-dumate-write": "1" }, { [ENABLED_MODEL_IDS_FIELD]: ["a", "b"] }), accepted);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual({
      ok: true, value: {
        [ENABLED_MODEL_IDS_FIELD]: ["a", "b"], [CONTEXT_BUDGETS_FIELD]: {},
        [ACCOUNT_REFRESH_FIELD]: DEFAULT_ACCOUNT_REFRESH,
        autoLevels: { text: "L0", mm: "L0" },
      },
    });
    expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual({ [ENABLED_MODEL_IDS_FIELD]: ["a", "b"] });

    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[ENABLED_MODEL_IDS_FIELD]).toEqual(["a", "b"]);
    const switched = await h.getDiscover()!({ provider: DUMATE_PROVIDER });
    expect(switched).toEqual([]);
  });

  it("saves a per-model budget and exposes it through discovery", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const accepted = response();
    await h.routes.get(SAVE_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, {
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"],
      [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
    }), accepted);
    expect(accepted.json()).toEqual({
      ok: true, value: {
        [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
        [ACCOUNT_REFRESH_FIELD]: DEFAULT_ACCOUNT_REFRESH,
        autoLevels: { text: "L0", mm: "L0" },
      },
    });
    expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual({
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
    });

    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[CONTEXT_BUDGETS_FIELD]).toEqual({ "ernie-pro": 1000000 });
    const switched = await h.getDiscover()!({ provider: DUMATE_PROVIDER });
    expect(switched).toEqual([]);
  });
});
