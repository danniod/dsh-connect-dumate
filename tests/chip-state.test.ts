/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：tests/card-state.test.ts 的纯逻辑用例风格
 * 改动了什么：验证输入框积分徽标的纯逻辑层：dumate 选择判定、账号池投影、正在使用账号的兜底顺序与余额文案。
 */
import { describe, expect, it } from "vitest";
import {
  activeAccountOf, balanceText, dumateSelected, isChipStore, poolRows, readPool, CHIP_BRAND, CHIP_SEPARATOR, EMPTY_POOL,
} from "../src/chip-state";
import { DUMATE_PROVIDER, type CloudAccountPublic } from "../src/contract";

function account(patch: Partial<CloudAccountPublic> & { id: string }): CloudAccountPublic {
  return {
    uid: patch.uid ?? patch.id,
    nickname: patch.nickname ?? "",
    enabled: patch.enabled ?? true,
    lastUsedAt: patch.lastUsedAt ?? null,
    lastError: patch.lastError ?? null,
    active: patch.active ?? false,
    configured: patch.configured ?? true,
    points: patch.points ?? null,
    ...patch,
  };
}

describe("dumate selection", () => {
  it("only shows for the dumate provider, including the auto model", () => {
    expect(dumateSelected({ current: { provider: DUMATE_PROVIDER, model: "model-text" } })).toBe(true);
    expect(dumateSelected({ current: { provider: DUMATE_PROVIDER, model: "dm-auto-model" } })).toBe(true);
    expect(dumateSelected({ current: { provider: "deepseek", model: "chat" } })).toBe(false);
    expect(dumateSelected({ current: null })).toBe(false);
    expect(dumateSelected(null)).toBe(false);
    expect(dumateSelected(undefined)).toBe(false);
  });

  it("rejects stores that do not expose both snapshot methods", () => {
    expect(isChipStore({ getSnapshot: () => ({ current: null }), subscribe: () => () => {} })).toBe(true);
    expect(isChipStore({ getSnapshot: () => ({ current: null }) })).toBe(false);
    expect(isChipStore({ subscribe: () => () => {} })).toBe(false);
    expect(isChipStore(null)).toBe(false);
  });
});

describe("pool projection", () => {
  it("keeps only real accounts and reads the active id", () => {
    const pool = readPool({
      accounts: [{ id: "a1" }, null, "junk", { nope: 1 }],
      activeAccountId: "a1",
      configured: true,
    });
    expect(pool.accounts.map((entry) => entry.id)).toEqual(["a1"]);
    expect(pool.activeAccountId).toBe("a1");
    expect(pool.configured).toBe(true);
    expect(readPool(null)).toEqual(EMPTY_POOL);
    expect(readPool({ accounts: "junk" })).toEqual(EMPTY_POOL);
  });

  it("prefers the active flag, then the active id, and gives up when neither matches", () => {
    const flagged = account({ id: "a1", active: true });
    const other = account({ id: "a2" });
    expect(activeAccountOf({ accounts: [other, flagged], activeAccountId: "a2", configured: true })?.id).toBe("a1");
    expect(activeAccountOf({ accounts: [other, flagged], activeAccountId: "", configured: true })?.id).toBe("a1");
    expect(activeAccountOf(readPool({ accounts: [{ id: "a9" }], activeAccountId: "a2" }))).toBeNull();
  });

  it("shows a dash until a points snapshot exists and rounds the rest", () => {
    expect(balanceText(null)).toBe("—");
    expect(balanceText(account({ id: "a1" }))).toBe("—");
    expect(balanceText(account({ id: "a1", points: { balance: 12.6, expiring: null, updatedAt: 1 } }))).toBe("13");
  });

  it("rows put the account in use first and fall back nickname -> uid -> id", () => {
    const rows = poolRows(readPool({
      accounts: [
        { id: "a1", uid: "u1", nickname: "Daniel", enabled: true, points: { balance: 7.4, expiring: { amount: 3, expiresAt: "2027-01-01T00:00:00.000Z" }, updatedAt: 1 } },
        { id: "a2", uid: "u2", nickname: "", enabled: false, lastError: "cookie expired" },
      ],
      activeAccountId: "a2",
      configured: true,
    }));
    expect(rows.map((row) => row.id)).toEqual(["a2", "a1"]);
    expect(rows[0]).toMatchObject({ name: "u2", balance: "—", active: true, enabled: false, failed: true, expiring: null });
    expect(rows[1]).toMatchObject({ name: "Daniel", balance: "7", active: false, enabled: true, failed: false });
    expect(rows[1].expiring).toEqual({ amount: 3, expiresAt: "2027-01-01T00:00:00.000Z" });
  });

  it("keeps the brand prefix stable and separates it from the balance with a dot", () => {
    expect(CHIP_BRAND).toBe("DuMate");
    expect(CHIP_SEPARATOR).toBe("·");
  });
});
