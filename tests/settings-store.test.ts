/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目设置文件闭合白名单单测：只落盘六类字段，账号池逐条校验、按 BDUSS 尾 6 位去重、
 *             50 条上限、Cookie 必须含 BDUSS、文件 mode 0600 且响应绝不回显 Cookie；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  MAX_ACCOUNTS, normaliseAccountRefresh, normaliseAccountCookie,
  normaliseAccounts, normaliseScheduleMode, normaliseSettings,
  writeStoredSettings, patchStoredSettings, normaliseAutoLevels, readStoredSettings,
} from "../src/settings-store";
import {
  ENABLED_MODEL_IDS_FIELD, CONTEXT_BUDGETS_FIELD, ACCOUNT_REFRESH_FIELD,
  ACCOUNTS_FIELD, SCHEDULE_MODE_FIELD, ACTIVE_ACCOUNT_ID_FIELD, AUTO_MODEL_FIELD, type CloudAccount,
} from "../src/contract";


function temporarySettings(): string {
  return join(mkdtempSync(join(tmpdir(), "dumate-store-")), "settings.json");
}

const account = (id: string, bduss: string): CloudAccount => ({
  id,
  cookie: "BDUSS=" + bduss + ";STOKEN=st",
  enabled: true,
  uid: undefined,
  nickname: undefined,
  lastUsedAt: null,
  lastError: null,
  createdAt: 1730000000000,
});

describe("settings store", () => {
  it("persists only explicit per-account check-in consent", () => {
    const rows = normaliseAccounts([
      { ...account("a", "AAAAAA"), autoCheckIn: true }, account("b", "BBBBBB"),
      { ...account("c", "CCCCCC"), autoCheckIn: "true" },
    ]);
    expect(rows?.map(row => row.autoCheckIn === true)).toEqual([true, false, false]);
    const saved = writeStoredSettings({ accounts: rows }, temporarySettings());
    expect(saved.accounts?.map(row => row.autoCheckIn === true)).toEqual([true, false, false]);
  });
  it("keeps only six closed field groups and never persists a credential outside accounts", () => {
    const normalised = normaliseSettings({
      baseUrl: "http://127.0.0.1:52125/api/",
      cachedModels: [],
      cachedAt: 1730000000000,
      webMode: true,
      gatewayMode: false,
      [ENABLED_MODEL_IDS_FIELD]: ["a"],
      [CONTEXT_BUDGETS_FIELD]: { a: 200000 },
      [ACCOUNT_REFRESH_FIELD]: 30,
      [ACCOUNTS_FIELD]: [account("a", "AAAAAA")],
      [SCHEDULE_MODE_FIELD]: "auto",
      [ACTIVE_ACCOUNT_ID_FIELD]: "a",
      autoSignin: true,
      autoDraw: false,
      webCookie: "BDUSS=abc;STOKEN=def",
      inappKey: "SECRET_VALUE",
      unexpected: true,
    } as never);
    const legacy = normalised as unknown as Record<string, unknown>;
    expect(legacy.baseUrl).toBeUndefined();
    expect(legacy.cachedModels).toBeUndefined();
    expect(legacy.webCookie).toBeUndefined();
    expect(legacy.autoSignin).toBeUndefined();
    expect(legacy.autoDraw).toBeUndefined();
    expect(normalised[ENABLED_MODEL_IDS_FIELD]).toEqual(["a"]);
    expect(normalised[CONTEXT_BUDGETS_FIELD]).toEqual({ a: 200000 });
    expect(normalised[ACCOUNT_REFRESH_FIELD]).toBe(30);
    expect(normalised[ACCOUNTS_FIELD]).toHaveLength(1);
    expect(normalised[SCHEDULE_MODE_FIELD]).toBe("auto");
    expect(normalised[ACTIVE_ACCOUNT_ID_FIELD]).toBe("a");
    expect(Object.keys(normalised).sort()).toEqual([
      ACCOUNT_REFRESH_FIELD, ACCOUNTS_FIELD, ACTIVE_ACCOUNT_ID_FIELD,
      CONTEXT_BUDGETS_FIELD, ENABLED_MODEL_IDS_FIELD, SCHEDULE_MODE_FIELD,
    ].sort());
    expect(JSON.stringify(normalised)).not.toContain("SECRET_VALUE");
  });

  it("normalises an account cookie as a bounded BDUSS string only", () => {
    expect(normaliseAccountCookie(undefined)).toBeUndefined();
    expect(normaliseAccountCookie(null)).toBeUndefined();
    expect(normaliseAccountCookie(42)).toBeUndefined();
    expect(normaliseAccountCookie("")).toBeUndefined();
    expect(normaliseAccountCookie("   ")).toBeUndefined();
    expect(normaliseAccountCookie("STOKEN=abc")).toBeUndefined();
    expect(normaliseAccountCookie("x".repeat(65537))).toBeUndefined();
    expect(normaliseAccountCookie("  BDUSS=abc;STOKEN=def  ")).toBe("BDUSS=abc;STOKEN=def");
    expect(normaliseAccountCookie("BDUSS=" + "x".repeat(65530))).toBe("BDUSS=" + "x".repeat(65530));
  });

  it("deduplicates by BDUSS tail, drops bad entries and caps the pool at 50", () => {
    const good = [account("a", "AAAAAA"), account("b", "BBBBBB")];
    expect(normaliseAccounts([...good, account("c", "AAAAAA"), { id: "bad" } as never, null as never]))
      .toEqual(good);
    const many = Array.from({ length: MAX_ACCOUNTS + 1 }, (_, i) => account("a" + i, "B" + String(i).padStart(5, "0")));
    expect(normaliseAccounts(many)).toBeUndefined();
  });

  it("accepts only the closed schedule modes", () => {
    expect(normaliseScheduleMode("manual")).toBe("manual");
    expect(normaliseScheduleMode("auto")).toBe("auto");
    expect(normaliseScheduleMode("random")).toBeUndefined();
    expect(normaliseScheduleMode(undefined)).toBeUndefined();
  });

  it("rejects out-of-range account refresh intervals", () => {
    expect(normaliseAccountRefresh(12)).toBeUndefined();
    expect(normaliseAccountRefresh(-1)).toBeUndefined();
    expect(normaliseAccountRefresh("60")).toBeUndefined();
    expect(normaliseAccountRefresh(0)).toBe(0);
    expect(normaliseAccountRefresh(300)).toBe(300);
  });

  it("writes the settings file with mode 0600 and keeps cookies out of any public value", () => {
    const path = temporarySettings();
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account("a", "AAAAAA")] }, path);
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
    }
    const raw = readFileSync(path, "utf8");
    expect(raw).toContain("BDUSS=AAAAAA");
    expect(raw).not.toContain("SECRET_VALUE");
  });

  it("patch preserves the account pool when saving selections", () => {
    const path = temporarySettings();
    writeStoredSettings({ [ACCOUNTS_FIELD]: [account("a", "AAAAAA")] }, path);
    const committed = patchStoredSettings({
      [ENABLED_MODEL_IDS_FIELD]: ["a"], [CONTEXT_BUDGETS_FIELD]: { a: 1000000 },
    }, path);
    expect(committed[ACCOUNTS_FIELD]).toHaveLength(1);
    expect(committed[ENABLED_MODEL_IDS_FIELD]).toEqual(["a"]);
    expect(committed[CONTEXT_BUDGETS_FIELD]).toEqual({ a: 1000000 });
    const raw = readFileSync(path, "utf8");
    expect(raw).not.toContain("SECRET_VALUE");
    expect(JSON.parse(raw).inappKey).toBeUndefined();
  });
});

describe("auto model settings", () => {
  it("round-trips one tier per channel", () => {
    const path = temporarySettings();
    writeStoredSettings({ [AUTO_MODEL_FIELD]: { text: "L2", mm: "L0" } } as never, path);
    expect(readStoredSettings(path).autoLevels).toEqual({ text: "L2", mm: "L0" });
  });

  it("converges the multimodal channel to its only real tier", () => {
    expect(normaliseAutoLevels({ text: "L1", mm: "L2" })).toEqual({ text: "L1", mm: "L0" });
  });

  it("rejects the whole record when one channel is unknown", () => {
    expect(normaliseAutoLevels({ text: "L1", mm: "L9" })).toBeUndefined();
    expect(normaliseAutoLevels({ text: "L1" })).toBeUndefined();
    expect(normaliseAutoLevels(null)).toBeUndefined();
    expect(normaliseAutoLevels("L0")).toBeUndefined();
  });

  it("reads the 0.3.x {track, level} shape as the tier of that one channel", () => {
    expect(normaliseSettings({ [AUTO_MODEL_FIELD]: { track: "mm", level: "L1" } }).autoLevels)
      .toEqual({ text: "L0", mm: "L0" });
    expect(normaliseSettings({ [AUTO_MODEL_FIELD]: { track: "text", level: "L2" } }).autoLevels)
      .toEqual({ text: "L2", mm: "L0" });
    expect(normaliseSettings({ [AUTO_MODEL_FIELD]: { track: "x", level: "L1" } }).autoLevels).toBeUndefined();
  });
});
