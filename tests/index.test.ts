/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的宿主装配单测：用假宿主验证三条路由、归属头、发现回调、独立 Cordis 行 id、
 *             启用清单与逐模型上下文预算的保存回读及发现目录换算，以及回环护栏；不引用上游源码。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { apply, Config, name, inject } from "../src/index";
import { PLUGIN_ID, CORDIS_ROW_ID, DUMATE_PROVIDER, CATALOG_ROUTE, STATUS_ROUTE, SAVE_ROUTE, ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD } from "../src/contract";
import { DUMATE_BASE_URL_ENV, DUMATE_INAPP_KEY_ENV } from "../src/provider";

/** 不启动真实 HTTP 服务：直接拿到注册到 webServer 的 handler，用最小 req/res 桩调用。 */
function harness() {
  const routes = new Map<string, (req: any, res: any) => void | Promise<void>>();
  const releases: string[] = [];
  const effects: (() => void)[] = [];
  let discover: ((request: { provider?: string }) => Promise<readonly unknown[]>) | undefined;
  const namespaces: string[] = [];
  const ctx: any = {
    llm: {
      registerAdapter: (_providers: string[], _adapter: unknown) => () => { releases.push("adapter"); },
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
  return { ctx, routes, releases, effects, namespaces, getDiscover: () => discover };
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
  delete process.env[DUMATE_BASE_URL_ENV];
  delete process.env[DUMATE_INAPP_KEY_ENV];
  fetchImpl = vi.fn(async (_url: string) => ({
    ok: true,
    status: 200,
    json: async () => ({ models: [
      { id: "ernie-cli-x", name: "Ernie X", credits: 2.5, type: "cli", contextWindow: 128000 },
      { id: "ernie-lite", name: "Ernie Lite", credits: 1 },
    ] }),
    body: null,
  }) as unknown as Response);
  globalThis.fetch = fetchImpl as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env = { ...originalEnv };
});

describe("host entry", () => {
  it("exports a valid Cordis-shaped plugin", () => {
    expect(name).toBe(PLUGIN_ID);
    expect(inject).toEqual(["llm"]);
    expect(typeof Config).toBe("function");
    expect(Config.toString()).toContain("enabledModelIds?");
    expect(Config.toString()).toContain("contextBudgets?");
  });

  it("uses the independent Cordis row id even when the loader entry id differs", () => {
    expect(CORDIS_ROW_ID).toBe(PLUGIN_ID);
    expect(CORDIS_ROW_ID).toBe("dsh-connect-dumate");
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    expect(h.ctx.fiber.entry.options.id).not.toBe(CORDIS_ROW_ID);
    expect(h.namespaces).toEqual([CORDIS_ROW_ID, CORDIS_ROW_ID]);
  });

  it("registers adapter/provider/discovery plus three routes, and releases them on dispose", () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    expect([...h.routes.keys()].sort()).toEqual([CATALOG_ROUTE, SAVE_ROUTE, STATUS_ROUTE].sort());
    for (const release of h.effects) release();
    expect(h.releases).toContain("adapter");
    expect(h.releases).toContain("directory");
    expect(h.releases).toContain("discovery");
    for (const route of [CATALOG_ROUTE, SAVE_ROUTE, STATUS_ROUTE]) {
      expect(h.releases).toContain(route);
    }
  });

  it("catalog GET is a read-only upstream GET with attribution headers and no credentials in the response", async () => {
    process.env[DUMATE_BASE_URL_ENV] = "http://127.0.0.1:1234/api/qianfanproxy/v1";
    process.env[DUMATE_INAPP_KEY_ENV] = "SECRET_VALUE";
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    await new Promise((resolve) => setImmediate(resolve));
    const res = response();
    await h.routes.get(CATALOG_ROUTE)!(request("GET"), res);
    const [url, init] = fetchImpl.mock.calls.at(-1) as unknown as [string, RequestInit];
    expect(url).toContain("/v3/config");
    expect(init.method).toBe("GET");
    expect((init.headers as Record<string, string>)["user-agent"]).toContain("deepseek-harness");
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain("SECRET_VALUE");
    expect(res.json()).toMatchObject({
      ok: true, provider: DUMATE_PROVIDER, totalModels: 2, cliModels: 1,
    });
    expect(res.json().models[0]).toMatchObject({
      id: "ernie-cli-x", creditMultiplier: 2.5, contextWindow: 128000,
    });
  });

  it("discovery uses the saved enabled ids and never guesses unsupported fields", async () => {
    process.env[DUMATE_BASE_URL_ENV] = "http://127.0.0.1:1234";
    process.env[DUMATE_INAPP_KEY_ENV] = "SECRET_VALUE";
    const h = harness();
    apply(h.ctx, { [ENABLED_MODEL_IDS_FIELD]: ["ernie-lite"] }, { settingsFile });
    const models = await h.getDiscover()!({ provider: DUMATE_PROVIDER });
    expect(models).toEqual([{ id: "ernie-lite", name: "Ernie Lite · x1", inputModalities: ["text"] }]);
    expect(await h.getDiscover()!({ provider: "other" })).toEqual([]);
  });

  it("status reports only placeholder identity and never a credential value", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const res = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), res);
    expect(res.json()).toMatchObject({
      ok: true, configured: false,
      [ENABLED_MODEL_IDS_FIELD]: [],
      [CONTEXT_BUDGETS_FIELD]: {},
      identity: { uin: "<uin>", nickname: "<nickname>" },
    });
    expect(res.body).not.toContain("SECRET_VALUE");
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
      ok: true, value: { [ENABLED_MODEL_IDS_FIELD]: ["a", "b"], [CONTEXT_BUDGETS_FIELD]: {} },
    });
    expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual({ [ENABLED_MODEL_IDS_FIELD]: ["a", "b"] });

    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[ENABLED_MODEL_IDS_FIELD]).toEqual(["a", "b"]);
  });

  it("rejects non-loopback and cross-site origins", async () => {
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const badHost = response();
    await h.routes.get(STATUS_ROUTE)!(Object.assign(request("GET"), { headers: { host: "evil.example" } }), badHost);
    expect(badHost.statusCode).toBe(403);
    const crossSite = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET", { "sec-fetch-site": "cross-site" }), crossSite);
    expect(crossSite.statusCode).toBe(403);
  });

  it("persists per-model context budgets and reports them to DSH discovery", async () => {
    process.env[DUMATE_BASE_URL_ENV] = "http://127.0.0.1:1234";
    fetchImpl.mockImplementation(async () => ({
      ok: true, status: 200, body: null,
      json: async () => ({ models: [{ id: "ernie-pro", name: "Ernie Pro", contextWindow: 1000000 }] }),
    }) as unknown as Response);
    const h = harness();
    apply(h.ctx, {}, { settingsFile });
    const defaults = await h.getDiscover()!({ provider: DUMATE_PROVIDER });
    expect(defaults).toEqual([{
      id: "ernie-pro", name: "Ernie Pro", contextWindow: 200000, inputModalities: ["text"],
    }]);

    const save = h.routes.get(SAVE_ROUTE)!;
    const invalid = response();
    await save(request("POST", { "x-dsh-dumate-write": "1" }, {
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1.5 },
    }), invalid);
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toBe("invalid contextBudgets");

    const accepted = response();
    await save(request("POST", { "x-dsh-dumate-write": "1" }, {
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
    }), accepted);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().value).toEqual({
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
    });
    expect(JSON.parse(readFileSync(settingsFile, "utf8"))).toEqual({
      [ENABLED_MODEL_IDS_FIELD]: ["ernie-pro"], [CONTEXT_BUDGETS_FIELD]: { "ernie-pro": 1000000 },
    });

    const status = response();
    await h.routes.get(STATUS_ROUTE)!(request("GET"), status);
    expect(status.json()[CONTEXT_BUDGETS_FIELD]).toEqual({ "ernie-pro": 1000000 });
    const switched = await h.getDiscover()!({ provider: DUMATE_PROVIDER });
    expect(switched).toEqual([{
      id: "ernie-pro", name: "Ernie Pro", contextWindow: 1000000, inputModalities: ["text"],
    }]);
  });
});
