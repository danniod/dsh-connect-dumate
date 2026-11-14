/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；dumate2api（MIT）；corrinehu/dsh-workbuddy-connect（MIT, Copyright (c) 2026 Corrine Hu）——连接内核的参照
 * 参考了什么：本机 DuMate 回环代理的 OpenAI 兼容 /chat/completions 流式调用；dsh-llm 的 LlmAdapter 抽象（listModels / stream）、StreamChunk 与 FinishReason 协议
 * 改动了什么：不复制上游源码，只以 POST 转发纯文本/系统消息并解析 SSE；每个 provider 请求合并 attributionHeaders()；
 *             凭据仅从进程环境读取、不打印不落盘；凭据未配置时返回可操作的诊断文本而非抛裸露错误；
 *             listModels 只返回 SDK 允许的字段；工具/图片等未实现能力明确不伪造。
 */
import { LlmAdapter, attributionHeaders, type GenerateOptions, type LlmModelInfo, type StreamChunk } from "@deepseek-ai/dsh-llm";
import { DUMATE_PROVIDER, PLUGIN_NAME } from "./contract";
import type { DumateModel } from "./contract";

export const DUMATE_BASE_URL_ENV = "DUMATE_BASE_URL";
export const DUMATE_INAPP_KEY_ENV = "DUMATE_INAPP_KEY";
export const DUMATE_CONFIG_PATH_ENV = "DUMATE_CONFIG_PATH";
export const DUMATE_CONFIG_TIMEOUT_ENV = "DUMATE_CONFIG_TIMEOUT_MS";
export const DEFAULT_CONFIG_PATH = "/v3/config";
export const DEFAULT_CONFIG_TIMEOUT_MS = 8000;

export interface DumateProviderOptions {
  /** 显式注入的取环境函数；缺省读 process.env，便于测试且不触碰宿主凭据。 */
  env?: (name: string) => string | undefined;
  /** 显式注入的 fetch；缺省用全局 fetch。 */
  fetchImpl?: typeof fetch;
  /** 显式注入的目录读取；保留给宿主侧装配使用。 */
  catalog?: () => Promise<readonly DumateModel[]>;
  /** 超时毫秒，缺省 8000，可用 DUMATE_CONFIG_TIMEOUT_MS 覆盖。 */
  timeoutMs?: number;
}

function readEnv(options: DumateProviderOptions, name: string): string | undefined {
  return (options.env ?? ((key: string) => process.env[key]))(name);
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) => {
      if (!block || typeof block !== "object") return "";
      const part = block as { type?: unknown; text?: unknown };
      return part.type === "text" && typeof part.text === "string" ? part.text : "";
    })
    .filter((text: string) => text.length > 0)
    .join("\n");
}

function toUpstreamMessages(options: GenerateOptions): { role: string; content: string }[] {
  const result: { role: string; content: string }[] = [];
  if (typeof options.system === "string" && options.system.length > 0) {
    result.push({ role: "system", content: options.system });
  }
  for (const message of options.messages) {
    const role = (message as { role?: unknown }).role;
    if (role !== "user" && role !== "assistant" && role !== "system" && role !== "developer" && role !== "tool") continue;
    const mapped = role === "developer" || role === "tool" ? "user" : role;
    const text = messageText((message as { content?: unknown }).content);
    if (text.length > 0) result.push({ role: mapped, content: text });
  }
  return result;
}

function sseDataLines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.startsWith("data:"));
}

function deltaOf(payload: string): string {
  if (payload === "[DONE]") return "";
  try {
    const parsed = JSON.parse(payload) as { choices?: { delta?: { content?: unknown; reasoning_content?: unknown } }[] };
    const delta = parsed.choices?.[0]?.delta;
    if (!delta) return "";
    if (typeof delta.content === "string") return delta.content;
    if (typeof delta.reasoning_content === "string") return delta.reasoning_content;
    return "";
  } catch {
    return "";
  }
}

export class DumateAdapter extends LlmAdapter {
  private readonly options: DumateProviderOptions;
  private readonly models = new Map<string, DumateModel>();

  constructor(options: DumateProviderOptions = {}) {
    super();
    this.options = options;
  }

  setCatalog(models: readonly DumateModel[]): void {
    this.models.clear();
    for (const model of models) this.models.set(model.id, model);
  }

  providerInfo(provider: string) {
    return { id: provider, name: PLUGIN_NAME };
  }

  async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    if (provider !== DUMATE_PROVIDER) return [];
    return [...this.models.values()].map((model) => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities: ["text"] as const,
    }));
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const signal = options.signal;
    if (signal?.aborted) return;
    const baseUrl = readEnv(this.options, DUMATE_BASE_URL_ENV);
    const inappKey = readEnv(this.options, DUMATE_INAPP_KEY_ENV);
    const missing: string[] = [];
    if (!baseUrl) missing.push(DUMATE_BASE_URL_ENV);
    if (!inappKey) missing.push(DUMATE_INAPP_KEY_ENV);
    const text = missing.length > 0
      ? `DuMate 连接尚未配置：启动时会从本机已登录的 DuMate 自动读取 ${missing.join(" 与 ")}；若自动发现不可用，请在插件设置中点击「自动同步本机 DuMate」或手动填写回环地址与 Inapp Key。凭据只在进程内存中，不会打印或上传。`
      : null;
    const chunks: StreamChunk[] = text === null
      ? []
      : [
          { type: "block-start", index: 0, blockType: "text" },
          { type: "text-delta", index: 0, text },
          { type: "block-end", index: 0, block: { type: "text", text } },
          { type: "usage", usage: { inputTokens: 0, outputTokens: 0 } },
          { type: "finish", reason: { kind: "stop" } },
        ];
    if (text !== null) {
      for (const chunk of chunks) {
        if (signal?.aborted) return;
        yield chunk;
      }
      return;
    }
    const timeoutMs = Number(readEnv(this.options, DUMATE_CONFIG_TIMEOUT_ENV) ?? this.options.timeoutMs ?? DEFAULT_CONFIG_TIMEOUT_MS);
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_CONFIG_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetchImpl(new URL("chat/completions", baseUrl!.endsWith("/") ? baseUrl! : baseUrl! + "/").toString(), {
        method: "POST",
        headers: {
          ...attributionHeaders(),
          "content-type": "application/json",
          accept: "text/event-stream",
          "X-Dumate-Inapp-Key": inappKey!,
        },
        body: JSON.stringify({
          model: options.model,
          messages: toUpstreamMessages(options),
          stream: true,
          ...(options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens }),
          ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
          ...(options.stop === undefined ? {} : { stop: options.stop }),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const detail = signal?.aborted ? "请求已取消" : `无法连接本机 DuMate 代理（${error instanceof Error ? error.message : String(error)}）`;
      yield* diagnostic(detail, signal);
      return;
    }
    if (!response.ok || !response.body) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      yield* diagnostic(`DuMate 代理返回 HTTP ${response.status}`, signal);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let index = 0;
    let started = false;
    let finalText = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal?.aborted) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";
        for (const event of events) {
          for (const line of sseDataLines(event)) {
            const delta = deltaOf(line.slice(5).trim());
            if (!delta) continue;
            if (!started) {
              started = true;
              yield { type: "block-start", index, blockType: "text" };
            }
            finalText += delta;
            yield { type: "text-delta", index, text: delta };
          }
        }
      }
      if (started) yield { type: "block-end", index, block: { type: "text", text: finalText } };
      yield { type: "usage", usage: { inputTokens: 0, outputTokens: 0 } };
      yield { type: "finish", reason: { kind: "stop" } };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reader.releaseLock();
    }
  }
}

async function* diagnostic(text: string, signal?: AbortSignal): AsyncIterable<StreamChunk> {
  if (signal?.aborted) return;
  yield { type: "block-start", index: 0, blockType: "text" };
  yield { type: "text-delta", index: 0, text };
  yield { type: "block-end", index: 0, block: { type: "text", text } };
  yield { type: "usage", usage: { inputTokens: 0, outputTokens: 0 } };
  yield { type: "finish", reason: { kind: "stop" } };
}
