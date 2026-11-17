/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的 provider 单测：验证 listModels 字段契约、缺配置中文诊断、SSE 增量、归属头与错误不泄漏凭据；不引用上游源码。
 */
import { describe, it, expect, vi } from "vitest";
import { DumateAdapter, DUMATE_BASE_URL_ENV, DUMATE_INAPP_KEY_ENV, DUMATE_CONFIG_TIMEOUT_ENV } from "../src/provider";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";

function options(overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: "dumate",
    model: "ernie-cli-x",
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

describe("DuMate adapter", () => {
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

  it("emits an actionable, credential-free diagnostic when configuration is missing", async () => {
    const adapter = new DumateAdapter({ env: () => undefined });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.map((c) => c.type)).toEqual(["finish"]);
    const failure = (chunks[0].reason as any).failure;
    expect(failure.code).toBe("NOT_CONFIGURED");
    expect(failure.message).toContain(DUMATE_BASE_URL_ENV);
    expect(failure.message).toContain(DUMATE_INAPP_KEY_ENV);
    expect(JSON.stringify(chunks)).not.toContain("SECRET_VALUE");
  });

  it("adds attribution headers and the local inapp key, never prints them", async () => {
    const fetchImpl = vi.fn(async () => sseResponse([
      'data: {"choices":[{"delta":{"content":"hi"}}]}\n\n',
      "data: [DONE]\n\n",
    ]));
    const env = (name: string) => ({
      [DUMATE_BASE_URL_ENV]: "http://127.0.0.1:1234/api/qianfanproxy/v1",
      [DUMATE_INAPP_KEY_ENV]: "SECRET_VALUE",
    } as Record<string, string>)[name];
    const adapter = new DumateAdapter({ env, fetchImpl: fetchImpl as unknown as typeof fetch });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options({ system: "sys", maxTokens: 64 }))) chunks.push(chunk);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:1234/api/qianfanproxy/v1/chat/completions");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["user-agent"]).toContain("deepseek-harness");
    expect(headers["X-Dumate-Inapp-Key"]).toBe("SECRET_VALUE");
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "ernie-cli-x", stream: true, max_tokens: 64,
      messages: [{ role: "system", content: "sys" }, { role: "user", content: "hello" }],
    });
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("")).toBe("hi");
    expect(chunks.at(-1)).toEqual({ type: "finish", reason: { kind: "stop" } });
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
    const env = (name: string) => ({
      [DUMATE_BASE_URL_ENV]: "http://127.0.0.1:1234",
      [DUMATE_INAPP_KEY_ENV]: "SECRET_VALUE",
      [DUMATE_CONFIG_TIMEOUT_ENV]: "20",
    } as Record<string, string>)[name];
    const adapter = new DumateAdapter({ env, fetchImpl: fetchImpl as unknown as typeof fetch, timeoutMs: 20 });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.filter((c) => c.type === "reasoning-delta").map((c) => c.text).join("")).toBe("思考很久");
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("")).toBe("结论");
    expect(chunks.at(-1)).toEqual({ type: "finish", reason: { kind: "stop" } });
  });
  it("returns a diagnostic instead of throwing on a network failure", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("connection refused"); });
    const env = (name: string) => ({
      [DUMATE_BASE_URL_ENV]: "http://127.0.0.1:1",
      [DUMATE_INAPP_KEY_ENV]: "SECRET_VALUE",
    } as Record<string, string>)[name];
    const adapter = new DumateAdapter({ env, fetchImpl: fetchImpl as unknown as typeof fetch });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks.at(-1)).toEqual({ type: "finish", reason: { kind: "error", failure: expect.objectContaining({ code: "TRANSPORT_ERROR", message: expect.stringContaining("connection refused") }) } });
    expect(JSON.stringify(chunks)).not.toContain("SECRET_VALUE");
  });
});
