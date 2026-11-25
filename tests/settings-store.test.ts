/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目设置文件闭合白名单单测：局部合并不擦掉 baseUrl / cachedModels，缓存目录逐项校验与 200 条上限，Inapp Key 永不落盘；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  MAX_CACHED_MODELS, normaliseAccountRefresh, normaliseSettings, writeStoredSettings, patchStoredSettings,
} from "../src/settings-store";
import { ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD } from "../src/contract";

function temporarySettings(): string {
  return join(mkdtempSync(join(tmpdir(), "dumate-store-")), "settings.json");
}

const model = (id: string) => ({
  id, name: "Name " + id, cli: false, creditMultiplier: null, contextWindow: null,
  maxOutputTokens: null, reasoningTiers: [], reasoning: false, multimodalFlag: null, rawFieldKeys: [],
});

describe("settings store", () => {
  it("keeps only eight closed fields and never persists a credential", () => {
    const normalised = normaliseSettings({
      baseUrl: "http://127.0.0.1:52125/api/",
      cachedModels: [model("a"), model("b")],
      cachedAt: 1730000000000,
      [ENABLED_MODEL_IDS_FIELD]: ["a"],
      [CONTEXT_BUDGETS_FIELD]: { a: 200000 },
      [ACCOUNT_REFRESH_FIELD]: 30,
      autoSignin: true,
      autoDraw: false,
      inappKey: "SECRET_VALUE",
      unexpected: true,
    });
    expect(normalised.baseUrl).toBe("http://127.0.0.1:52125/api");
    expect(normalised.cachedModels).toHaveLength(2);
    expect(normalised.cachedAt).toBe(1730000000000);
    expect(normalised[ENABLED_MODEL_IDS_FIELD]).toEqual(["a"]);
    expect(normalised[CONTEXT_BUDGETS_FIELD]).toEqual({ a: 200000 });
    expect(normalised[ACCOUNT_REFRESH_FIELD]).toBe(30);
    expect(normalised.autoSignin).toBe(true);
    expect(normalised.autoDraw).toBe(false);
    expect(Object.keys(normalised).sort()).toEqual([
      "baseUrl", "cachedAt", "cachedModels", ACCOUNT_REFRESH_FIELD, CONTEXT_BUDGETS_FIELD, ENABLED_MODEL_IDS_FIELD,
      "autoSignin", "autoDraw",
    ].sort());
    expect(JSON.stringify(normalised)).not.toContain("SECRET_VALUE");
    expect(JSON.stringify(normalised)).not.toContain("cookie");
  });

  it("rejects non-boolean signin/draw switches", () => {
    const normalised = normaliseSettings({ autoSignin: "true", autoDraw: 1 });
    expect(normalised.autoSignin).toBeUndefined();
    expect(normalised.autoDraw).toBeUndefined();
  });

  it("rejects out-of-range account refresh intervals", () => {
    expect(normaliseAccountRefresh(12)).toBeUndefined();
    expect(normaliseAccountRefresh(-1)).toBeUndefined();
    expect(normaliseAccountRefresh("60")).toBeUndefined();
    expect(normaliseAccountRefresh(0)).toBe(0);
    expect(normaliseAccountRefresh(300)).toBe(300);
  });

  it("drops invalid or oversized cached catalogues", () => {
    expect(normaliseSettings({ cachedModels: [{ id: "", name: "x" }] }).cachedModels).toBeUndefined();
    expect(normaliseSettings({ cachedModels: [{ id: "a" }] }).cachedModels).toBeUndefined();
    expect(normaliseSettings({ cachedModels: [] }).cachedModels).toBeUndefined();
    expect(normaliseSettings({
      cachedModels: Array.from({ length: MAX_CACHED_MODELS + 1 }, (_, i) => model("m" + String(i))),
    }).cachedModels).toBeUndefined();
    expect(normaliseSettings({ cachedModels: [model("a"), model("a"), model("b")] }).cachedModels).toHaveLength(2);
  });

  it("patch preserves baseUrl and cachedModels when saving selections", () => {
    const path = temporarySettings();
    writeStoredSettings({ baseUrl: "http://127.0.0.1:52125/api", cachedModels: [model("a")], cachedAt: 1 }, path);
    const committed = patchStoredSettings({
      [ENABLED_MODEL_IDS_FIELD]: ["a"], [CONTEXT_BUDGETS_FIELD]: { a: 1000000 },
    }, path);
    expect(committed.baseUrl).toBe("http://127.0.0.1:52125/api");
    expect(committed.cachedModels).toHaveLength(1);
    expect(committed[ENABLED_MODEL_IDS_FIELD]).toEqual(["a"]);
    expect(committed[CONTEXT_BUDGETS_FIELD]).toEqual({ a: 1000000 });
    const raw = readFileSync(path, "utf8");
    expect(raw).not.toContain("SECRET_VALUE");
    expect(JSON.parse(raw).inappKey).toBeUndefined();
  });
});
