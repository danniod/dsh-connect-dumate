/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的纯状态机与设置存储单测：验证刷新只改草稿、显式保存、原子写回读与多模态「待核实」；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import {
  initialCardState, refreshCard, toggleCard, saveCard, discardCard,
} from "../src/card-state";
import { modalityOf, VERIFIED_MODALITIES } from "../src/native-modality";
import { normaliseSettings, readStoredSettings, writeEnabledModelIds } from "../src/settings-store";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("explicit-save card state machine", () => {
  it("refresh only rebuilds the draft and never rewrites saved", () => {
    const state = initialCardState(["a", "b"]);
    const refreshed = refreshCard(state, ["b", "c"]);
    expect(refreshed.saved).toEqual(["a", "b"]);
    expect(refreshed.draft).toEqual(["b"]);
    expect(refreshed.dirty).toBe(true);
    expect(discardCard(refreshed).draft).toEqual(["a", "b"]);
  });

  it("new models are not selected by default and toggles only touch the draft", () => {
    const state = initialCardState(["a"]);
    const toggled = toggleCard(state, "new");
    expect(toggled.saved).toEqual(["a"]);
    expect(toggled.draft).toEqual(["a", "new"]);
    expect(saveCard(toggled)).toEqual({ saved: ["a", "new"], draft: ["a", "new"], dirty: false });
  });

  it("deduplicates ids deterministically", () => {
    expect(initialCardState(["a", "a", "b"]).saved).toEqual(["a", "b"]);
  });
});

describe("modality verification", () => {
  it("defaults to pending verification with no prefix guessing", () => {
    expect(VERIFIED_MODALITIES).toEqual({});
    expect(modalityOf("gpt-image-cli")).toEqual({
      status: "pending", input: ["text"], note: "pending verification",
    });
  });

  it("honours an exact-id verdict table", () => {
    expect(modalityOf("exact", { exact: ["text", "image"] })).toEqual({
      status: "verified", input: ["text", "image"], note: "exact-id verified",
    });
  });
});

describe("plugin-owned settings store", () => {
  it("accepts only a closed string-array field", () => {
    expect(normaliseSettings({ enabledModelIds: ["a", "b"] })).toEqual({ enabledModelIds: ["a", "b"] });
    expect(normaliseSettings({ enabledModelIds: ["a", 3] })).toEqual({});
    expect(normaliseSettings({ token: "secret" })).toEqual({});
    expect(normaliseSettings(null)).toEqual({});
  });

  it("tolerates a missing or corrupt file", () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-settings-"));
    const path = join(dir, "nested", "settings.json");
    expect(readStoredSettings(path)).toEqual({});
    mkdirSync(join(dir, "nested"), { recursive: true });
    writeFileSync(path, "{not json");
    expect(readStoredSettings(path)).toEqual({});
  });

  it("writes atomically and reads back the committed value", () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-settings-"));
    const path = join(dir, "nested", "settings.json");
    expect(writeEnabledModelIds(["a", "b"], path)).toEqual({ enabledModelIds: ["a", "b"] });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ enabledModelIds: ["a", "b"] });
    expect(readFileSync(path, "utf8")).not.toContain("token");
  });
});
