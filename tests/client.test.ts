/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的客户端装配单测：用假宿主验证 locale / keyed 插槽 / settings.section 全部使用独立 Cordis 行 id，
 *             inject 只使用宿主运行时服务名而非 npm 包名，并验证精简后的中英文案键一一对应；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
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
      register: (descriptor: Record<string, unknown>) => {
        registrations.push({ kind: "slot", ...descriptor });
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
    expect(h.injected).toEqual(["plugins.bundle.config", "plugins.row.config", "settings.section"]);
    expect(h.registrations.filter((r) => r.kind === "slot").map((r) => r.key ?? r.id)).toEqual([
      CORDIS_ROW_ID, CORDIS_ROW_ID + "#" + CORDIS_ROW_ID, CORDIS_ROW_ID,
    ]);
    const section = h.registrations.filter((r) => r.kind === "slot").at(-1) as Record<string, unknown>;
    expect(section).toMatchObject({ name: "settings.section", id: CORDIS_ROW_ID, order: 40 });
    expect(typeof section.label).toBe("function");
  });

  it("keeps all 77 copy keys aligned and non-empty between zh and en", () => {
    const keys = Object.keys(zh);
    expect(keys).toHaveLength(77);
    expect(keys.sort()).toEqual(Object.keys(en).sort());
    for (const key of [
      "columnContextBudget", "retrying",
      "connectionTitle", "connectionHint", "baseUrlLabel", "inappKeyLabel",
      "connect", "connected", "configured", "unconfigured",
      "accountTitle", "loggedIn", "loggedOut", "creditsLabel", "creditsStale",
      "throttled", "autoSync", "autoMode", "manualMode", "syncSource",
      "tabAccounts", "tabModels", "tabCapabilities", "tabDiagnostics",
      "rewardsTitle", "autoSigninLabel", "autoDrawLabel", "runNow", "rewardsNeedLogin",
    ]) {
      expect(Object.keys(zh)).toContain(key);
    }
    expect(Object.keys(zh)).not.toContain("columnReasoning");
    expect(Object.keys(zh)).not.toContain("columnMultimodal");
    expect(Object.keys(zh)).not.toContain("columnLimits");
    for (const key of Object.keys(zh)) {
      expect(zh[key as keyof CardCopy].length).toBeGreaterThan(0);
      expect(en[key as keyof CardCopy].length).toBeGreaterThan(0);
    }
  });
});
