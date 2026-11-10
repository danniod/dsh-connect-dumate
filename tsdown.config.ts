/**
 * 参考了谁：无第三方参考实现
 * 参考了什么：无
 * 改动了什么：本项目的构建配置：node 入口产出 lib/index.js 与类型声明、client 入口以 CJS 包装供宿主加载；不引用上游源码。
 */
import { defineConfig } from "tsdown";

const PEERS = [
  "@deepseek-ai/cordis",
  "@deepseek-ai/dsh-host-webserver",
  "@deepseek-ai/dsh-llm",
  "@deepseek-ai/dsh-llm-pi-ai",
  "@deepseek-ai/schemastery",
  "@earendil-works/pi-ai",
  "react",
  "react/jsx-runtime"
];

const nodeConfig = defineConfig({
  entry: { index: "src/index.ts" },
  outDir: "lib",
  format: "esm",
  platform: "node",
  target: "node22",
  dts: true,
  sourcemap: false,
  clean: false,
  outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
  external: PEERS
});

const clientConfig = defineConfig({
  entry: { client: "src/client.ts" },
  outDir: "lib",
  format: "cjs",
  platform: "browser",
  target: "es2022",
  dts: false,
  sourcemap: false,
  clean: false,
  external: ["react", "react/jsx-runtime"],
  outExtensions: () => ({ js: ".js" }),
  banner: { js: 'window.__ModuleLoader__.load({ id: "dsh-connect-dumate", factory: (require) => { var module = { exports: {} }; var exports = module.exports; Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });' },
  footer: { js: ' return module.exports; } });' }
});

export default defineConfig([nodeConfig, clientConfig]);
