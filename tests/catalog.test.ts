/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的模型目录解析单测：验证完整字段不丢弃、显示名后缀不参与连接键、发现目录按本地 DSH 上下文预算换算 contextWindow，
 *             以及本机运行时 opencode.json / /provider 回退目录的过滤、去重、上限与形态校验；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import {
  findModelList, parseUpstreamConfig, displayNameOf, identityKeyOf,
  toDiscoveredModels, summariseCatalog, DEFAULT_PROVIDER,
  parseLocalProviderConfig, parseLiveProvider, LOCAL_MODEL_LIMIT, autoGroupModels,
} from "../src/catalog";
import type { DumateModel } from "../src/contract";
import { DEFAULT_CONTEXT_BUDGET } from "../src/context-budget";

const payload = {
  data: {
    models: [
      {
        id: "ernie-cli-x", name: "Ernie X", type: "cli",
        credits: 2.5, contextWindow: 128000, maxOutputTokens: 8192,
        reasoningTiers: ["low", "high"], multimodal: true,
        tokens: 128000,
      },
      { id: "ernie-lite", name: "Ernie Lite", credits: "1", vision: false },
    ],
  },
};

describe("upstream catalog parsing", () => {
  it("finds a model array in a data holder", () => {
    expect(findModelList(payload)).toHaveLength(2);
    expect(findModelList({ items: [{ id: "x" }] })).toEqual([{ id: "x" }]);
    expect(findModelList({})).toEqual([]);
  });

  it("keeps credits, reasoning tiers, multimodal flag and limits instead of dropping them", () => {
    const models = parseUpstreamConfig(payload);
    expect(models).toHaveLength(2);
    expect(models[0]).toMatchObject({
      id: "ernie-cli-x", name: "Ernie X", cli: true,
      creditMultiplier: 2.5, contextWindow: 128000, maxOutputTokens: 8192,
      reasoningTiers: ["low", "high"], reasoning: true, multimodalFlag: true,
    });
    expect(models[0].rawFieldKeys).toContain("credits");
    expect(models[1].reasoning).toBe(false);
    expect(models[1].multimodalFlag).toBe(false);
  });

  it("uses provider + model id as the connection key, never the display suffix", () => {
    const model = parseUpstreamConfig(payload)[0];
    expect(displayNameOf(model)).toBe("Ernie X · x2.5");
    expect(identityKeyOf(DEFAULT_PROVIDER, model.id)).toBe("dumate:ernie-cli-x");
    expect(identityKeyOf("other", model.id)).not.toBe(identityKeyOf(DEFAULT_PROVIDER, model.id));
  });

  it("discovery maps only SDK-allowed fields and honours enabled ids", () => {
    const models = parseUpstreamConfig(payload);
    const all = toDiscoveredModels(models);
    expect(all[0]).toMatchObject({
      id: "ernie-cli-x", name: "Ernie X · x2.5",
      contextWindow: 128000, maxTokens: 8192, inputModalities: ["text"],
    });
    expect(all[0]).not.toHaveProperty("context");
    expect(all[0]).not.toHaveProperty("defaultMaxTokens");
    expect(toDiscoveredModels(models, ["ernie-lite"]).map((m) => m.id)).toEqual(["ernie-lite"]);
    expect(toDiscoveredModels(models, [])).toEqual([]);
    expect(summariseCatalog(models)).toEqual({ totalModels: 2, cliModels: 1 });
  });

  it("never guesses missing limits", () => {
    const model: DumateModel = {
      id: "m", name: "m", cli: false, creditMultiplier: null,
      contextWindow: null, maxOutputTokens: null, reasoningTiers: [],
      reasoning: false, multimodalFlag: null, rawFieldKeys: [],
      auto: null, autoGroup: null,
    };
    expect(toDiscoveredModels([model])[0]).toEqual({
      id: "m", name: "m", inputModalities: ["text"],
    });
  });

  it("reports the local DSH budget, never the raw native window above 200K", () => {
    const models = parseUpstreamConfig({ data: { models: [
      { id: "small", name: "Small", contextWindow: 128000 },
      { id: "edge", name: "Edge", contextWindow: 200000 },
      { id: "large", name: "Large", contextWindow: 1000000 },
      { id: "unknown", name: "Unknown" },
    ] } });
    const defaults = toDiscoveredModels(models);
    expect(defaults.map((m) => [m.id, m.contextWindow ?? null])).toEqual([
      ["small", 128000], ["edge", 200000], ["large", 200000], ["unknown", null],
    ]);
    const native = toDiscoveredModels(models, undefined, { large: 1000000 });
    expect(native[2].contextWindow).toBe(1000000);
    expect(toDiscoveredModels(models, undefined, { large: 500000 })[2].contextWindow).toBe(200000);
    expect(toDiscoveredModels(models, undefined, { small: 1000000 })[0].contextWindow).toBe(128000);
    expect(toDiscoveredModels([models[3]], undefined, { unknown: 1000000 })[0]).not.toHaveProperty("contextWindow");
  });
});

describe("local provider config parsing", () => {
  it("keeps chat-capable models, drops utility ids and deduplicates by id", () => {
    const models = parseLocalProviderConfig({
      provider: {
        QianfanPersonalQuota: {
          options: { baseURL: "http://127.0.0.1:52493/api/qianfanproxy/v1" },
          models: {
            "glm-5": {
              id: "glm-5", name: "Qianfan GLM-5",
              limit: { input: 192000, output: 128000 },
              modalities: { input: ["text", "image"], output: ["text"] },
            },
            "glm-53": {
              id: "glm-53", name: "GLM 5.3",
              limit: { input: 1048576, output: 65536 },
              modalities: { input: ["text"], output: ["text"] },
            },
            "duplicate-id": {
              id: "glm-5", name: "Duplicate",
              limit: { input: 192000, output: 128000 },
              modalities: { input: ["text"], output: ["text"] },
            },
            "qwen3-embedding-4b": {
              id: "qwen3-embedding-4b", limit: { input: 8192, output: 4096 },
              modalities: { input: ["text"], output: ["text"] },
            },
            "model-routing": {
              id: "model-routing", limit: { input: 8192, output: 4096 },
              modalities: { input: ["text"], output: ["text"] },
            },
            "no-output": {
              id: "no-output", limit: { input: 8192, output: 0 },
              modalities: { input: ["text"], output: ["text"] },
            },
            "image-only": {
              id: "image-only", limit: { input: 8192, output: 4096 },
              modalities: { input: ["image"], output: ["image"] },
            },
          },
        },
      },
    });
    expect(models.map((m) => m.id)).toEqual(["glm-5", "glm-53"]);
    expect(models[0]).toMatchObject({
      id: "glm-5", name: "Qianfan GLM-5", cli: false, creditMultiplier: null,
      contextWindow: 192000, maxOutputTokens: 128000, reasoning: false,
      multimodalFlag: true,
    });
    expect(models[0].rawFieldKeys).toContain("modalities");
    expect(models[1]).toMatchObject({ contextWindow: 1048576, maxOutputTokens: 65536, multimodalFlag: false });
    expect(parseLocalProviderConfig(null)).toEqual([]);
  });

  it("caps a large config at LOCAL_MODEL_LIMIT", () => {
    const models: Record<string, unknown> = {};
    for (let i = 0; i < LOCAL_MODEL_LIMIT + 5; i += 1) {
      models["m" + String(i)] = {
        id: "m" + String(i), limit: { input: 8192, output: 4096 },
        modalities: { input: ["text"], output: ["text"] },
      };
    }
    const parsed = parseLocalProviderConfig({ provider: { p: { models } } });
    expect(parsed).toHaveLength(LOCAL_MODEL_LIMIT);
    expect(parsed.at(-1)!.id).toBe("m" + String(LOCAL_MODEL_LIMIT - 1));
  });

  it("falls back to a slim /provider payload without modalities", () => {
    const payload = {
      all: [
        { id: "QianfanPersonalQuota", models: {
          "glm-5": { id: "glm-5", name: "Qianfan GLM-5", limit: { context: 192000, input: 192000, output: 128000 }, capabilities: ["temperature"] },
          "model-artifact-validate": { id: "model-artifact-validate", limit: { context: 192000, output: 128000 } },
        } },
        { id: "qianfan-multimodal", models: {
          "model-mm": { id: "model-mm", limit: { output: 128000 } },
        } },
      ],
      default: "glm-5", connected: [],
    };
    const live = parseLiveProvider(payload);
    expect(live.map((m) => m.id)).toEqual(["glm-5"]);
    expect(live[0]).toMatchObject({
      id: "glm-5", name: "Qianfan GLM-5", contextWindow: 192000,
      maxOutputTokens: 128000, multimodalFlag: null,
    });
    expect(parseLiveProvider({ all: [] })).toEqual([]);
    expect(parseLiveProvider(null)).toEqual([]);
  });
});

describe("auto model folding", () => {
  /** 六条真实自动模型（两个通道 × 三档），限制逐档不同以便验证折叠取值。 */
  function sixChildren() {
    const limits: Record<string, { input: number; output: number }> = {
      "text.L0": { input: 1000000, output: 384000 },
      "text.L1": { input: 1048576, output: 1048576 },
      "text.L2": { input: 983040, output: 128000 },
      "mm.L0": { input: 1000000, output: 384000 },
      "mm.L1": { input: 1048576, output: 1048576 },
      "mm.L2": { input: 983040, output: 128000 },
    };
    return parseLocalProviderConfig({ provider: { QianfanPersonalQuota: { models: Object.fromEntries(
      Object.entries(limits).map(([suffix, limit]) => ["key-" + suffix, {
        id: "dm-auto-model/" + suffix,
        limit,
        modalities: { input: ["text", "image"], output: ["text"] },
      }]),
    ) } } });
  }

  it("folds the six real entries into one auto entry per channel", () => {
    const models = sixChildren();
    expect(models.map((m) => m.id)).toHaveLength(6);
    const groups = autoGroupModels(models);
    expect(groups.map((m) => [m.id, m.name])).toEqual([
      ["dm-auto-model/text", "自动 · 文本"],
      ["dm-auto-model/mm", "自动 · 多模态"],
    ]);
    // 窗口与输出上限取该通道各档最大值；档位表按通道真实档位公布。
    expect(groups[0]).toMatchObject({
      contextWindow: 1048576, maxOutputTokens: 1048576,
      reasoningTiers: ["L0", "L1", "L2"], reasoning: true,
      multimodalFlag: false, autoGroup: "text",
    });
    // 多模态三档无差异，只公布一档，因此不声称支持推理等级。
    expect(groups[1]).toMatchObject({
      reasoningTiers: ["L0"], reasoning: false, multimodalFlag: true, autoGroup: "mm",
    });
  });

  it("lists the two auto entries first and only declares image input on the multimodal one", () => {
    const models = sixChildren();
    const discovered = toDiscoveredModels(models, undefined, { "dm-auto-model/text": 1048576 });
    expect(discovered.map((m) => m.id)).toEqual(["dm-auto-model/text", "dm-auto-model/mm"]);
    expect(discovered[0].inputModalities).toEqual(["text"]);
    expect(discovered[1].inputModalities).toEqual(["text", "image"]);
    // 预算挂在该条目自己的 id 上：选满该条目自己的原生窗口，未设预算的另一条仍是默认 200K 档。
    expect(discovered[0].contextWindow).toBe(1048576);
    expect(discovered[1].contextWindow).toBe(DEFAULT_CONTEXT_BUDGET);
  });

  it("treats the manual auto entry as enabled when any real child id is enabled", () => {
    const models = sixChildren();
    expect(toDiscoveredModels(models, ["dm-auto-model/text.L1"]).map((m) => m.id))
      .toEqual(["dm-auto-model/text"]);
    expect(toDiscoveredModels(models, ["dm-auto-model/mm"]).map((m) => m.id))
      .toEqual(["dm-auto-model/mm"]);
    expect(toDiscoveredModels(models, [])).toEqual([]);
  });

  it("never leaks the six real entries into the visible list", () => {
    const visible = toDiscoveredModels(sixChildren());
    expect(visible.some((m) => m.id.includes("."))).toBe(false);
  });
});
