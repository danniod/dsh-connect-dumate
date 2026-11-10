/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的凭据与隐私单测：验证键名脱敏、uin/昵称占位、只读路径闸门与恰好一次 GET；不引用上游源码。
 */
import { describe, it, expect, vi } from "vitest";
import {
  normKey, redactFieldKey, safeFieldKeys, desensitiseIdentity,
  assertReadOnlyPath, readOnlyReachability, REDACTED, UIN, NICKNAME,
} from "../src/credentials";

describe("credential and identity desensitisation", () => {
  it("redacts key names without carrying any value", () => {
    expect(normKey("X-Dumate-Inapp-Key")).toBe("xdumateinappkey");
    expect(redactFieldKey("X-Dumate-Inapp-Key")).toBe(REDACTED);
    expect(redactFieldKey("access_token")).toBe(REDACTED);
    expect(redactFieldKey("cookie")).toBe(REDACTED);
    expect(redactFieldKey("uin")).toBe(UIN);
    expect(redactFieldKey("nickname")).toBe(NICKNAME);
    expect(redactFieldKey("credits")).toBe("credits");
    expect(safeFieldKeys({ token: "SECRET_VALUE", uin: "12345", credits: 2 }))
      .toEqual([REDACTED, UIN, "credits"]);
  });

  it("identity is always a placeholder", () => {
    expect(desensitiseIdentity()).toEqual({ uin: UIN, nickname: NICKNAME });
    expect(JSON.stringify(desensitiseIdentity())).not.toMatch(/12345|dannio/);
  });
});

describe("read-only reachability", () => {
  it("rejects query, fragment and mutating paths", () => {
    expect(() => assertReadOnlyPath("/v3/config?token=abc")).toThrow(/query\/fragment/);
    expect(() => assertReadOnlyPath("/v3/config#frag")).toThrow(/query\/fragment/);
    for (const path of ["/v3/refresh", "/login", "/v3/save", "/oauth/token", "/reset"]) {
      expect(() => assertReadOnlyPath(path)).toThrow(/mutating or credential/);
    }
    expect(() => assertReadOnlyPath("/v3/config")).not.toThrow();
  });

  it("sends exactly one GET, reads no body, and reports only status", async () => {
    const json = vi.fn(async () => ({ models: [] }));
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json }) as unknown as Response);
    const result = await readOnlyReachability("http://127.0.0.1:1234/", "/v3/config", 800, fetchImpl as unknown as typeof fetch);
    expect(result).toEqual({ reachable: true, status: 200 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:1234/v3/config");
    expect(init.method).toBe("GET");
    expect(init.redirect).toBe("error");
    expect(init.cache).toBe("no-store");
    expect(init.headers).toEqual({ accept: "application/json" });
    expect(json).not.toHaveBeenCalled();
  });

  it("returns unreachable on network failure without leaking detail", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("SECRET_VALUE in error"); });
    expect(await readOnlyReachability("http://127.0.0.1:1", "/v3/config", 800, fetchImpl as unknown as typeof fetch))
      .toEqual({ reachable: false, status: null });
  });
});
