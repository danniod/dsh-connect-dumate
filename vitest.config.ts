/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的测试配置：仅收集 tests 目录下的 TypeScript 测试文件、node 环境、关闭全局注入；不引用上游源码。
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globals: false
  }
});
