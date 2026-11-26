/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的云端 provider 单测：验证 listModels 字段契约、缺账号诊断、云端请求头（Bearer + X-Dumate-*）、
 *             SSE 增量、401 失效回调、错误不泄漏凭据；不引用上游源码。
 */
import { describe, it, expect, vi } from "vitest";
import { DumateAdapter } from "../src/provider";
import { CLOUD_GATEWAY_BASE_URL, CLOUD_MODEL } from "../src/contract";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";

function options(overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: "dumate",
    model: CLOUD_MODEL,
    messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
    ...overrides,
  } as unknown as GenerateOptions;
}

const encoder = new TextEncoder();
function sseResponse(chunks: readonly string[]): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]));
      else controller.close();
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

describe("DuMate cloud adapter", () => {
  it("lists only SDK-allowed fields", async () => {
    const adapter = new DumateAdapter();
    adapter.setCatalog([{
      id: "m", name: "M", cli: false, creditMultiplier: 2,
      contextWindow: 128000, maxOutputTokens: 8192, reasoningTiers: [],
      reasoning: false, multimodalFlag: null, rawFieldKeys: [],
    }]);
    expect(await adapter.listModels("dumate")).toEqual([{
      provider: "dumate", id: "m", name: "M", inputModalities: ["text"],
    }]);
    expect(await adapter.listModels("other")).toEqual([]);
  });

  it("emits an actionable, credential-free diagnostic when the pool has no account", async () => {
    const adapter = new DumateAdapter({ cloudTicket: async () => null });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.map((c) => c.type)).toEqual(["finish"]);
    const failure = (chunks[0].reason as any).failure;
    expect(failure.code).toBe("NOT_CONFIGURED");
    expect(failure.message).toContain("账号池");
    expect(JSON.stringify(chunks)).not.toContain("SECRET_VALUE");
  });

  it("sends the cloud bearer ticket and the dumate2api web headers, never prints them", async () => {
    const fetchImpl = vi.fn(async () => sseResponse([
      'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n',
      "data: [DONE]\n\n",
    ]));
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "SECRET_VALUE" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options({ system: "sys", maxTokens: 64 }))) chunks.push(chunk);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(CLOUD_GATEWAY_BASE_URL + "/chat/completions");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer SECRET_VALUE");
    expect(headers["X-Dumate-Client-Type"]).toBe("web");
    expect(headers["X-Dumate-Account-Id"]).toBe("global");
    expect(headers["X-Dumate-Inapp-Key"]).toBeUndefined();
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: CLOUD_MODEL, stream: true, max_tokens: 64,
      messages: [{ role: "system", content: "sys" }, { role: "user", content: "hello" }],
    });
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("")).toBe("hi");
    expect(chunks.at(-1)).toEqual({ type: "finish", reason: { kind: "stop" } });
  });

  it("invalidates the account ticket on 401 and does not leak the token", async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false, status: 401, body: null,
      text: async () => JSON.stringify({ error: { code: "SECRET_VALUE", message: "SECRET_VALUE" } }),
    } as unknown as Response));
    const invalidateAccount = vi.fn();
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "SECRET_VALUE" }),
      invalidateAccount,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.at(-1)).toMatchObject({ type: "finish", reason: { failure: { code: "WEB_TOKEN_INVALID", status: 401 } } });
    expect(invalidateAccount).toHaveBeenCalledWith("acc-1");
    expect(JSON.stringify(chunks)).not.toContain("SECRET_VALUE");
  });

  it("rejects models outside the cloud catalogue", async () => {
    const fetchImpl = vi.fn();
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "t" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options({ model: "ernie-cli-x" }))) chunks.push(chunk);
    expect(chunks.at(-1)).toMatchObject({ type: "finish", reason: { failure: { code: "INVALID_MODEL" } } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps a long reasoning stream alive past the old 8s deadline", async () => {
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (controller.desiredSize !== null && controller.desiredSize < 0) return;
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"reasoning_content":"思考很久"}}]}\n\n'));
        await new Promise((resolve) => setTimeout(resolve, 60));
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"结论"}}]}\n\n'));
        controller.close();
      },
    });
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, body: stream } as unknown as Response));
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "t" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      timeoutMs: 20,
    });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.filter((c) => c.type === "reasoning-delta").map((c) => c.text).join("")).toBe("思考很久");
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("")).toBe("结论");
    expect(chunks.at(-1)).toEqual({ type: "finish", reason: { kind: "stop" } });
  });

  it("returns a diagnostic instead of throwing on a network failure", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("connection refused"); });
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "SECRET_VALUE" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.at(-1)).toEqual({ type: "finish", reason: { kind: "error", failure: expect.objectContaining({ code: "TRANSPORT_ERROR", message: expect.stringContaining("connection refused") }) } });
    expect(JSON.stringify(chunks)).not.toContain("SECRET_VALUE");
  });
});
