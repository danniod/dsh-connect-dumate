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
  PLUGIN_ID, CORDIS_ROW_ID, DUMATE_PROVIDER, CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, CONNECT_ROUTE, LOGIN_ROUTE,
  CLOUD_GATEWAY_BASE_URL, CLOUD_MODEL, ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNTS_FIELD, SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD, DEFAULT_ACCOUNT_REFRESH,
} from "../src/contract";
import { writeStoredSettings } from "../src/settings-store";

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

const WEB_HOST = "https://www.dumate.cn";
const WEB_TOKEN_ROUTE = WEB_HOST + "/api/dumate/app/token/get";
const WEB_USER_ROUTE = WEB_HOST + "/api/dumate/user/info";
const cookieText = "BDUSS=fixture-bduss;STOKEN=st";

describe("cloud account pool transport", () => {
  it("adds an account by cookie, exchanges a token and streams through the fixed cloud origin", async () => {
    const h = harness();
    writeStoredSettings({}, settingsFile);
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile: join(settingsFile, "child.json"), desktopRoot: tempDir });
    const res = response();
    await h.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { addAccount: true, cookie: cookieText }), res);
    expect(res.statusCode).toBe(500);
    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[ACCOUNTS_FIELD]).toHaveLength(0);
  });

  it("creates the missing settings file without echoing credentials and restores the account after restart", async () => {
    const h1 = harness();
    apply(h1.ctx, {}, { settingsFile, desktopRoot: tempDir });
    const res1 = response();
    await h1.routes.get(CONNECT_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { addAccount: true, cookie: cookieText }), res1);
    expect(res1.statusCode).toBe(200);
    const status1 = response();
    await h1.routes.get(STATUS_ROUTE)!(request("GET"), status1);
    expect(status1.body).not.toContain("BDUSS");
    expect(status1.json()[ACCOUNTS_FIELD][0]).toMatchObject({ id: expect.any(String), enabled: true });
    expect(readFileSync(settingsFile, "utf8")).toContain("BDUSS=fixture-bduss");

    const h2 = harness();
    apply(h2.ctx, {}, { settingsFile, desktopRoot: tempDir });
    const status2 = response();
    await h2.routes.get(STATUS_ROUTE)!(request("GET"), status2);
    expect(status2.json()[ACCOUNTS_FIELD]).toHaveLength(1);
    expect(status2.body).not.toContain("BDUSS");
  });

  it("rejects a cookie without BDUSS and does not persist it", async () => {
    const h = harness();
    writeStoredSettings({}, settingsFile);
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
    expect(h.ctx.fiber.entry.options.id).not.toBe(CORDIS_ROW_ID);
    expect(h.namespaces).toEqual([CORDIS_ROW_ID, CORDIS_ROW_ID]);
  });

  it("registers adapter/provider/discovery plus four routes, and releases them on dispose", () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
    expect([...h.routes.keys()].sort()).toEqual([CATALOG_ROUTE, CONNECT_ROUTE, LOGIN_ROUTE, SAVE_ROUTE, STATUS_ROUTE].sort());
    for (const release of h.effects) release();
    expect(h.releases).toContain("adapter");
    expect(h.releases).toContain("directory");
    expect(h.releases).toContain("discovery");
    for (const route of [CATALOG_ROUTE, CONNECT_ROUTE, SAVE_ROUTE, STATUS_ROUTE, LOGIN_ROUTE]) {
      expect(h.releases).toContain(route);
    }
  });

  it("refreshes the personal quota catalogue without importing provider options", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
    const dir = join(tempDir, "profile", "config", "opencode");
    mkdirSync(dir, { recursive: true });
    const model = { modalities: { output: ["text"] }, limit: { output: 1024 } };
    writeFileSync(join(dir, "opencode.json"), JSON.stringify({ provider: {
      Other: { models: { unrelated: model } }, QianfanPersonalQuota: { options: { apiKey: "PRIVATE_FIXTURE" }, models: { custom: model } },
    } }));
    const res = response();
    await h.routes.get(CATALOG_ROUTE)!(request("GET"), res);
    expect(res.json()).toMatchObject({ source: "desktop-config", models: [{ id: "custom" }] });
    expect(res.body).not.toContain("PRIVATE_FIXTURE");
  });

  it("updates picker and discovery without filtering the settings catalogue", async () => {
    const dir = join(tempDir, "profile", "config", "opencode");
    mkdirSync(dir, { recursive: true });
    const model = { modalities: { output: ["text"] }, limit: { output: 1024 } };
    writeFileSync(join(dir, "opencode.json"), JSON.stringify({ provider: {
      QianfanPersonalQuota: { models: { a: model, b: model } },
    } }));
    const h = harness();
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
    expect(await h.getAdapter().listModels(DUMATE_PROVIDER)).toEqual([]);
    expect(await h.getDiscover()!({})).toEqual([]);
    for (const ids of [["b"], []]) {
      const saved = response();
      await h.routes.get(SAVE_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, { enabledModelIds: ids }), saved);
      expect(saved.statusCode).toBe(200);
      const restarted = harness();
      apply(restarted.ctx, { enabledModelIds: ["a"] }, { settingsFile, desktopRoot: tempDir });
      expect(await restarted.getAdapter().listModels(DUMATE_PROVIDER)).toMatchObject(ids.map(id => ({ id })));
      expect(await h.getDiscover()!({})).toMatchObject(ids.map(id => ({ id })));
      expect(await h.getAdapter().listModels(DUMATE_PROVIDER)).toMatchObject(ids.map(id => ({ id })));
    }
    expect(h.replaceCalls).toEqual([[DUMATE_PROVIDER], [DUMATE_PROVIDER]]);
    const catalog = response();
    await h.routes.get(CATALOG_ROUTE)!(request("GET"), catalog);
    expect(catalog.json().models).toMatchObject([{ id: "a" }, { id: "b" }]);
  });

  it("serves a cloud catalog without any local discovery and hides credentials", async () => {
    const h = harness();
    writeStoredSettings({ [ACCOUNTS_FIELD]: [{ id: "a", cookie: cookieText, enabled: true, createdAt: 1, lastUsedAt: null, lastError: null }] }, settingsFile);
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    const body = status.json();
    expect(body.configured).toBe(true);
    expect(body[ACCOUNTS_FIELD]).toEqual([{
      id: "a", enabled: true, uid: "100", nickname: "云端用户",
      lastUsedAt: null, lastError: null, active: true, configured: true,
    }]);
    expect(status.body).not.toContain("BDUSS");
  });

  it("save requires the write header, rejects invalid fields, persists and reads back", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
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
    apply(h.ctx, {}, { settingsFile, desktopRoot: tempDir });
    const accepted = response();
    await h.routes.get(SAVE_ROUTE)!(request("POST", { "x-dsh-dumate-write": "1" }, {
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"],
      [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
    }), accepted);
    expect(accepted.json()).toEqual({
      ok: true, value: {
        [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
        [ACCOUNT_REFRESH_FIELD]: DEFAULT_ACCOUNT_REFRESH,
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
