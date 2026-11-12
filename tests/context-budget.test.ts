/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的本地 DSH 上下文预算规则单测：≤200K 固定最大值、>200K 默认 200K 且只能切到模型最大值、
 *             未知上限省略、宽松/严格两种校验；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import {
  DEFAULT_CONTEXT_BUDGET, hasBudgetChoice, budgetOptions, selectedBudget,
  effectiveContextWindow, normaliseContextBudgets, strictContextBudgets,
} from "../src/context-budget";

describe("local DSH context budget", () => {
  it("keeps the native window when it is at most 200K", () => {
    expect(hasBudgetChoice(128000)).toBe(false);
    expect(budgetOptions(128000)).toEqual([]);
    expect(selectedBudget(128000, 1000000)).toBeNull();
    expect(effectiveContextWindow(128000, 1000000)).toBe(128000);
    expect(effectiveContextWindow(DEFAULT_CONTEXT_BUDGET, DEFAULT_CONTEXT_BUDGET)).toBe(200000);
  });

  it("defaults to 200K above 200K and only allows the native maximum", () => {
    expect(hasBudgetChoice(1000000)).toBe(true);
    expect(budgetOptions(1000000)).toEqual([200000, 1000000]);
    expect(selectedBudget(1000000, undefined)).toBe(200000);
    expect(selectedBudget(1000000, 500000)).toBe(200000);
    expect(selectedBudget(1000000, 1000000)).toBe(1000000);
    expect(effectiveContextWindow(1000000, undefined)).toBe(200000);
    expect(effectiveContextWindow(1000000, 1000000)).toBe(1000000);
    expect(effectiveContextWindow(1000000, 500000)).toBe(200000);
  });

  it("never guesses an unknown or invalid window", () => {
    expect(effectiveContextWindow(null, undefined)).toBeNull();
    expect(effectiveContextWindow(0, undefined)).toBeNull();
    expect(effectiveContextWindow(Number.NaN, undefined)).toBeNull();
    expect(budgetOptions(null)).toEqual([]);
    expect(hasBudgetChoice(null)).toBe(false);
  });

  it("normalises loose disk values but rejects invalid API payloads", () => {
    expect(normaliseContextBudgets({ a: 1000000, b: 0, c: -1, d: 1.5, e: "3", "": 5 })).toEqual({ a: 1000000 });
    expect(normaliseContextBudgets([])).toEqual({});
    expect(normaliseContextBudgets(null)).toEqual({});
    expect(strictContextBudgets({ a: 1000000 })).toEqual({ a: 1000000 });
    expect(strictContextBudgets({ a: 0 })).toBeNull();
    expect(strictContextBudgets({ "": 5 })).toBeNull();
    expect(strictContextBudgets(undefined)).toBeNull();
  });
});
