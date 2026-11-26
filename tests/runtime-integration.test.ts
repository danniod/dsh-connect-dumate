/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：@deepseek-ai/dsh-llm 的 LlmRuntime / BlockAssembler / 消息构造器声明，以及 DuMate 云端的 OpenAI 兼容 wire 形态
 * 改动了什么：经真实 LlmRuntime 的注册、投影与流入口，验证云端取票后宿主把 tools 与工具历史交给 DuMate adapter，
 *             且 SDK 把流式响应组装为分离的推理/正文/工具调用块；不触碰真实宿主、网络或凭据。
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  BlockAssembler,
  LlmRuntime,
  ToolCallId,
  createUserMessage,
  createSystemMessage,
  createAssistantMessage,
  createToolResultMessage,
  createDeveloperMessage,
} from "@deepseek-ai/dsh-llm";
import { Context } from "@deepseek-ai/cordis";
import { DumateAdapter } from "../src/provider";
import { CLOUD_MODEL } from "../src/contract";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";

const EOL = String.fromCharCode(10);
const encoder = new TextEncoder();
const ARGS = JSON.stringify({ path: "a.txt" });
const ARGS_HEAD = ARGS.slice(0, 9);
const ARGS_TAIL = ARGS.slice(9);

function sse(payload: unknown): string {
  return "data: " + (typeof payload === "string" ? payload : JSON.stringify(payload)) + EOL + EOL;
}

function sseResponse(events: readonly string[]): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < events.length) controller.enqueue(encoder.encode(events[i++]));
      else controller.close();
    },
  });
  return { ok: true, status: 200, body } as unknown as Response;
}

interface Fixture {
  runtime: LlmRuntime;
  fetchImpl: ReturnType<typeof vi.fn>;
  release: () => void;
}

let active: Fixture | null = null;

function use(events: readonly string[]): Fixture {
  const fetchImpl = vi.fn(async () => sseResponse(events));
  const adapter = new DumateAdapter({
    cloudTicket: async () => ({ accountId: "acc-1", token: "SECRET_VALUE" }),
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
  const runtime = new LlmRuntime(new Context());
  const release = runtime.registerAdapter(["dumate"], adapter);
  active = { runtime, fetchImpl, release };
  return active;
}

afterEach(() => {
  if (active) {
    active.release();
    active = null;
  }
});

function bodyOf(fetchImpl: ReturnType<typeof vi.fn>, call = 0): any {
  const [, init] = fetchImpl.mock.calls[call] as unknown as [string, RequestInit];
  return JSON.parse(init.body as string);
}

function headersOf(fetchImpl: ReturnType<typeof vi.fn>, call = 0): Record<string, string> {
  const [, init] = fetchImpl.mock.calls[call] as unknown as [string, RequestInit];
  return init.headers as Record<string, string>;
}

async function collect(runtime: LlmRuntime, opts: GenerateOptions): Promise<{ chunks: any[]; assembler: BlockAssembler }> {
  const chunks: any[] = [];
  const assembler = new BlockAssembler();
  for await (const chunk of runtime.stream(opts)) {
    chunks.push(chunk);
    assembler.push(chunk);
  }
  return { chunks, assembler };
}

const readFileTool = {
  name: "read_file",
  description: "Read a file",
  parameters: { type: "object", properties: { path: { type: "string" } } },
};

function user(text: string) {
  return createUserMessage({ content: [{ type: "text", text }], source: { kind: "user" } });
}

describe("DuMate cloud adapter through real LlmRuntime", () => {
  it("exposes the dumate provider and forwards tools + rendered system prompt on the wire", async () => {
    const f = use([
      sse({ choices: [{ delta: { content: "ok" }, finish_reason: "stop" }] }),
      sse("[DONE]"),
    ]);
    expect(f.runtime.listProviders()).toEqual([{ id: "dumate", name: "DuMate" }]);
    const { assembler } = await collect(f.runtime, {
      provider: "dumate",
      model: CLOUD_MODEL,
      system: "RENDERED SYSTEM",
      messages: [createSystemMessage("SYS"), user("list files")],
      tools: [readFileTool],
    } as GenerateOptions);
    const body = bodyOf(f.fetchImpl);
    expect(body.tools).toEqual([{ type: "function", function: readFileTool }]);
    expect(body.tool_choice).toBe("auto");
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.messages[0]).toEqual({ role: "system", content: "RENDERED SYSTEM" });
    expect(body.messages[1]).toEqual({ role: "system", content: "SYS" });
    expect(body.messages[2]).toEqual({ role: "user", content: "list files" });
    expect(headersOf(f.fetchImpl).Authorization).toBe("Bearer SECRET_VALUE");
    expect(headersOf(f.fetchImpl)["X-Dumate-Client-Type"]).toBe("web");
    expect(headersOf(f.fetchImpl)["X-Dumate-Account-Id"]).toBe("global");
    expect(headersOf(f.fetchImpl)["X-Dumate-Inapp-Key"]).toBeUndefined();
    expect(assembler.finish).toEqual({ kind: "stop" });
  });

  it("separates reasoning, text and a streamed tool call through the SDK assembler", async () => {
    const f = use([
      sse({ choices: [{ delta: { reasoning_content: "I should " } }] }),
      sse({ choices: [{ delta: { reasoning_content: "read the file." } }] }),
      sse({ choices: [{ delta: { content: "On it." } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "read_file", arguments: ARGS_HEAD } }] } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ARGS_TAIL } }] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 9, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 2 }, completion_tokens_details: { reasoning_tokens: 1 }, total_tokens: 13 } }),
      sse("[DONE]"),
    ]);
    const { chunks, assembler } = await collect(f.runtime, {
      provider: "dumate",
      model: CLOUD_MODEL,
      messages: [user("read a.txt")],
      tools: [readFileTool],
      maxTokens: 256,
    } as GenerateOptions);
    expect(assembler.blocks()).toEqual([
      { type: "reasoning", text: "I should read the file." },
      { type: "text", text: "On it." },
      { type: "tool-call", id: "call_1", name: "read_file", arguments: ARGS },
    ]);
    expect(assembler.finish).toEqual({ kind: "tool-calls" });
    expect(assembler.usage).toEqual({ inputTokens: 7, outputTokens: 4, totalTokens: 13, cacheReadTokens: 2, reasoningTokens: 1 });
    const types = chunks.map((c) => c.type);
    expect(types.indexOf("usage")).toBeLessThan(types.lastIndexOf("finish"));
    expect(types.at(-1)).toBe("finish");
    const message = assembler.message({ provider: "dumate", model: CLOUD_MODEL });
    expect(message.role).toBe("assistant");
    expect(message.content).toEqual(assembler.blocks());
    expect(bodyOf(f.fetchImpl).max_tokens).toBe(256);
  });

  it("replays assistant tool_calls and the tool result while the runtime strips developer messages", async () => {
    const f = use([
      sse({ choices: [{ delta: { content: "done" }, finish_reason: "stop" }] }),
      sse("[DONE]"),
    ]);
    const assistant = createAssistantMessage({
      content: [
        { type: "reasoning", text: "thinking" },
        { type: "tool-call", id: ToolCallId("call_1"), name: "read_file", arguments: ARGS },
      ],
      source: { provider: "dumate", model: CLOUD_MODEL },
    });
    const messages = [
      createSystemMessage("SYS"),
      user("read a.txt"),
      assistant,
      createToolResultMessage({ callId: ToolCallId("call_1"), content: [{ type: "text", text: "FILE BODY" }], isError: false }),
      createDeveloperMessage({ content: [{ type: "text", text: "DEV HINT" }], source: { kind: "user" } }),
      user("summarize"),
    ];
    await collect(f.runtime, { provider: "dumate", model: CLOUD_MODEL, messages, tools: [readFileTool] } as GenerateOptions);
    const body = bodyOf(f.fetchImpl);
    expect(body.messages.map((m: any) => m.role)).toEqual(["system", "user", "assistant", "tool", "user"]);
    expect(body.messages.some((m: any) => m.content === "DEV HINT")).toBe(false);
    expect(body.messages[2]).toEqual({
      role: "assistant",
      content: "",
      reasoning_content: "thinking",
      tool_calls: [{ id: "call_1", type: "function", function: { name: "read_file", arguments: ARGS } }],
    });
    expect(body.messages[3]).toEqual({ role: "tool", content: "FILE BODY", tool_call_id: "call_1" });
  });

  it("maps an upstream error payload to a terminal error chunk exposed by the runtime", async () => {
    const f = use([
      sse({ choices: [{ delta: { content: "partial" } }] }),
      sse({ error: { message: "quota exceeded", code: "QUOTA" } }),
      sse({ choices: [{ delta: {}, finish_reason: "stop" }] }),
      sse("[DONE]"),
    ]);
    const { assembler } = await collect(f.runtime, {
      provider: "dumate",
      model: CLOUD_MODEL,
      messages: [user("hi")],
    } as GenerateOptions);
    expect(assembler.finish).toEqual({ kind: "error", failure: { message: "quota exceeded", code: "QUOTA" } });
    expect(assembler.blocks()).toEqual([{ type: "text", text: "partial" }]);
  });
});
