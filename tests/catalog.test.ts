/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的模型目录解析单测：验证完整字段不丢弃、显示名后缀不参与连接键，以及发现目录按本地 DSH 上下文预算换算 contextWindow；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import {
  findModelList, parseUpstreamConfig, displayNameOf, identityKeyOf,
  toDiscoveredModels, summariseCatalog, DEFAULT_PROVIDER,
} from "../src/catalog";
import type { DumateModel } from "../src/contract";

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
