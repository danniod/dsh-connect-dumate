/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的测试配置：仅收集 tests 目录下的 TypeScript 测试文件、node 环境、关闭全局注入；
 * 固定 TZ=Asia/Shanghai 使断言本地时间格式的用例在 UTC 的 CI runner 与开发机上结果一致；不引用上游源码。
 */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globals: false,
    env: { TZ: "Asia/Shanghai" }
  }
});
