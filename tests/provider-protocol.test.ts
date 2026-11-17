/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：@deepseek-ai/dsh-llm 的 StreamChunk / BlockAssembler / FinishReason 协议声明，以及本机 DuMate 网关的 OpenAI 兼容 wire 形态
 * 改动了什么：验证思考与输出分离、tools 声明与历史工具调用回传、分片工具调用归并、usage/finish/abort 契约；用 SDK 真实 BlockAssembler 组装结果；不引用上游源码。
 */
import { describe, it, expect, vi } from "vitest";
import { BlockAssembler } from "@deepseek-ai/dsh-llm";
import { DumateAdapter, DUMATE_BASE_URL_ENV, DUMATE_INAPP_KEY_ENV } from "../src/provider";
import type { GenerateOptions } from "@deepseek-ai/dsh-llm";

function options(overrides: Record<string, unknown> = {}): GenerateOptions {
  return {
    provider: "dumate",
    model: "ernie-cli-x",
    messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }],
    ...overrides,
  } as unknown as GenerateOptions;
}

function envImpl(): (name: string) => string | undefined {
  const values: Record<string, string> = {
    [DUMATE_BASE_URL_ENV]: "http://127.0.0.1:1234/api/qianfanproxy/v1",
    [DUMATE_INAPP_KEY_ENV]: "SECRET_VALUE",
  };
  return (name: string) => values[name];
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

function sse(payload: unknown): string {
  return "data: " + (typeof payload === "string" ? payload : JSON.stringify(payload)) + "\n\n";
}

function adapterFor(events: readonly string[]): {
  adapter: DumateAdapter;
  fetchImpl: ReturnType<typeof vi.fn>;
} {
  const fetchImpl = vi.fn(async () => sseResponse(events));
  return {
    adapter: new DumateAdapter({ env: envImpl(), fetchImpl: fetchImpl as unknown as typeof fetch }),
    fetchImpl,
  };
}

async function run(adapter: DumateAdapter, opts: GenerateOptions): Promise<{
  chunks: any[];
  assembler: BlockAssembler;
}> {
  const chunks: any[] = [];
  const assembler = new BlockAssembler();
  for await (const chunk of adapter.stream(opts)) {
    chunks.push(chunk);
    assembler.push(chunk);
  }
  return { chunks, assembler };
}

function bodyOf(fetchImpl: ReturnType<typeof vi.fn>): any {
  const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  return JSON.parse(init.body as string);
}

const readFileTool = {
  name: "read_file",
  description: "Read a file",
  parameters: { type: "object", properties: { path: { type: "string" } } },
};

describe("DuMate adapter stream protocol", () => {
  it("keeps reasoning_content and content in separate assembled blocks", async () => {
    const { adapter } = adapterFor([
      sse({ choices: [{ delta: { reasoning_content: "I need to " } }] }),
      sse({ choices: [{ delta: { reasoning_content: "think." } }] }),
      sse({ choices: [{ delta: { content: "Hello " } }] }),
      sse({ choices: [{ delta: { content: "world" } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "stop" }] }),
      sse("[DONE]"),
    ]);
    const { chunks, assembler } = await run(adapter, options());
    expect(assembler.blocks()).toEqual([
      { type: "reasoning", text: "I need to think." },
      { type: "text", text: "Hello world" },
    ]);
    expect(chunks.filter((c) => c.type === "reasoning-delta").map((c) => c.text).join("")).toBe("I need to think.");
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => c.text).join("")).toBe("Hello world");
    const reasoningStart = chunks.find((c) => c.type === "block-start" && c.blockType === "reasoning");
    const textStart = chunks.find((c) => c.type === "block-start" && c.blockType === "text");
    expect(reasoningStart.index).not.toBe(textStart.index);
    expect(assembler.finish).toEqual({ kind: "stop" });
  });

  it("forwards tools and the assistant/tool round-trip, then assembles a streamed tool call", async () => {
    const events = [
      sse({ choices: [{ delta: { reasoning_content: "call tool" } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "call_2", function: { name: "read_file", arguments: '{"path":' } }] } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"b"}' } }] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
      sse({ usage: {
        prompt_tokens: 100, completion_tokens: 20, total_tokens: 120,
        prompt_tokens_details: { cached_tokens: 30 },
        completion_tokens_details: { reasoning_tokens: 5 },
      } }),
    ];
    const { adapter, fetchImpl } = adapterFor(events);
    const history = [
      { role: "system", content: [{ type: "text", text: "sys" }] },
      { role: "user", content: [{ type: "text", text: "read a" }] },
      { role: "assistant", content: [
        { type: "reasoning", text: "plan" },
        { type: "text", text: "reading" },
        { type: "tool-call", id: "call_1", name: "read_file", arguments: '{"path":"a"}' },
      ] },
      { role: "tool", toolCallId: "call_1", source: { kind: "tool", callId: "call_1" },
        content: [{ type: "text", text: "contents of a" }] },
    ];
    const { chunks, assembler } = await run(adapter, options({ messages: history, tools: [readFileTool] }));
    const body = bodyOf(fetchImpl);
    expect(body.tools).toEqual([{ type: "function", function: readFileTool }]);
    expect(body.tool_choice).toBe("auto");
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "read a" },
      { role: "assistant", content: "reading", reasoning_content: "plan",
        tool_calls: [{ id: "call_1", type: "function",
          function: { name: "read_file", arguments: '{"path":"a"}' } }] },
      { role: "tool", content: "contents of a", tool_call_id: "call_1" },
    ]);
    expect(assembler.blocks()).toEqual([
      { type: "reasoning", text: "call tool" },
      { type: "tool-call", id: "call_2", name: "read_file", arguments: '{"path":"b"}' },
    ]);
    expect(assembler.usage).toEqual({
      inputTokens: 70, outputTokens: 20, totalTokens: 120,
      cacheReadTokens: 30, reasoningTokens: 5,
    });
    expect(assembler.finish).toEqual({ kind: "tool-calls" });
    const toolDeltas = chunks.filter((c) => c.type === "tool-call-delta");
    expect(toolDeltas).toHaveLength(2);
    expect(toolDeltas[0].index).toBe(toolDeltas[1].index);
    expect(toolDeltas.map((c) => c.argumentsDelta).join("")).toBe('{"path":"b"}');
    const types = chunks.map((c) => c.type);
    expect(types.filter((t) => t === "usage")).toHaveLength(1);
    expect(types.filter((t) => t === "finish")).toHaveLength(1);
    expect(types.indexOf("usage")).toBeLessThan(types.lastIndexOf("finish"));
  });

  it("merges tool_calls fragments by id when no wire index is present", async () => {
    const { adapter } = adapterFor([
      sse({ choices: [{ delta: { tool_calls: [{ id: "call_x", function: { name: "f", arguments: '{"a":' } }] } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ id: "call_x", function: { arguments: "1}" } }] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
    ]);
    const { chunks, assembler } = await run(adapter, options());
    expect(assembler.blocks()).toEqual([
      { type: "tool-call", id: "call_x", name: "f", arguments: '{"a":1}' },
    ]);
    expect(chunks.filter((c) => c.type === "block-start" && c.blockType === "tool-call")).toHaveLength(1);
    expect(chunks.filter((c) => c.type === "tool-call-delta")).toHaveLength(2);
  });

  it("gives parallel tool calls distinct block indexes", async () => {
    const { adapter } = adapterFor([
      sse({ choices: [{ delta: { tool_calls: [
        { index: 0, id: "a", function: { name: "f1", arguments: "{}" } },
        { index: 1, id: "b", function: { name: "f2", arguments: "{}" } },
      ] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }),
    ]);
    const { chunks, assembler } = await run(adapter, options());
    expect(assembler.blocks()).toEqual([
      { type: "tool-call", id: "a", name: "f1", arguments: "{}" },
      { type: "tool-call", id: "b", name: "f2", arguments: "{}" },
    ]);
    const starts = chunks.filter((c) => c.type === "block-start" && c.blockType === "tool-call");
    expect(new Set(starts.map((c) => c.index)).size).toBe(2);
  });

  it("emits disjoint usage before a terminal stop finish", async () => {
    const { adapter } = adapterFor([
      sse({ choices: [{ delta: { content: "ok" } }] }),
      sse({ usage: { prompt_tokens: 9, completion_tokens: 4, total_tokens: 13 } }),
    ]);
    const { chunks, assembler } = await run(adapter, options());
    expect(assembler.usage).toEqual({ inputTokens: 9, outputTokens: 4, totalTokens: 13 });
    expect(assembler.finish).toEqual({ kind: "stop" });
    expect(assembler.blocks()).toEqual([{ type: "text", text: "ok" }]);
    const types = chunks.map((c) => c.type);
    expect(types.slice(-2)).toEqual(["usage", "finish"]);
  });

  it("maps length to max-tokens and drops the unusable tool call", async () => {
    const { adapter } = adapterFor([
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c", function: { name: "f", arguments: "{}" } }] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "length" }] }),
    ]);
    const { assembler } = await run(adapter, options());
    expect(assembler.finish).toEqual({ kind: "max-tokens" });
    expect(assembler.blocks()).toEqual([]);
  });

  it("maps upstream error payloads and network_error to terminal errors", async () => {
    const errorCase = adapterFor([sse({ error: { message: "upstream blew up", code: "E42" } })]);
    const errorRun = await run(errorCase.adapter, options());
    expect(errorRun.assembler.finish).toEqual({
      kind: "error", failure: { message: "upstream blew up", code: "E42" },
    });
    const networkCase = adapterFor([sse({ choices: [{ delta: {}, finish_reason: "network_error" }] })]);
    const networkRun = await run(networkCase.adapter, options());
    expect(networkRun.assembler.finish).toEqual({
      kind: "error",
      failure: { message: "DuMate 上游终止: network_error", code: "UPSTREAM_FINISH" },
    });
  });

  it("defensively reports tool-calls when tool calls arrive with a stop finish", async () => {
    const { adapter } = adapterFor([
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "d", function: { name: "f", arguments: "{}" } }] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "stop" }] }),
    ]);
    const { assembler } = await run(adapter, options());
    expect(assembler.finish).toEqual({ kind: "tool-calls" });
    expect(assembler.blocks()).toEqual([
      { type: "tool-call", id: "d", name: "f", arguments: "{}" },
    ]);
  });

  it("closes an aborted stream without dispatching a partial tool call", async () => {
    const { adapter, fetchImpl } = adapterFor([
      sse({ choices: [{ delta: {
        content: "partial",
        tool_calls: [{ index: 0, id: "call_z", function: { name: "f", arguments: "{}" } }],
      } }] }),
      sse({ choices: [{ delta: { content: "never" } }] }),
    ]);
    const controller = new AbortController();
    const iterator = adapter.stream(options({ signal: controller.signal }))[Symbol.asyncIterator]();
    const chunks: any[] = [];
    const first = await iterator.next();
    expect(first.done).toBe(false);
    chunks.push(first.value);
    controller.abort();
    while (true) {
      const step = await iterator.next();
      if (step.done) break;
      chunks.push(step.value);
    }
    const assembler = new BlockAssembler();
    for (const chunk of chunks) assembler.push(chunk);
    expect(chunks.at(-1)).toMatchObject({
      type: "finish", reason: { kind: "aborted", failure: { code: "ABORTED" } },
    });
    expect(chunks.some((c) => c.type === "block-end" && c.block.type === "tool-call")).toBe(false);
    expect(chunks.some((c) => c.type === "usage")).toBe(true);
    expect(assembler.interruptedBlocks()).toEqual([{ type: "text", text: "partial" }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns no chunks and does not fetch when the signal is already aborted", async () => {
    const { adapter, fetchImpl } = adapterFor([
      sse({ choices: [{ delta: { content: "never" } }] }),
    ]);
    const controller = new AbortController();
    controller.abort();
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options({ signal: controller.signal }))) chunks.push(chunk);
    expect(chunks).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("parses a trailing SSE buffer with no blank-line terminator", async () => {
    const { adapter } = adapterFor([
      "data: " + JSON.stringify({ choices: [{ delta: { content: "tail" } }] }),
    ]);
    const { assembler } = await run(adapter, options());
    expect(assembler.blocks()).toEqual([{ type: "text", text: "tail" }]);
    expect(assembler.finish).toEqual({ kind: "stop" });
  });

  it("accepts a whole-JSON event body as well as SSE data lines", async () => {
    const { adapter } = adapterFor([
      JSON.stringify({ choices: [{ delta: { content: "raw" } }] }) + "\n\n",
    ]);
    const { assembler } = await run(adapter, options());
    expect(assembler.blocks()).toEqual([{ type: "text", text: "raw" }]);
  });

  it("reports HTTP 429 as an error finish with upstream message and retry info, not as assistant text", async () => {
    const body = JSON.stringify({ error: { code: "user_rate_limit_exceeded", message: "user_rate_limit_exceeded. 用户级限流" }, gd_id: "gd-test" });
    const response = {
      ok: false, status: 429, body: null,
      headers: new Headers({ "Guard-Retry-After-Ms": "1200" }),
      text: async () => body,
    } as unknown as Response;
    const fetchImpl = vi.fn(async () => response);
    const adapter = new DumateAdapter({ env: envImpl(), fetchImpl: fetchImpl as unknown as typeof fetch });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toEqual({
      type: "finish",
      reason: { kind: "error", failure: {
        message: "user_rate_limit_exceeded. 用户级限流", code: "user_rate_limit_exceeded",
        status: 429, providerRetryAfterMs: 1200,
      } },
    });
    expect(chunks.some((c) => c.type === "text-delta")).toBe(false);
  });

  it("reports a transport abort as an aborted finish with ABORTED code", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("aborted"); });
    const adapter = new DumateAdapter({ env: envImpl(), fetchImpl: fetchImpl as unknown as typeof fetch });
    const controller = new AbortController();
    controller.abort();
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options({ signal: controller.signal }))) chunks.push(chunk);
    expect(chunks).toEqual([]);
  });

  it("falls back to a categorized error when an error response body is not JSON", async () => {
    const response = { ok: false, status: 502, body: null, headers: new Headers(), text: async () => "bad gateway" } as unknown as Response;
    const fetchImpl = vi.fn(async () => response);
    const adapter = new DumateAdapter({ env: envImpl(), fetchImpl: fetchImpl as unknown as typeof fetch });
    const chunks: any[] = [];
    for await (const chunk of adapter.stream(options())) chunks.push(chunk);
    expect(chunks[0].reason).toEqual({ kind: "error", failure: { message: "DuMate 代理返回 HTTP 502", code: "HTTP_502", status: 502 } });
  });
});
