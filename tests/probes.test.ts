/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的探针静态契约单测：复核四个探针只发 GET、不写文件、输出含脱敏占位；不引用上游源码。
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), "scripts");
const probes = readdirSync(dir).filter((f) => f.startsWith("probe-") && f.endsWith(".mjs"));

describe("read-only probes", () => {
  it("ships the four probes", () => {
    expect(probes.sort()).toEqual([
      "probe-account.mjs", "probe-credits.mjs",
      "probe-local-endpoint.mjs", "probe-models.mjs",
    ]);
  });

  for (const file of probes) {
    it(file + " stays GET-only, credential-free and non-writing", () => {
      const source = readFileSync(join(dir, file), "utf8");
      expect(source).toContain("DUMATE_PROBE_BASE_URL");
      expect(source).toMatch(/method:\s*["']GET["']/);
      expect(source).not.toMatch(/method:\s*["'](POST|PUT|PATCH|DELETE)["']/i);
      expect(source).not.toMatch(/writeFile|appendFile|createWriteStream|renameSync|unlinkSync/);
      expect(source).toContain("<redacted>");
      expect(source).toContain("<uin>");
    });
  }
});
