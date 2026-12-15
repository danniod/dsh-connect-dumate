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
  MODEL_LIMIT, autoGroupModels, parseCloudModels,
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

describe("cloud gateway catalog parsing", () => {
  const gateway = (rows: unknown[]) => ({ object: "list", data: rows });
  const entry = (id: string, over: Record<string, unknown> = {}) => ({
    id, object: "model", limit: { input: 1000000, output: 128000 },
    modalities: { input: ["text"], output: ["text"] }, thinking: { mode: "never" }, ...over,
  });

  it("reads the data array with its own shape instead of the opencode dictionary", () => {
    const models = parseCloudModels(gateway([entry("glm-5"), entry("model-text", { limit: { input: 1000000, output: 384000 } })]));
    expect(models?.map((m) => [m.id, m.contextWindow, m.maxOutputTokens])).toEqual([
      ["glm-5", 1000000, 128000], ["model-text", 1000000, 384000],
    ]);
    expect(parseCloudModels({ models: [entry("x")] })).toBeUndefined();
    expect(parseCloudModels({ data: [] })).toEqual([]);
  });

  it("drops non-chat, output-less and non-text models but keeps the auto sub-ids", () => {
    const models = parseCloudModels(gateway([
      entry("glm-5"), entry("dm-auto-model/text.L1"), entry("qwen3-embedding-4b"),
      entry("model-routing"), entry("no-output", { limit: { input: 1000 } }),
      entry("image-out", { modalities: { input: ["text"], output: ["image"] } }),
      entry("no-modalities", { modalities: undefined }),
      entry("glm-5"),
    ]));
    expect(models?.map((m) => m.id)).toEqual(["glm-5", "dm-auto-model/text.L1"]);
  });

  it("maps modalities.input to the multimodal flag and keeps the exact id as the name", () => {
    const [vision, text] = parseCloudModels(gateway([
      entry("BG-5.6-S", { modalities: { input: ["text", "image"], output: ["text"] } }), entry("glm-5"),
    ]))!;
    expect(vision).toMatchObject({ id: "BG-5.6-S", name: "BG-5.6-S", multimodalFlag: true });
    expect(text).toMatchObject({ multimodalFlag: false });
  });
});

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
    return parseCloudModels({ object: "list", data: Object.entries(limits).map(([suffix, limit]) => ({
      id: "dm-auto-model/" + suffix, object: "model", limit,
      modalities: { input: ["text", "image"], output: ["text"] },
    })) })!;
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
    // 多模态同样公布三档，会话可逐次选档。
    expect(groups[1]).toMatchObject({
      reasoningTiers: ["L0", "L1", "L2"], reasoning: true, multimodalFlag: true, autoGroup: "mm",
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
