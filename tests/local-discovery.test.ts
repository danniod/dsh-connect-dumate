/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的本机 DuMate 只读取证单测：用可注入 IO 验证轮转日志全文扫描、Key 逐个 /health 验活、
 *             SPA fallback 拒绝、账号公开投影与占位身份、实时积分、运行时目录解析与 /provider 回退；
 *             不接触真实 home / 网络 / 凭据文件，不打印任何 Key；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import {
  LOG_SCAN_BYTES, MAX_LOG_FILES, PORT_MIN, PORT_MAX,
  extractInAppKey, extractInAppKeyCandidates, extractServicePorts,
  projectAccount, unconnectedAccount, parseQuotaOverview, emptyCredits,
  pickLoopbackBaseUrl, verifyHealth, discoverLocalState,
  type DiscoveryIO,
} from "../src/local-discovery";

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const KEY_C = "c".repeat(64);
const MAIN_PORT = 52493;
const OP_PORT = 52894;
const BASE = "http://127.0.0.1:" + String(MAIN_PORT) + "/api/qianfanproxy/v1";
const NOW = 1730000000000;
const NL = String.fromCharCode(10);

function envDump(key: string, ports: readonly number[]): string {
  return "DUMATE_INAPP_KEY: '" + key + "'" + NL
    + ports.map((port) => " --port=" + String(port)).join(NL);
}

function reply(payload: unknown, status = 200, contentType = "application/json"): Response {
  return new Response(JSON.stringify(payload), {
    status, headers: { "content-type": contentType },
  });
}

const AUTH = {
  activeProfileId: "p1",
  accountProfiles: [{
    profileId: "p1", loginType: "bce",
    lastLogin: "2026-11-13T10:00:00Z", lastSuccessfulLoginAt: "2026-11-13T10:01:00Z",
    bceUserId: "bce-user", displayName: "Real Name", encryptedCookies: "secret-cookie",
  }],
};

function chatConfig(baseUrl: string = BASE): unknown {
  return {
    provider: {
      QianfanPersonalQuota: {
        options: { baseURL: baseUrl, apiKey: "nokey" },
        models: {
          "glm-5": {
            id: "glm-5", name: "Qianfan GLM-5",
            limit: { input: 192000, output: 128000 },
            modalities: { input: ["text", "image"], output: ["text"] },
          },
          "qwen3-embedding-4b": {
            id: "qwen3-embedding-4b", limit: { input: 8192, output: 4096 },
            modalities: { input: ["text"], output: ["text"] },
          },
        },
      },
    },
  };
}

const SLIM_PROVIDER = {
  all: [{
    id: "QianfanPersonalQuota",
    models: {
      "glm-5": {
        id: "glm-5", name: "Qianfan GLM-5",
        limit: { context: 192000, input: 192000, output: 128000 },
      },
      "model-artifact-validate": {
        id: "model-artifact-validate", limit: { context: 192000, output: 128000 },
      },
    },
  }],
  default: "glm-5", connected: [],
};

interface FakeOptions {
  logs?: Record<string, string>;
  logOrder?: readonly string[];
  configs?: readonly string[];
  config?: unknown;
  auth?: unknown;
  validKey?: string;
  healthPort?: number;
  healthHtmlPort?: number;
  quotaStatus?: number;
  platform?: string;
}

interface FakeCalls {
  urls: string[];
  keys: string[];
  tailBytes: number[];
  readJsonPaths: string[];
}

function fakeIO(options: FakeOptions = {}): { io: DiscoveryIO; calls: FakeCalls } {
  const validKey = options.validKey ?? KEY_B;
  const healthPort = options.healthPort ?? MAIN_PORT;
  const healthHtmlPort = options.healthHtmlPort ?? OP_PORT;
  const logs = options.logs ?? { "/tmp/fake/electron.log": envDump(KEY_B, [OP_PORT, MAIN_PORT]) };
  const logOrder = options.logOrder ?? Object.keys(logs);
  const configs = options.configs ?? ["/tmp/fake/opencode.json"];
  const config = options.config === undefined ? chatConfig() : options.config;
  const auth = options.auth === undefined ? AUTH : options.auth;
  const calls: FakeCalls = { urls: [], keys: [], tailBytes: [], readJsonPaths: [] };
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = init?.headers as Record<string, string> | undefined;
    const key = headers?.["X-Dumate-Inapp-Key"] ?? "";
    calls.urls.push(url);
    if (key !== "") calls.keys.push(key);
    if (url.endsWith("/health")) {
      if (key !== validKey) return reply({ error: "unauthorized" }, 401);
      if (url.includes(String(healthHtmlPort))) {
        return new Response("<!doctype html>SPA", { status: 200, headers: { "content-type": "text/html" } });
      }
      if (url.includes(String(healthPort))) return reply({ controlPlane: {}, opencode: {} });
      return reply({}, 404);
    }
    if (url.includes("/quota_overview")) {
      if (options.quotaStatus !== undefined && options.quotaStatus !== 200) {
        return new Response("not found", { status: options.quotaStatus, headers: { "content-type": "text/plain" } });
      }
      return reply({
        success: true, code: 0,
        result: {
          totalPoints: "10150", usedPoints: "0", isSubscribed: false,
          modelThrottleInfo: { throttled: false }, incremental: [],
        },
      });
    }
    if (url.endsWith("/remaining")) return reply({ hasRemainingPoints: true });
    if (url.endsWith("/provider")) return reply(SLIM_PROVIDER);
    return reply({}, 404);
  }) as unknown as typeof fetch;
  const io: DiscoveryIO = {
    platform: options.platform ?? "darwin",
    homeDir: "/tmp/fake-home",
    readTail(path, maxBytes) {
      calls.tailBytes.push(maxBytes);
      return logs[path] ?? null;
    },
    readJson(path) {
      calls.readJsonPaths.push(path);
      if (path.endsWith("auth.json")) return auth;
      if (path.endsWith("opencode.json")) return config;
      return null;
    },
    listLogFiles: () => logOrder,
    listConfigFiles: () => configs,
    fetch: fakeFetch,
    now: () => NOW,
  };
  return { io, calls };
}

describe("local discovery pure helpers", () => {
  it("extracts unique keys in order and only in-range, unique ports", () => {
    const text = envDump(KEY_A, [PORT_MIN - 1, PORT_MAX + 1, MAIN_PORT, MAIN_PORT])
      + NL + envDump(KEY_B, [OP_PORT]) + NL + envDump(KEY_A, []);
    expect(extractInAppKeyCandidates(text)).toEqual([KEY_A, KEY_B]);
    expect(extractInAppKey(text)).toBe(KEY_B);
    expect(extractServicePorts(text)).toEqual([MAIN_PORT, OP_PORT]);
    expect(extractInAppKey("no dump here")).toBe(null);
  });

  it("projects only public login state and always placeholder identity", () => {
    const projected = projectAccount({
      activeProfileId: "p2",
      accountProfiles: [
        { profileId: "p1", loginType: "bce", bceUserId: "other" },
        {
          profileId: "p2", loginType: "bce", lastLogin: "2026-11-13T10:00:00Z",
          lastSuccessfulLoginAt: "2026-11-13T10:01:00Z",
          bceUserId: "bce-user", displayName: "Real Name", encryptedCookies: "secret-cookie",
        },
      ],
    });
    expect(projected).toEqual({
      connected: true, loginType: "bce",
      lastLogin: Date.parse("2026-11-13T10:00:00Z"),
      lastSuccessfulLoginAt: Date.parse("2026-11-13T10:01:00Z"),
      isActive: true, uin: "<uin>", nickname: "<nickname>",
    });
    const encoded = JSON.stringify(projected);
    for (const secret of ["bce-user", "Real Name", "secret-cookie", "bceUserId", "displayName", "encryptedCookies"]) {
      expect(encoded).not.toContain(secret);
    }
    expect(projectAccount(null)).toEqual(unconnectedAccount());
    expect(projectAccount({ accountProfiles: [] })).toEqual(unconnectedAccount());
  });

  it("parses quota strings and marks malformed payloads stale without inventing numbers", () => {
    const credits = parseQuotaOverview({
      result: {
        totalPoints: "10150", usedPoints: "0", isSubscribed: false,
        modelThrottleInfo: { throttled: true },
      },
    }, { hasRemainingPoints: true }, NOW);
    expect(credits).toEqual({
      availablePoints: 10150, totalPoints: 10150, usedPoints: 0,
      hasRemainingPoints: true, throttled: true, isSubscribed: false,
      syncedAt: NOW, stale: false, error: null,
    });
    expect(parseQuotaOverview({ result: {} }, null, NOW)).toMatchObject({
      availablePoints: null, stale: true, error: "upstream-unavailable", syncedAt: NOW,
    });
    expect(emptyCredits().stale).toBe(false);
  });

  it("accepts only loopback provider base URLs", () => {
    expect(pickLoopbackBaseUrl(chatConfig())).toBe(BASE);
    expect(pickLoopbackBaseUrl(chatConfig("http://evil.example/v1"))).toBe(null);
    expect(pickLoopbackBaseUrl(chatConfig("http://127.0.0.1:52493/v1?x=1"))).toBe(null);
    expect(pickLoopbackBaseUrl(null)).toBe(null);
    expect(pickLoopbackBaseUrl({ provider: [] })).toBe(null);
  });

  it("requires a JSON health body with controlPlane/opencode and rejects SPA HTML fallback", async () => {
    const { io } = fakeIO();
    expect(await verifyHealth(io, OP_PORT, KEY_B)).toBe(false);
    expect(await verifyHealth(io, MAIN_PORT, KEY_B)).toBe(true);
    expect(await verifyHealth(io, MAIN_PORT, KEY_A)).toBe(false);
  });
});

describe("discoverLocalState", () => {
  it("scans bounded whole rotated logs newest first and validates each key against live health", async () => {
    const padding = "x".repeat(600 * 1024);
    const older = padding + NL + envDump(KEY_B, [OP_PORT, MAIN_PORT]);
    const newest = envDump(KEY_C, [OP_PORT, MAIN_PORT]);
    const { io, calls } = fakeIO({
      logs: { "/tmp/fake/electron.log": newest, "/tmp/fake/electron.log.1": older },
      logOrder: ["/tmp/fake/electron.log", "/tmp/fake/electron.log.1"],
    });
    const result = await discoverLocalState(io);
    expect(result).toMatchObject({
      ok: true, error: null, baseUrl: BASE, inappKey: KEY_B,
      mainPort: MAIN_PORT, opencodePort: OP_PORT,
      account: { connected: true, loginType: "bce", uin: "<uin>", nickname: "<nickname>" },
      credits: { availablePoints: 10150, totalPoints: 10150, usedPoints: 0, stale: false },
      source: "local-config",
    });
    expect(result.models.map((m) => m.id)).toEqual(["glm-5"]);
    expect(older.indexOf(KEY_B)).toBeGreaterThan(512 * 1024);
    expect(LOG_SCAN_BYTES).toBeGreaterThan(512 * 1024);
    expect(MAX_LOG_FILES).toBe(3);
    expect(calls.tailBytes).toEqual([LOG_SCAN_BYTES, LOG_SCAN_BYTES]);
    expect(calls.keys).toContain(KEY_C);
    expect(calls.keys).toContain(KEY_B);
    expect(calls.urls.every((url) => url.startsWith("http://127.0.0.1:"))).toBe(true);
    expect(calls.urls.some((url) => url.endsWith("/provider"))).toBe(false);
    expect(calls.readJsonPaths.every((p) => p.endsWith("auth.json") || p.endsWith("opencode.json"))).toBe(true);
    const encoded = JSON.stringify(result);
    for (const secret of ["bce-user", "Real Name", "secret-cookie"]) expect(encoded).not.toContain(secret);
  });

  it("falls back to the slim live /provider view when the runtime config is missing", async () => {
    const { io, calls } = fakeIO({ configs: [], config: null });
    const result = await discoverLocalState(io);
    expect(result.ok).toBe(true);
    expect(result.source).toBe("live-provider");
    expect(result.models.map((m) => m.id)).toEqual(["glm-5"]);
    expect(result.models[0]).toMatchObject({ name: "Qianfan GLM-5", maxOutputTokens: 128000, multimodalFlag: null });
    expect(result.baseUrl).toBe(BASE);
    expect(calls.urls).toContain("http://127.0.0.1:" + String(OP_PORT) + "/provider");
  });

  it("uses the loopback fallback unless the configured origin matches the live main port", async () => {
    const mismatched = "http://127.0.0.1:" + String(OP_PORT) + "/api/qianfanproxy/v1";
    const { io } = fakeIO({ config: chatConfig(mismatched) });
    expect((await discoverLocalState(io)).baseUrl).toBe(BASE);
    const { io: external } = fakeIO({ config: chatConfig("http://evil.example/v1") });
    expect((await discoverLocalState(external)).baseUrl).toBe(BASE);
  });

  it("marks credits stale when quota is unavailable but keeps the account and catalog", async () => {
    const { io } = fakeIO({ quotaStatus: 404 });
    const result = await discoverLocalState(io);
    expect(result.ok).toBe(true);
    expect(result.credits).toMatchObject({ stale: true, error: "upstream-unavailable", availablePoints: null });
    expect(result.account.connected).toBe(true);
    expect(result.models.map((m) => m.id)).toEqual(["glm-5"]);
  });

  it("never auto-discovers off darwin and preserves the public account projection on failure", async () => {
    const { io: linux, calls } = fakeIO({ platform: "linux" });
    const unsupported = await discoverLocalState(linux);
    expect(unsupported).toMatchObject({ ok: false, error: "unsupported-platform", inappKey: "", models: [], source: "cache" });
    expect(calls.urls).toEqual([]);

    const { io: stale } = fakeIO({ logs: { "/tmp/fake/electron.log": envDump(KEY_A, [OP_PORT, MAIN_PORT]) } });
    const notRunning = await discoverLocalState(stale);
    expect(notRunning).toMatchObject({ ok: false, error: "duMate-not-running", inappKey: "" });
    expect(notRunning.account).toMatchObject({ connected: true, loginType: "bce" });

    const { io: noKey } = fakeIO({ logs: { "/tmp/fake/electron.log": "--port=52493" } });
    expect((await discoverLocalState(noKey)).error).toBe("credentials-unavailable");
  });
});
