/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：console 凭据读取模块的离线单测：同域过滤/引号包裹/去引号的 Cookie 头拼接、
 *             AES-256-GCM 的 auth.json 解密、缺文件报错、对外只暴露计数不含任何值。
 */
import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createCipheriv, randomBytes } from "node:crypto";
import {
  buildCookieHeader, extractCsrfToken, loadConsoleCookies, consoleRequestHeaders,
  type ConsoleCookie,
} from "../src/console-credentials";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "dumate-console-"));
}

function encrypt(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

const sample: ConsoleCookie[] = [
  { name: "BDUSS", value: "abc", domain: ".baidu.com" },
  { name: "bce-session", value: '"a:b|c"', domain: ".bce.baidu.com" },
  { name: "bce-user-info", value: '"2026-11-18T00:00:00Z|abcdef"', domain: "console.bce.baidu.com" },
  { name: "other-site", value: "x", domain: ".example.com" },
];

describe("console credentials (in-memory only)", () => {
  it("builds a header only for matching domains and quotes special characters", () => {
    const header = buildCookieHeader(sample, "console.bce.baidu.com");
    expect(header).toContain("BDUSS=abc");
    expect(header).toContain('bce-session="a:b|c"');
    expect(header).toContain('bce-user-info="2026-11-18T00:00:00Z|abcdef"');
    expect(header).not.toContain("other-site");
  });

  it("extracts csrftoken from bce-user-info and unquotes it", () => {
    expect(extractCsrfToken(sample, "console.bce.baidu.com"))
      .toBe("2026-11-18T00:00:00Z|abcdef");
    expect(extractCsrfToken([{ name: "BDUSS", value: "x", domain: ".baidu.com" }], "console.bce.baidu.com"))
      .toBeNull();
  });

  it("decrypts auth.json cookies with the 32-byte key and keeps only known fields", () => {
    const dir = tempDir();
    const key = randomBytes(32);
    writeFileSync(join(dir, ".cookie-key"), key);
    writeFileSync(join(dir, "auth.json"), JSON.stringify({
      cookies: encrypt(JSON.stringify([...sample, { name: "bad", domain: ".baidu.com" }]), key),
    }));
    const loaded = loadConsoleCookies(dir);
    expect(loaded).toHaveLength(4);
    expect(loaded[0]).toMatchObject({ name: "BDUSS", value: "abc", domain: ".baidu.com" });
    expect(loaded.some((c) => c.name === "bad")).toBe(false);
    expect(loaded.every((c) => !("secret" in c))).toBe(true);
  });

  it("throws a credential-unavailable error when auth.json is missing", () => {
    expect(() => loadConsoleCookies(tempDir())).toThrow("console credentials unavailable");
  });

  it("exposes only the header, csrftoken and a count — never a cookie value", () => {
    const dir = tempDir();
    const key = randomBytes(32);
    writeFileSync(join(dir, ".cookie-key"), key);
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ cookies: encrypt(JSON.stringify(sample), key) }));
    const creds = consoleRequestHeaders(dir);
    expect(creds.cookieCount).toBe(4);
    expect(creds.csrftoken).toBe("2026-11-18T00:00:00Z|abcdef");
    expect(creds.cookieStr).toContain("BDUSS=abc");
    expect(Object.keys(creds).sort()).toEqual(["cookieCount", "cookieStr", "csrftoken"].sort());
  });
});
