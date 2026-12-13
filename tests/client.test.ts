/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的客户端装配单测：用假宿主验证 locale / keyed 插槽 / 模型页入口全部使用独立 Cordis 行 id，
 *             inject 只使用宿主运行时服务名而非 npm 包名，并验证精简后的中英文案键一一对应；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import { DumateModelEntry } from "../src/model-entry";
import { DumatePointsChip } from "../src/points-chip";
import { apply, name, inject, zh, en } from "../src/client";
import { LOCALE_NAMESPACE, CORDIS_ROW_ID, PLUGIN_ID, type CardCopy } from "../src/contract";

function harness() {
  const registrations: Record<string, unknown>[] = [];
  const injected: string[] = [];
  const got: string[] = [];
  const ctx: any = {
    effect: (fn: () => unknown) => { fn(); return undefined; },
    get: (service: string) => {
      got.push(service);
      return {
        describe: () => ({ getSnapshot: () => ({ view: { namespaces: [CORDIS_ROW_ID] } }) }),
        get: (ns: string) => { got.push(ns); return undefined; },
      };
    },
    locale: {
      register: (namespace: string, copy: unknown) => {
        registrations.push({ kind: "locale", namespace, copy });
        return undefined;
      },
      bind: () => (key: string) => key,
    },
    slots: {
      inject: (slot: string, factory: () => unknown) => {
        injected.push(slot);
        factory();
        return undefined;
      },
      register: (descriptor: Record<string, unknown>, component: unknown) => {
        registrations.push({ kind: "slot", component, ...descriptor });
        return undefined;
      },
    },
  };
  return { ctx, registrations, injected, got };
}

describe("client presentation", () => {
  it("uses the independent Cordis row id in every host-facing slot", () => {
    const h = harness();
    apply(h.ctx);
    expect(name).toBe(CORDIS_ROW_ID);
    expect(CORDIS_ROW_ID).toBe(PLUGIN_ID);
    expect(inject).toEqual(["slots", "locale"]);
    expect(inject.some((service) => service.startsWith("@"))).toBe(false);
    expect(h.registrations[0]).toMatchObject({ kind: "locale", namespace: LOCALE_NAMESPACE });
    expect(h.got).toContain(CORDIS_ROW_ID);
    expect(h.injected).toEqual([
      "plugins.bundle.config", "plugins.row.config", "settings.models.footer", "conversation.input.right",
    ]);
    expect(h.registrations.filter((r) => r.kind === "slot").map((r) => r.key ?? r.id)).toEqual([
      CORDIS_ROW_ID, CORDIS_ROW_ID + "#" + CORDIS_ROW_ID, CORDIS_ROW_ID, CORDIS_ROW_ID,
    ]);
    const chips = h.registrations.filter((r) => r.kind === "slot");
    const section = chips.at(-2) as Record<string, unknown>;
    expect(section).toMatchObject({ name: "settings.models.footer", id: CORDIS_ROW_ID, order: 40, component: DumateModelEntry });
    const chip = chips.at(-1) as Record<string, unknown>;
    expect(chip).toMatchObject({ name: "conversation.input.right", id: CORDIS_ROW_ID, order: 40, component: DumatePointsChip });
    expect(h.injected).not.toContain("settings.section");
  });

  it("keeps both locales aligned and non-empty between zh and en", () => {
    const keys = Object.keys(zh);
    expect(keys.sort()).toEqual(Object.keys(en).sort());
    for (const key of [
      "columnContextBudget", "retrying",
      "connected", "configured", "unconfigured",
      "tabAccounts", "tabModels", "tabCapabilities", "tabDiagnostics",
      "accountPoolTitle", "accountPoolHint", "addAccount", "loginBusy",
      "loginDone", "loginFailed", "moreSettings", "closeSettings",
      "scheduleLabel", "scheduleHint",
      "scheduleManual", "scheduleAuto", "activeAccountLabel", "removeAccount",
      "accountEnabled", "accountDisabled", "accountStatusOk", "accountStatusError",
      "noAccounts", "lastUsed", "columnAccount", "syncSource",
    ]) {
      expect(Object.keys(zh)).toContain(key);
    }
    expect(Object.keys(zh)).not.toContain("columnReasoning");
    expect(Object.keys(zh)).not.toContain("columnMultimodal");
    expect(Object.keys(zh)).not.toContain("columnLimits");
    expect(Object.keys(zh)).not.toContain("connectionTitle");
    expect(Object.keys(zh)).not.toContain("rewardsTitle");
    for (const key of Object.keys(zh)) {
      expect(zh[key as keyof CardCopy].length).toBeGreaterThan(0);
      expect(en[key as keyof CardCopy].length).toBeGreaterThan(0);
    }
  });
});
