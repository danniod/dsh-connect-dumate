/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的纯状态机与设置存储单测：验证刷新只改草稿、显式保存、原子写回读、逐模型上下文预算草稿、
 *             404/503 路由未挂载分类与指数退避、以及多模态「待核实」；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import {
  STATUS_RETRY_BASE_MS, STATUS_RETRY_MAX_MS, classifyRouteReadiness, nextRetryDelay,
  initialCardState, refreshCard, toggleCard, setBudget, setAutoLevel, saveCard, discardCard, sameBudgets,
} from "../src/card-state";
import { modalityOf, VERIFIED_MODALITIES } from "../src/native-modality";
import { normaliseSettings, readStoredSettings, writeEnabledModelIds, writeStoredSettings } from "../src/settings-store";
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
    expect(saveCard(toggled)).toEqual({
      saved: ["a", "new"], draft: ["a", "new"], budgets: {}, savedBudgets: {},
      autoLevels: { text: "L0", mm: "L0" }, savedAutoLevels: { text: "L0", mm: "L0" }, dirty: false,
    });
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

describe("host-route readiness and retry", () => {
  it("treats 404/503 from either route as not mounted yet", () => {
    const ok = { status: 200, ok: true };
    expect(classifyRouteReadiness({ status: 404, ok: false }, ok)).toBe("unmounted");
    expect(classifyRouteReadiness(ok, { status: 503, ok: false })).toBe("unmounted");
    expect(classifyRouteReadiness({ status: 500, ok: false }, ok)).toBe("error");
    expect(classifyRouteReadiness(ok, ok)).toBe("ok");
  });

  it("doubles the backoff and caps it at the maximum", () => {
    expect(nextRetryDelay(STATUS_RETRY_BASE_MS)).toBe(6000);
    expect(nextRetryDelay(STATUS_RETRY_MAX_MS)).toBe(STATUS_RETRY_MAX_MS);
    expect(STATUS_RETRY_BASE_MS).toBeLessThan(STATUS_RETRY_MAX_MS);
  });
});

describe("per-model context budget draft", () => {
  it("selecting the default tier prunes the entry, and explicit save commits the choice", () => {
    const base = initialCardState(["a"]);
    const chosen = setBudget(base, "a", 1000000);
    expect(chosen.budgets).toEqual({ a: 1000000 });
    expect(chosen.dirty).toBe(true);
    expect(setBudget(chosen, "a", 200000).dirty).toBe(false);
    const saved = saveCard(chosen);
    expect(saved.savedBudgets).toEqual({ a: 1000000 });
    expect(saved.dirty).toBe(false);
    expect(discardCard(setBudget(saved, "a", 200000)).budgets).toEqual({ a: 1000000 });
    expect(sameBudgets({ a: 1000000 }, { a: 1000000 })).toBe(true);
    expect(sameBudgets({ a: 1000000 }, {})).toBe(false);
  });

  it("refresh preserves an unsaved budget draft", () => {
    const state = setBudget(initialCardState(["a"]), "a", 1000000);
    expect(refreshCard(state, ["a", "b"]).budgets).toEqual({ a: 1000000 });
  });

  it("persists both fields and drops illegal budget entries from a corrupt file", () => {
    const dir = mkdtempSync(join(tmpdir(), "dumate-budgets-"));
    const path = join(dir, "nested", "settings.json");
    const value = { enabledModelIds: ["a"], contextBudgets: { a: 1000000 } };
    expect(writeStoredSettings(value, path)).toEqual(value);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(value);
    writeFileSync(path, JSON.stringify({ enabledModelIds: ["a"], contextBudgets: { a: 0, b: 1000000 }, token: "secret" }));
    expect(readStoredSettings(path)).toEqual({ enabledModelIds: ["a"], contextBudgets: { b: 1000000 } });
  });
});

describe("auto levels are tracked per channel", () => {
  it("keeps the two channels independent and marks only the edited one dirty", () => {
    const state = initialCardState(["a"]);
    expect(state.autoLevels).toEqual({ text: "L0", mm: "L0" });
    const text = setAutoLevel(state, "text", "L2");
    expect(text.autoLevels).toEqual({ text: "L2", mm: "L0" });
    expect(text.dirty).toBe(true);
    const both = setAutoLevel(text, "mm", "L1");
    // mm 只有 L0，L1 被收敛掉，另一通道的值不受影响。
    expect(both.autoLevels).toEqual({ text: "L2", mm: "L0" });
  });

  it("saves and discards both channels together", () => {
    const state = setAutoLevel(setAutoLevel(initialCardState(), "text", "L1"), "mm", "L0");
    const saved = saveCard(state);
    expect(saved.savedAutoLevels).toEqual({ text: "L1", mm: "L0" });
    expect(saved.dirty).toBe(false);
    const edited = setAutoLevel(saved, "text", "L2");
    expect(discardCard(edited).autoLevels).toEqual({ text: "L1", mm: "L0" });
  });

  it("coerces an out-of-channel level on construction instead of trusting the file", () => {
    const state = initialCardState([], {}, { text: "L2", mm: "L2" });
    expect(state.autoLevels).toEqual({ text: "L2", mm: "L0" });
  });
});
