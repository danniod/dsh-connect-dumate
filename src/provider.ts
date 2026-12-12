/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；dumate2api（MIT, wearetheone777）——云端 Web 传输口径
 * 参考了什么：dsh-llm 的 LlmAdapter 抽象（listModels / stream）、StreamChunk 与 FinishReason 协议；
 *             dumate2api src/web-pool.js @ db5c434 的 chat/completions 请求形态：Authorization Bearer 模型 token、
 *             无 attributionHeaders、X-Dumate-Client-Type:web、X-Dumate-Account-Id:global，仅允许 WEB 模型目录里的 id。
 * 改动了什么：0.3.0起删除本机回环代理与独立网关两套传输，只保留云端账号池取票后的 DuMate Web 直连；
 *             请求侧把系统/用户/助手/工具结果消息、助手推理与工具调用、tools 声明按 OpenAI 兼容形态转发；
 *             响应侧把 reasoning_content 解析为 reasoning 块、content 解析为 text 块、delta.tool_calls 解析为 tool-call 块，
 *             并按 finish_reason 映射 stop / tool-calls / max-tokens / error；usage 在终止 finish 之前发出；
 *             缺账号 / 传输失败 / 上游 HTTP 错误一律以标准 finish error / aborted 报告，不伪装成助手回答。
 */
import { LlmAdapter, ReasoningEffortId, type FinishReason, type GenerateOptions, type LlmModelInfo, type LlmResolvedModelInfo, type StreamChunk, type TokenUsage, type ToolCallId, type ToolSchema } from "@deepseek-ai/dsh-llm";
import { DUMATE_PROVIDER, CLOUD_GATEWAY_BASE_URL, CLOUD_MODEL, PLUGIN_NAME, autoLevelName, autoLevelsOf, autoModelId, autoTrackOfGroupId, levelOf } from "./contract";
import type { AutoLevels, AutoModelLevel, AutoModelTrack, DumateModel } from "./contract";
import { toDiscoveredModels, autoGroupModels } from "./catalog";

export interface DumateProviderOptions {
  enabledModelIds?: () => readonly string[] | undefined;
  /** 「自动」模型当前档位：宿主侧从设置里读出，缺省 text.L0。 */
  autoLevels?: () => AutoLevels | undefined;
  /** 显式注入的取环境函数；云端直连不再读环境，保留仅为兼容旧测试。 */
  env?: (name: string) => string | undefined;
  /** 显式注入的 fetch；缺省用全局 fetch。 */
  fetchImpl?: typeof fetch;
  /**
   * 云端取票：宿主侧账号池每次调用返回「当前选号账号 + 模型 token」；
   * 无可用账号返回 null，登录态失效返回 { sessionExpired: true }——两者对用户的处置完全不同。
   */
  cloudTicket?: () => Promise<{ accountId: string; token: string } | { sessionExpired: true } | null>;
  /**
   * 附件服务：mm 档把图片块读成 base64 上行时才需要。
   * 缺省时图片降级为占位文本，请求本身依然成立。
   */
  attachments?: () => AttachmentImageReader | undefined;
  /** 上游 401 时通知宿主侧账号池把该账号 token 置为失效。 */
  invalidateAccount?: (accountId: string) => void;
  /** 显式注入的目录读取；保留给宿主侧装配使用。 */
  catalog?: () => Promise<readonly DumateModel[]>;
  /** 保留给调用方显式设置；聊天流式请求不使用整体超时，以免长思考被误取消。 */
  timeoutMs?: number;
}

function readEnv(options: DumateProviderOptions, name: string): string | undefined {
  return (options.env ?? ((key: string) => process.env[key]))(name);
}

/** ToolCallId 只是编译期品牌，运行时等价于原字符串；用断言避免依赖宿主 SDK 版本的运行时导出。 */
function toolCallId(id: string): ToolCallId {
  return id as ToolCallId;
}

/**
 * 把图片块转成上游 OpenAI 兼容内容只需要附件服务里这一个方法；
 * 用结构类型声明，避免插件对外部包的运行时依赖或模块解析路径形成硬耦合。
 * 参数位用 `never`：任何一个具体 ref 类型都能传进来，实现方的真实签名依旧可赋值。
 */
export interface AttachmentImageReader {
  readImageRequest(
    ref: never,
    target: { width: number; height: number; maxBytes: number },
    signal?: AbortSignal,
  ): Promise<{ data: Uint8Array; mediaType: string }>;
}

/** 图片块里承载的持久化引用；字段口径与 dsh-attachment 的 ImageAttachmentRef 一致。 */
interface ImageRefLike {
  attachmentId: string;
  mediaType: string;
  bytes: number;
  width: number;
  height: number;
}

/** 请求期图片上限：保持源尺寸，单图不超过 1 MiB，缩放与重编码交给附件服务。 */
const REQUEST_IMAGE_MAX_BYTES = 1048576;

type UpstreamContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

/** 上行消息的内容投影所需上下文：档位是否吃图、附件服务、以及请求取消信号。 */
interface ImagePorter {
  /** 用户消息里的图是否上行：六档 input 都声明支持 image，所以恒为 true。 */
  allowImages: boolean;
  /**
   * 工具结果里的图是否上行。云端目录里只有 mm 档的 tool_result 声明了 image，
   * text 档送图会被上游拒掉或静默丢弃，所以这里必须按档位区分。
   */
  allowToolImages: boolean;
  attachments: AttachmentImageReader | undefined;
  signal: AbortSignal | undefined;
}

function blockText(content: unknown, type: "text" | "reasoning"): string {
  if (typeof content === "string") return type === "text" ? content : "";
  if (!Array.isArray(content)) return "";
  return content
    .map((block: unknown) => {
      if (!block || typeof block !== "object") return "";
      const part = block as { type?: unknown; text?: unknown };
      return part.type === type && typeof part.text === "string" ? part.text : "";
    })
    .filter((text: string) => text.length > 0)
    .join("\\n");
}

function textOf(content: unknown): string {
  return blockText(content, "text");
}

/**
 * 工具结果里能否带图，只看目录里 mm 档。
 * 上游目录把 tool_result 写成 modalities 之外的独立字段，本地 DumateModel 没有对应位，
 * 所以这里沿用唯一稳定的判据：只有 mm 通道的档位接受工具图片。
 */
function toolImagesOf(model: DumateModel | undefined): boolean {
  return model?.auto?.track === "mm";
}

function reasoningOf(content: unknown): string {
  return blockText(content, "reasoning");
}

interface UpstreamToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

function jsonArguments(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw === undefined || raw === null) return "{}";
  try {
    return JSON.stringify(raw);
  } catch {
    return "{}";
  }
}

function toolCallsOf(content: unknown): UpstreamToolCall[] {
  if (!Array.isArray(content)) return [];
  const result: UpstreamToolCall[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const part = block as { type?: unknown; id?: unknown; name?: unknown; arguments?: unknown };
    if (part.type !== "tool-call" || typeof part.id !== "string" || part.id.length === 0) continue;
    const args = jsonArguments(part.arguments);
    result.push({
      id: part.id,
      type: "function",
      function: { name: typeof part.name === "string" ? part.name : "", arguments: args },
    });
  }
  return result;
}

type UpstreamMessage = Record<string, unknown>;

/** 从图片块里取出可读的持久化引用；offloaded 块和结构不符的块都返回 null。 */
function imageRefOf(block: unknown): ImageRefLike | null {
  if (!block || typeof block !== "object") return null;
  const part = block as { type?: unknown; attachment?: unknown; offloaded?: unknown };
  if (part.type !== "image" || part.offloaded === true) return null;
  const att = part.attachment;
  if (!att || typeof att !== "object") return null;
  const ref = att as { attachmentId?: unknown; mediaType?: unknown; bytes?: unknown; width?: unknown; height?: unknown };
  if (typeof ref.attachmentId !== "string" || ref.attachmentId.length === 0) return null;
  if (typeof ref.mediaType !== "string" || ref.mediaType.length === 0) return null;
  const width = typeof ref.width === "number" && ref.width > 0 ? ref.width : 0;
  const height = typeof ref.height === "number" && ref.height > 0 ? ref.height : 0;
  if (width === 0 || height === 0) return null;
  return {
    attachmentId: ref.attachmentId,
    mediaType: ref.mediaType,
    bytes: typeof ref.bytes === "number" ? ref.bytes : 0,
    width,
    height,
  };
}

/** 图片块的模型可见占位文本：带上附件 id 与尺寸，便于模型感知「这里原本有一张图」。 */
function imagePlaceholderText(ref: ImageRefLike | null): string {
  if (ref === null) return "[image omitted]";
  return "[image " + ref.mediaType + " " + String(ref.width) + "x" + String(ref.height) + " id=" + ref.attachmentId + "]";
}

/**
 * 图片块 → OpenAI 兼容 data URL。
 * 读取失败（服务缺失、附件损坏、超限）一律返回 null，由调用方降级成占位文本，
 * 而不是让整条请求失败——丢一张图好过让用户看到一次无法解释的报错。
 */
async function imageDataUrlOf(ref: ImageRefLike, porter: ImagePorter): Promise<string | null> {
  if (porter.attachments === undefined) return null;
  try {
    const version = await porter.attachments.readImageRequest(ref as never, {
      width: ref.width,
      height: ref.height,
      maxBytes: REQUEST_IMAGE_MAX_BYTES,
    }, porter.signal);
    return "data:" + version.mediaType + ";base64," + Buffer.from(version.data).toString("base64");
  } catch {
    return null;
  }
}

/**
 * 一条消息的内容投影成上游 content。
 * 只有纯文本时退回字符串（兼容性最好）；一旦出现图片就升级成 parts 数组。
 * `allowImages` 由调用方按「用户消息 / 工具结果」分别决定：读不到图时降级成占位文本，
 * 而不是丢块或抛错——上下文完整性优先于图本身。
 */
async function contentOf(content: unknown, porter: ImagePorter, allowImages: boolean): Promise<string | UpstreamContentPart[]> {
  if (!Array.isArray(content)) return textOf(content);
  const parts: UpstreamContentPart[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const part = block as { type?: unknown; text?: unknown };
    if (part.type === "text" && typeof part.text === "string" && part.text.length > 0) {
      parts.push({ type: "text", text: part.text });
      continue;
    }
    if (part.type !== "image") continue;
    const ref = imageRefOf(block);
    const url = allowImages && ref !== null ? await imageDataUrlOf(ref, porter) : null;
    if (url === null) {
      parts.push({ type: "text", text: imagePlaceholderText(ref) });
      continue;
    }
    parts.push({ type: "image_url", image_url: { url } });
  }
  if (parts.every((part) => part.type === "text")) {
    return parts.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  }
  return parts;
}

async function toUpstreamMessages(options: GenerateOptions, porter: ImagePorter): Promise<UpstreamMessage[]> {
  const result: UpstreamMessage[] = [];
  if (typeof options.system === "string" && options.system.length > 0) {
    result.push({ role: "system", content: options.system });
  }
  for (const message of options.messages) {
    const raw = message as { role?: unknown; content?: unknown; toolCallId?: unknown; source?: { callId?: unknown } };
    const role = raw.role;
    if (role === "system" || role === "developer") {
      const text = textOf(raw.content);
      if (text.length > 0) result.push({ role: "system", content: text });
      continue;
    }
    if (role === "user") {
      const content = await contentOf(raw.content, porter, porter.allowImages);
      const empty = typeof content === "string" ? content.length === 0 : content.length === 0;
      if (!empty) result.push({ role: "user", content });
      continue;
    }
    if (role === "assistant") {
      const text = textOf(raw.content);
      const reasoning = reasoningOf(raw.content);
      const toolCalls = toolCallsOf(raw.content);
      if (text.length === 0 && reasoning.length === 0 && toolCalls.length === 0) continue;
      const entry: UpstreamMessage = { role: "assistant", content: text };
      if (reasoning.length > 0) entry.reasoning_content = reasoning;
      if (toolCalls.length > 0) entry.tool_calls = toolCalls;
      result.push(entry);
      continue;
    }
    if (role === "tool") {
      // 工具结果里的图片是 mm 档存在的理由：text 档把它降级成占位文本。
      const content = await contentOf(raw.content, porter, porter.allowToolImages);
      const sourceId = raw.source && typeof raw.source.callId === "string" ? raw.source.callId : "";
      const id = typeof raw.toolCallId === "string" && raw.toolCallId.length > 0 ? raw.toolCallId : sourceId;
      const payload = typeof content === "string"
        ? (content.length > 0 ? content : "(no tool output)")
        : content;
      result.push({ role: "tool", content: payload, tool_call_id: id });
      continue;
    }
  }
  return result;
}

function toUpstreamTools(tools: readonly ToolSchema[] | undefined): UpstreamMessage {
  if (!tools || tools.length === 0) return {};
  return {
    tools: tools
      .filter((tool) => typeof tool.name === "string" && tool.name.length > 0 && typeof tool.description === "string")
      .map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      })),
    tool_choice: "auto",
  };
}

interface WireToolCall {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: string };
}

interface WireDelta {
  content?: unknown;
  reasoning_content?: unknown;
  reasoning?: unknown;
  reasoning_text?: unknown;
  tool_calls?: unknown;
}

interface DumateFailure {
  message: string;
  code: string;
  status?: number;
  providerRetryAfterMs?: number;
}

interface WirePayload {
  choices?: { delta?: WireDelta; message?: WireDelta; finish_reason?: string | null }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
  error?: { message?: string; code?: string };
}

function parseWire(payload: string): WirePayload | null {
  try {
    const parsed = JSON.parse(payload) as unknown;
    return parsed && typeof parsed === "object" ? parsed as WirePayload : null;
  } catch {
    return null;
  }
}

function positive(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function usageOf(raw: NonNullable<WirePayload["usage"]>): TokenUsage {
  const prompt = positive(raw.prompt_tokens);
  const completion = positive(raw.completion_tokens);
  const cached = positive(raw.prompt_tokens_details?.cached_tokens);
  const reasoning = positive(raw.completion_tokens_details?.reasoning_tokens);
  const total = positive(raw.total_tokens) || prompt + completion;
  const usage: TokenUsage = {
    inputTokens: Math.max(0, prompt - cached),
    outputTokens: completion,
    totalTokens: total,
  };
  if (cached > 0) usage.cacheReadTokens = cached;
  if (reasoning > 0) usage.reasoningTokens = reasoning;
  return usage;
}

function firstReasoning(delta: WireDelta): string {
  for (const value of [delta.reasoning_content, delta.reasoning, delta.reasoning_text]) {
    if (typeof value === "string" && value.length > 0) return value;
    if (Array.isArray(value)) {
      const text = reasoningOf(value);
      if (text.length > 0) return text;
    }
  }
  return "";
}

interface ToolState {
  index: number;
  id: string;
  name: string;
  arguments: string;
}

/** 一次流式响应到 StreamChunk 的投影：按块类型分配互不冲突的 index，推理块先于正文块。 */
class ChunkProjector {
  private nextIndex = 0;
  private reasoningIndex: number | null = null;
  private reasoningText = "";
  private textIndex: number | null = null;
  private textFinal = "";
  private tools = new Map<string, ToolState>();
  private toolOrder: string[] = [];
  private keyByWireIndex = new Map<number, string>();
  private keyById = new Map<string, string>();
  private maxWireIndex = -1;
  private usage: TokenUsage | null = null;
  private finish: string | null = null;
  private failure: { message: string; code: string } | null = null;
  private sawToolCall = false;

  push(payload: WirePayload): StreamChunk[] {
    const out: StreamChunk[] = [];
    if (payload.usage) this.usage = usageOf(payload.usage);
    if (payload.error && !this.failure) {
      this.failure = {
        message: typeof payload.error.message === "string" ? payload.error.message : "DuMate 上游返回错误",
        code: typeof payload.error.code === "string" ? payload.error.code : "UPSTREAM_ERROR",
      };
    }
    const choice = payload.choices?.[0];
    if (!choice) return out;
    if (typeof choice.finish_reason === "string" && this.finish === null) this.finish = choice.finish_reason;
    const delta = choice.delta ?? choice.message;
    if (!delta) return out;

    const reasoning = firstReasoning(delta);
    if (reasoning.length > 0) {
      if (this.reasoningIndex === null) {
        this.reasoningIndex = this.nextIndex++;
        out.push({ type: "block-start", index: this.reasoningIndex, blockType: "reasoning" });
      }
      this.reasoningText += reasoning;
      out.push({ type: "reasoning-delta", index: this.reasoningIndex, text: reasoning });
    }

    const content = textOf(delta.content);
    if (content.length > 0) {
      if (this.textIndex === null) {
        this.textIndex = this.nextIndex++;
        out.push({ type: "block-start", index: this.textIndex, blockType: "text" });
      }
      this.textFinal += content;
      out.push({ type: "text-delta", index: this.textIndex, text: content });
    }

    if (Array.isArray(delta.tool_calls)) {
      for (let i = 0; i < delta.tool_calls.length; i++) {
        const call = delta.tool_calls[i] as WireToolCall;
        if (!call || typeof call !== "object") continue;
        const wireIndex = typeof call.index === "number" && Number.isInteger(call.index) && call.index >= 0
          ? call.index
          : this.maxWireIndex + 1 + i;
        if (wireIndex > this.maxWireIndex) this.maxWireIndex = wireIndex;
        const callId = typeof call.id === "string" ? call.id : "";
        let key = this.keyByWireIndex.get(wireIndex);
        if (key === undefined && callId.length > 0) key = this.keyById.get(callId);
        if (key === undefined) {
          key = "t" + this.toolOrder.length;
          const state: ToolState = { index: this.nextIndex++, id: "", name: "", arguments: "" };
          this.tools.set(key, state);
          this.toolOrder.push(key);
          out.push({ type: "block-start", index: state.index, blockType: "tool-call" });
        }
        this.keyByWireIndex.set(wireIndex, key);
        if (callId.length > 0) this.keyById.set(callId, key);
        const state = this.tools.get(key)!;
        if (callId.length > 0 && state.id.length === 0) state.id = callId;
        const name = call.function?.name;
        if (typeof name === "string" && name.length > 0 && state.name.length === 0) state.name = name;
        const argsDelta = typeof call.function?.arguments === "string" ? call.function.arguments : "";
        state.arguments += argsDelta;
        const id = state.id.length > 0 ? state.id : "call-" + state.index;
        out.push({
          type: "tool-call-delta",
          index: state.index,
          id: toolCallId(id),
          ...(state.name.length > 0 ? { name: state.name } : {}),
          argumentsDelta: argsDelta,
        });
        this.sawToolCall = true;
      }
    }
    return out;
  }

  close(aborted: boolean): StreamChunk[] {
    const out: StreamChunk[] = [];
    if (this.reasoningIndex !== null) {
      out.push({ type: "block-end", index: this.reasoningIndex, block: { type: "reasoning", text: this.reasoningText } });
    }
    if (this.textIndex !== null) {
      out.push({ type: "block-end", index: this.textIndex, block: { type: "text", text: this.textFinal } });
    }
    if (!aborted) {
      for (const key of this.toolOrder) {
        const state = this.tools.get(key)!;
        out.push({
          type: "block-end",
          index: state.index,
          block: {
            type: "tool-call",
            id: toolCallId(state.id.length > 0 ? state.id : "call-" + state.index),
            name: state.name,
            arguments: state.arguments,
          },
        });
      }
    }
    out.push({ type: "usage", usage: this.usage ?? { inputTokens: 0, outputTokens: 0 } });
    out.push({ type: "finish", reason: this.reason(aborted) });
    return out;
  }

  private reason(aborted: boolean): FinishReason {
    if (aborted) return { kind: "aborted", failure: { message: "DuMate 流式请求已取消", code: "ABORTED" } };
    if (this.failure) return { kind: "error", failure: this.failure };
    switch (this.finish) {
      case "tool_calls":
      case "function_call": return { kind: "tool-calls" };
      case "length": return { kind: "max-tokens" };
      case "content_filter":
      case "network_error": return { kind: "error", failure: { message: "DuMate 上游终止: " + this.finish, code: "UPSTREAM_FINISH" } };
      case "stop":
      case "end":
      case null: return this.sawToolCall ? { kind: "tool-calls" } : { kind: "stop" };
      default: return { kind: "error", failure: { message: "DuMate 未知 finish_reason: " + String(this.finish), code: "UPSTREAM_FINISH" } };
    }
  }
}

function* chunksFromEvent(event: string, projector: ChunkProjector): Generator<StreamChunk> {
  const whole = event.trim();
  if (whole.startsWith("{")) {
    const parsed = parseWire(whole);
    if (parsed) {
      yield* projector.push(parsed);
      return;
    }
  }
  for (const line of event.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice(5).trim();
    if (payload.length === 0 || payload === "[DONE]") continue;
    const parsed = parseWire(payload);
    if (parsed) yield* projector.push(parsed);
  }
}

export class DumateAdapter extends LlmAdapter {
  private readonly options: DumateProviderOptions;
  private catalogConfigured = false;
  private readonly models = new Map<string, DumateModel>();

  constructor(options: DumateProviderOptions = {}) {
    super();
    this.options = options;
  }

  setCatalog(models: readonly DumateModel[]): void {
    this.catalogConfigured = true;
    this.models.clear();
    for (const model of models) this.models.set(model.id, model);
  }

  providerInfo(provider: string) {
    return { id: provider, name: PLUGIN_NAME };
  }

  /**
   * 请求时档位：会话里显式选的 effort（该通道真实存在的档位 id）优先，
   * 其次设置页持久化的档位，都会收敛到该通道真实存在的档位（mm 只有 L0）。
   */
  private levelChoiceOf(track: AutoModelTrack, reasoningEffort: string | undefined): AutoModelLevel {
    const levels = autoLevelsOf(track);
    if (levels.includes(reasoningEffort as AutoModelLevel)) return reasoningEffort as AutoModelLevel;
    return levelOf(this.options.autoLevels?.(), track);
  }

  async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    if (provider !== DUMATE_PROVIDER) return [];
    const enabled = this.options.enabledModelIds?.();
    return toDiscoveredModels([...this.models.values()], enabled).map((model) => ({
      provider,
      id: model.id,
      name: model.name,
      inputModalities: model.inputModalities,
    }));
  }

  /**
   * 两个「自动」条目（dm-auto-model/text 与 /mm）各自公布该通道真实存在的推理档位：
   * text 给 Standard/Turbo/Ultra 三档，mm 三档在云端目录里逐字段相同，只给一项「默认」。
   * 通道本身选在模型层，不再混进推理等级行。
   */
  async resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo> {
    const track = autoTrackOfGroupId(model);
    // 合成条目不在真实目录里，窗口/上限取该通道折叠后的值（各档最大值）。
    const group = track === null
      ? null : autoGroupModels([...this.models.values()]).find((entry) => entry.id === model) ?? null;
    const known = this.models.get(model) ?? group;
    const context = known?.contextWindow ?? null;
    // 只有多模态「自动」条目在宿主侧声明可收图；纯文本条目与其它模型一律按 text 声明。
    const modalities = track === "mm" && known?.multimodalFlag === true
      ? (["text", "image"] as const)
      : (["text"] as const);
    const info: LlmResolvedModelInfo = {
      provider,
      id: model,
      name: known?.name ?? model,
      inputModalities: modalities,
      ...(context !== null ? { context: { contextWindow: context } } : {}),
      ...(known?.maxOutputTokens != null ? { defaultMaxTokens: known.maxOutputTokens } : {}),
    };
    if (track === null) return info;
    const levels = autoLevelsOf(track);
    // 单档通道不公布 reasoning：宿主不渲染推理等级行，比渲染一个假档位更诚实。
    if (levels.length < 2) return info;
    const current = levelOf(this.options.autoLevels?.(), track);
    return {
      ...info,
      reasoning: {
        efforts: levels.map((level) => ({
          id: ReasoningEffortId(level),
          name: autoLevelName(track, level),
        })),
        defaultEffort: ReasoningEffortId(current),
      },
    };
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const signal = options.signal;
    if (signal?.aborted) return;
    // 「自动」是宿主可见的合成 id，请求前解析成真实的 dm-auto-model/{track}.{level}：
    // 通道由模型的合成 id 决定，档位取推理等级行的会话级选择，缺省回落到设置里持久化的档位。
    const track = autoTrackOfGroupId(options.model);
    const upstreamModel = track === null ? options.model
      : autoModelId(track, this.levelChoiceOf(track, options.reasoningEffort as string | undefined));
    if (this.catalogConfigured ? !this.models.has(upstreamModel) : upstreamModel !== CLOUD_MODEL) {
      yield* terminateWithFailure({ message: "DuMate 云端模式不支持此模型", code: "INVALID_MODEL" });
      return;
    }
    let ticket: { accountId: string; token: string } | { sessionExpired: true } | null = null;
    try {
      ticket = await this.options.cloudTicket?.() ?? null;
    } catch {
      ticket = null;
    }
    if (ticket !== null && "sessionExpired" in ticket) {
      yield* terminateWithFailure({
        message: "DuMate 登录状态已失效，请到设置页的账号列表点「重新登录」后再试",
        code: "SESSION_EXPIRED",
      });
      return;
    }
    if (ticket === null) {
      yield* terminateWithFailure({ message: "DuMate 账号池里没有可用账号，请先在账号页添加账号", code: "NOT_CONFIGURED" });
      return;
    }
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    let response: Response;
    try {
      response = await fetchImpl(new URL("chat/completions", CLOUD_GATEWAY_BASE_URL.endsWith("/") ? CLOUD_GATEWAY_BASE_URL : CLOUD_GATEWAY_BASE_URL + "/").toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "text/event-stream",
          Authorization: "Bearer " + ticket.token,
          "X-Dumate-Client-Type": "web",
          "X-Dumate-Account-Id": "global",
        },
        body: JSON.stringify({
          model: upstreamModel,
          messages: await toUpstreamMessages(options, {
            // 六档 input 都声明支持 image：用户直接贴图任何档都能收。
            allowImages: this.models.get(upstreamModel)?.multimodalFlag === true,
            // 工具结果里的图只有 mm 档声明了 tool_result: [text, image]。
            allowToolImages: toolImagesOf(this.models.get(upstreamModel)),
            attachments: this.options.attachments?.(),
            signal,
          }),
          ...toUpstreamTools(options.tools),
          stream: true,
          stream_options: { include_usage: true },
          ...(options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens }),
          ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
          ...(options.stop === undefined ? {} : { stop: options.stop }),
        }),
        redirect: "error",
        signal: controller.signal,
      });
    } catch (error) {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) {
        yield* terminateWithFailure({ message: "DuMate 流式请求已取消", code: "ABORTED" });
      } else {
        yield* terminateWithFailure({
          message: "无法连接 DuMate 云端网关（" + (error instanceof Error ? error.message : String(error)) + "）",
          code: "TRANSPORT_ERROR",
        });
      }
      return;
    }
    if (!response.ok || !response.body) {
      signal?.removeEventListener("abort", onAbort);
      await response.body?.cancel().catch(() => {});
      if (response.status === 401) {
        this.options.invalidateAccount?.(ticket.accountId);
        yield* terminateWithFailure({ message: "模型 token 已过期或无效，请重新添加或刷新该账号 Cookie", code: "WEB_TOKEN_INVALID", status: 401 });
        return;
      }
      const failure: DumateFailure = await failureFromResponse(response.status, response);
      yield* terminateWithFailure(failure);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const projector = new ChunkProjector();
    let buffer = "";
    let aborted = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal?.aborted) { aborted = true; break; }
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() ?? "";
        for (const event of events) {
          for (const chunk of chunksFromEvent(event, projector)) yield chunk;
          if (signal?.aborted) { aborted = true; break; }
        }
        if (aborted) break;
      }
      if (!aborted && buffer.trim().length > 0) {
        for (const chunk of chunksFromEvent(buffer, projector)) yield chunk;
      }
      for (const chunk of projector.close(aborted)) yield chunk;
    } catch {
      yield* terminateWithFailure(signal?.aborted ? { message: "请求已取消", code: "ABORTED" }
        : { message: "DuMate 云端流式连接中断", code: "CLOUD_STREAM_ERROR" });
    } finally {
      signal?.removeEventListener("abort", onAbort);
      reader.releaseLock();
    }
  }
}

/** 从上游错误响应体尽力提取可读信息与机器码；不泄漏 URL / 头值 / Key，失败时退化为类别化默认。 */
async function failureFromResponse(status: number, response: Response): Promise<DumateFailure> {
  const headers: Headers | undefined = response.headers;
  let providerRetryAfterMs: number | undefined;
  const guardMs = headers?.get("Guard-Retry-After-Ms");
  if (guardMs !== null && guardMs !== undefined) {
    const value = Number(guardMs);
    if (Number.isFinite(value) && value >= 0) providerRetryAfterMs = Math.floor(value);
  }
  if (providerRetryAfterMs === undefined) {
    const retryAfter = headers?.get("Retry-After");
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds >= 0) providerRetryAfterMs = Math.floor(seconds * 1000);
    }
  }
  let message = "DuMate 云端返回 HTTP " + String(status);
  let code = "HTTP_" + String(status);
  try {
    const raw = await response.text();
    const parsed = JSON.parse(raw.slice(0, 8192)) as { error?: { message?: unknown; code?: unknown } } | null;
    const err = parsed && typeof parsed === "object" ? parsed.error : undefined;
    if (err && typeof err === "object") {
      if (typeof err.message === "string" && err.message.length > 0) message = err.message;
      if (typeof err.code === "string" && err.code.length > 0) code = err.code;
    }
  } catch {
    // 响应体非 JSON 或读取失败时保留类别化默认信息，绝不回显头值或凭据
  }
  return { message, code, status, ...(providerRetryAfterMs === undefined ? {} : { providerRetryAfterMs }) };
}

/** 单一终止 chunk：让宿主走 error / aborted 分支，而不是把错误当助手正文。 */
async function* terminateWithFailure(failure: DumateFailure): AsyncIterable<StreamChunk> {
  yield {
    type: "finish",
    reason: failure.code === "ABORTED"
      ? { kind: "aborted", failure }
      : { kind: "error", failure },
  };
}
