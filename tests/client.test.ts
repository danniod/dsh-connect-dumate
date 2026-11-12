/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的客户端装配单测：用假宿主验证 locale / keyed 插槽 / settings.section / configForms 全部使用独立 Cordis 行 id，
 *             并验证精简后的中英文案键一一对应；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import { apply, name, inject, zh, en } from "../src/client";
import { LOCALE_NAMESPACE, CORDIS_ROW_ID, PLUGIN_ID } from "../src/contract";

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
    expect(inject).toContain("@deepseek-ai/dsh-client-ui-slots");
    expect(h.registrations[0]).toMatchObject({ kind: "locale", namespace: LOCALE_NAMESPACE });
    expect(h.got).toContain(CORDIS_ROW_ID);
    expect(h.injected).toEqual(["plugins.bundle.config", "plugins.row.config", "settings.section"]);
    expect(h.registrations.filter((r) => r.kind === "slot").map((r) => r.key ?? r.id)).toEqual([
      CORDIS_ROW_ID, CORDIS_ROW_ID + "#" + CORDIS_ROW_ID, CORDIS_ROW_ID,
    ]);
  });

  it("keeps the slimmed-down copy keys aligned between zh and en", () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    expect(Object.keys(zh)).toContain("columnContextBudget");
    expect(Object.keys(zh)).toContain("retrying");
    expect(Object.keys(zh)).not.toContain("columnReasoning");
    expect(Object.keys(zh)).not.toContain("columnMultimodal");
    expect(Object.keys(zh)).not.toContain("columnLimits");
  });
});
