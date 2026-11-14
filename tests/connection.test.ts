/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目连接表单的回环基址归一化单测：只接受本机 http(s)，拒绝凭据 / 查询 / 片段 / 非回环主机，规范串去掉尾斜杠；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import { LOOPBACK_HOSTS, normaliseLoopbackBaseUrl } from "../src/connection";

describe("loopback base URL normalisation", () => {
  it("accepts loopback hosts and strips trailing slashes", () => {
    expect(normaliseLoopbackBaseUrl("http://127.0.0.1:52125/api/qianfanproxy/v1")).toBe("http://127.0.0.1:52125/api/qianfanproxy/v1");
    expect(normaliseLoopbackBaseUrl("https://localhost:52125/")).toBe("https://localhost:52125");
    expect(normaliseLoopbackBaseUrl("http://[::1]:52125/api/")).toBe("http://[::1]:52125/api");
    expect(LOOPBACK_HOSTS.has("127.0.0.1")).toBe(true);
    expect(LOOPBACK_HOSTS.has("localhost")).toBe(true);
  });

  it("rejects non-loopback, non-http(s), credentials, query and fragment", () => {
    for (const value of [
      "", "   ", "http://evil.example/api", "ftp://127.0.0.1/api",
      "http://user:pass@127.0.0.1/api", "http://127.0.0.1/api?x=1",
      "http://127.0.0.1/api#frag", "not a url", 42, null, undefined,
    ]) {
      expect(normaliseLoopbackBaseUrl(value)).toBeNull();
    }
  });
});
