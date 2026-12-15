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

/** mm/text 通道下的目录项：input 都实测含 image，差别在 tool_result 是否声明 image。 */
function imageModel(track: "text" | "mm", level: "L0" | "L1" | "L2") {
  return {
    id: "dm-auto-model/" + track + "." + level,
    name: "Auto " + track + level,
    cli: false, creditMultiplier: null,
    contextWindow: 1000000, maxOutputTokens: 384000,
    reasoningTiers: [], reasoning: false, multimodalFlag: true,
    rawFieldKeys: [], auto: { track, level }, autoGroup: null,
  };
}

describe("DuMate cloud adapter", () => {
  it("lists only SDK-allowed fields", async () => {
    const adapter = new DumateAdapter();
    adapter.setCatalog([{
      id: "m", name: "M", cli: false, creditMultiplier: 2,
      contextWindow: 128000, maxOutputTokens: 8192, reasoningTiers: [],
      reasoning: false, multimodalFlag: null, rawFieldKeys: [],
      auto: null, autoGroup: null,
    }]);
    expect(await adapter.listModels("dumate")).toEqual([{
      provider: "dumate", id: "m", name: "M · x2", inputModalities: ["text"],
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

  it("tells the user to sign in again when the session expired, not that no account exists", async () => {
    const adapter = new DumateAdapter({ cloudTicket: async () => ({ sessionExpired: true }) });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    const failure = (chunks[0].reason as any).failure;
    expect(failure.code).toBe("SESSION_EXPIRED");
    expect(failure.message).toContain("重新登录");
    expect(failure.message).not.toContain("账号池");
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

  it("exposes one entry per auto channel with only that channel's real tiers", async () => {
    const adapter = new DumateAdapter({ autoLevels: () => ({ text: "L1", mm: "L0" }) });
    adapter.setCatalog(["text", "mm"].flatMap((track) => ["L0", "L1", "L2"].map((level) => ({
      id: "dm-auto-model/" + track + "." + level,
      name: "Auto " + track + level,
      cli: false, creditMultiplier: null,
      contextWindow: 1000000, maxOutputTokens: 384000,
      reasoningTiers: [], reasoning: false, multimodalFlag: track === "mm",
      rawFieldKeys: [], auto: { track, level }, autoGroup: null,
    }))) as never);

    // 文本与多模态通道都公布三档，默认取各自在设置里的档位。
    const text = await adapter.resolveModel("dumate", "dm-auto-model/text");
    expect(text.reasoning?.efforts.map((effort) => String(effort.id))).toEqual(["L0", "L1", "L2"]);
    expect(text.reasoning?.efforts.map((effort) => effort.name)).toEqual([
      "Standard", "Turbo（会员）", "Ultra（会员）",
    ]);
    expect(String(text.reasoning?.defaultEffort)).toBe("L1");
    const mm = await adapter.resolveModel("dumate", "dm-auto-model/mm");
    expect(mm.reasoning?.efforts.map((effort) => String(effort.id))).toEqual(["L0", "L1", "L2"]);
    expect(mm.reasoning?.efforts.map((effort) => effort.name)).toEqual([
      "Standard", "Turbo（会员）", "Ultra（会员）",
    ]);
    expect(String(mm.reasoning?.defaultEffort)).toBe("L0");
    // 真实子 id 不是自动条目：既不折叠也不带推理等级。
    expect((await adapter.resolveModel("dumate", "dm-auto-model/text.L0")).reasoning).toBeUndefined();
  });

  it("routes the selector effort to the real upstream id and falls back to the saved level", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      calls.push(JSON.parse(init.body as string).model as string);
      return sseResponse(["data: [DONE]\n\n"]);
    });
    const adapter = new DumateAdapter({
      autoLevels: () => ({ text: "L2", mm: "L0" }),
      cloudTicket: async () => ({ accountId: "acc-1", token: "t" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    adapter.setCatalog(["text", "mm"].flatMap((track) => ["L0", "L1", "L2"].map((level) => ({
      id: "dm-auto-model/" + track + "." + level,
      name: "Auto " + track + level,
      cli: false, creditMultiplier: null,
      contextWindow: 1000000, maxOutputTokens: 384000,
      reasoningTiers: [], reasoning: false, multimodalFlag: null,
      rawFieldKeys: [], auto: { track, level }, autoGroup: null,
    }))) as never);

    // 多模态会话选 L2 时，真正把 mm.L2 发给上游。
    for await (const _chunk of adapter.stream(options({
      model: "dm-auto-model/mm",
      reasoningEffort: "L2" as never,
    }))) { /* drain */ }
    // 无 effort 时用该通道在设置里的持久化档位。
    for await (const _chunk of adapter.stream(options({ model: "dm-auto-model/text" }))) { /* drain */ }
    expect(calls).toEqual(["dm-auto-model/mm.L2", "dm-auto-model/text.L2"]);
  });

  it("uploads a pasted image as a data URL and keeps the rest of the text parts", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => sseResponse(["data: [DONE]\n\n"]));
    const readImageRequest = vi.fn(async () => ({
      data: new Uint8Array([1, 2, 3]),
      mediaType: "image/png",
    }));
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "t" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      attachments: () => ({ readImageRequest }),
    });
    adapter.setCatalog([imageModel("mm", "L0")]) as never;

    for await (const _chunk of adapter.stream(options({
      model: "dm-auto-model/mm",
      reasoningEffort: "L0" as never,
      messages: [{ role: "user", content: [
        { type: "text", text: "这张图里是什么" },
        { type: "image", attachment: { attachmentId: "att-1" as never, mediaType: "image/png", bytes: 3, width: 800, height: 600 } },
      ] }],
    }))) { /* drain */ }

    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.messages).toEqual([{ role: "user", content: [
      { type: "text", text: "这张图里是什么" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
    ] }]);
    expect(readImageRequest).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentId: "att-1" }),
      { width: 800, height: 600, maxBytes: 1048576 },
      undefined,
    );
  });

  it("degrades an unreadable image to a placeholder instead of failing the request", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => sseResponse(["data: [DONE]\n\n"]));
    const adapter = new DumateAdapter({
      cloudTicket: async () => ({ accountId: "acc-1", token: "t" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
      attachments: () => ({ readImageRequest: async () => { throw new Error("attachment gone"); } }),
    });
    adapter.setCatalog([imageModel("mm", "L0")]) as never;

    for await (const _chunk of adapter.stream(options({
      model: "dm-auto-model/mm",
      reasoningEffort: "L0" as never,
      messages: [{ role: "user", content: [
        { type: "image", attachment: { attachmentId: "att-2" as never, mediaType: "image/jpeg", bytes: 9, width: 40, height: 30 } },
      ] }],
    }))) { /* drain */ }

    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.messages[0].content).toBe("[image image/jpeg 40x30 id=att-2]");
  });

  it("only lets tool-result images through on the multimodal track", async () => {
    const sent = async (effort: string): Promise<string> => {
      const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => sseResponse(["data: [DONE]\n\n"]));
      const adapter = new DumateAdapter({
        cloudTicket: async () => ({ accountId: "acc-1", token: "t" }),
        fetchImpl: fetchImpl as unknown as typeof fetch,
        attachments: () => ({ readImageRequest: async () => ({ data: new Uint8Array([7]), mediaType: "image/png" }) }),
      });
      adapter.setCatalog([imageModel("text", "L0"), imageModel("mm", "L0")]) as never;
      for await (const _chunk of adapter.stream(options({
        model: "dm-auto-model/" + (effort.startsWith("mm") ? "mm" : "text"),
        reasoningEffort: (effort.startsWith("mm") ? "L0" : effort.split(".")[1]) as never,
        messages: [{ role: "tool", id: "msg-1" as never, source: { callId: "call-1" } as never, toolCallId: "call-1" as never, content: [
          { type: "text", text: "截图如下" },
          { type: "image", attachment: { attachmentId: "att-3" as never, mediaType: "image/png", bytes: 1, width: 10, height: 10 } },
        ] }],
      }))) { /* drain */ }
      return JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).messages[0].content;
    };
    // mm 档把工具结果里的图真正送上去。
    expect(await sent("mm.L0")).toEqual([
      { type: "text", text: "截图如下" },
      { type: "image_url", image_url: { url: "data:image/png;base64,Bw==" } },
    ]);
    // text 档的 tool_result 目录里没有 image，降级成占位文本，不丢这条工具结果。
    expect(await sent("text.L0")).toBe("截图如下\n[image image/png 10x10 id=att-3]");
  });
});
