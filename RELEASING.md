# 发布流程（RELEASING）

> 本文件是仓库内发布规程。当前仓库已有 `package.json`、构建脚本、13 个测试文件（89 个用例）与 `lib/` 产物；
> `0.1.0` 已在本机 DSH Desktop 宿主装机验证（HMR 激活、`status` 200），但暴露「无配置页 / 模型列表为空」两症状；`0.1.1` 修复这两处，`0.2.0` 改为启动即自动同步本机已登录 DuMate 的账号状态、实时积分与运行时模型目录，`0.2.1` 补齐思考/输出分离与工具调用协议，`0.2.2` 把缺配置 / 传输失败 / 上游 HTTP 错误以标准 `finish error` / `aborted` 上报而不伪装成助手正文。**修复版均仅打包到工程目录由用户自行安装**，打标签、推送与 `0.1.1` / `0.2.0` / `0.2.1` / `0.2.2` / `0.2.3` 真实宿主复测仍待执行。
> 下列步骤在每次发版时由维护者逐项执行，任一阻断项未过即不得发版。

## 0. 发布前总则

- 每次发版都必须走完本清单，任一阻断项未过即**不得发版**。
- 发布顺序固定：**核对溯源与致谢 → 版本与变更 → 构建测试 → 随包清单 → 打标签 → 发布 → 复核**。
- 维护者对本清单的每一项留下可核对证据（命令输出、diff 或勾选项），不凭记忆签字。

## 1. 【强制 / 阻断项】核对溯源与致谢

> **「核对溯源与致谢」是发布前的强制步骤。** 目的：避免后续发版遗漏「谁的工作被参考、各自的许可证义务、这些事实如何随包分发」这三件事。

逐项核对，缺一即阻断：

1. **`THIRD_PARTY_NOTICES.md`**
   - 8 个参考项目齐全：概念溯源链 5 项 `dsh-dumate-connect`、`dumate2api`、`dsh-connect-trae`、`dsh-subagent-default-model`、`dsh-codex-connect`；实现参照 3 项 `corrinehu/dsh-workbuddy-connect`、`dingminhua/dsh-connect-workbuddy`、`dsh-connect-doubao`。
   - 每个项目的许可证标识与版权归属与上游 `LICENSE` 一致；未核实链接明确标「未核实」，**不得编造 URL**。
   - 第三节 Apache-2.0 第 4 条四项说明完整：保留声明 / NOTICE 说明 / 声明未修改 / 专利与商标不减损；`dsh-codex-connect` 仍是唯一非 MIT 项。
   - 若本版新增参考项目、改动许可证、或直接引入上游源码，本文件必须先于代码更新。
2. **`README.md` 与 `README.en.md`**
   - 致谢按「连接内核的参照」与「插件外观与结构的基准」两类如实标注，并同样列出 3 项实现参照；英文版（`Reference for the connection core` / `Baseline for the plugin appearance and structure`）**同等完整**，不得只改一种语言。
   - 间接转引的 Apache-2.0 项在「说明 / Note」中单独说明，不混入两类的 MIT 清单。
   - 未实现的能力（多模态核实、图片、自动续跑、账号池、DSML、CLI 等）一律标「规划中／未实现 / PLANNED / NOT IMPLEMENTED」，不得把设计目标写成现状；本机自动发现已在 `0.2.0` 实现，思考/输出分离与工具调用已在 `0.2.1` 实现，错误以标准 error finish 上报已在 `0.2.2` 实现，聊天流整体超时移除、长思考不被 8 秒定时器中断已在 `0.2.3` 实现，但 `0.1.1` / `0.2.0` / `0.2.1` / `0.2.2` / `0.2.3` 修复版「尚未在真实宿主复测」按同等口径如实标注。
3. **`docs/DESIGN.md` §5.3**
   - `src/`、`tests/`、`scripts/`、`tsdown.config.ts`、`vitest.config.ts`、`cordis.patch.yml` 每个文件都有三字段头：「参考了谁 / 参考了什么 / 改动了什么」；原创文件写明「无第三方参考实现」。JSON 配置因格式不支持注释，由 §5.3 归属表统一登记。
   - 归属表状态与磁盘一致；不得把「规划中／未实现」误用于已存在的文件。
   - 实测数据中的 `uin` 与昵称保持脱敏（`<uin>` / `<nickname>`）。
4. **`LICENSE`**
   - MIT 全文与 `Copyright (c) 2026 dannio` 未被改动；版权归属变更需先取得权利人确认并同步全部文档。
5. **随包分发（硬阻断项）**
   - `package.json` 的 `files` 白名单包含 `lib`、`cordis.patch.yml`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/DESIGN.md`。
   - 用 `npm pack --dry-run --json` 实测四份合规文档、`docs/DESIGN.md`、`cordis.patch.yml` 与 `lib/` 确实进入 tarball，且不含凭据、探针输出或源码；漏列即阻断。
6. **交叉核对**
    - 搜索是否存在未登记的参考项目名、过期链接、旧版权行、残留 `uin` / 昵称、以及「5 项」「尚无 package.json」「无任何第三方依赖」「6 个测试文件 / 34 个用例」「8 个测试文件 / 48 个用例」「7 列完整字段卡片」「三条路由」「两字段白名单」「19 个文案键」等过期口径。
   - 确认源文件头引用的每个项目都在 `THIRD_PARTY_NOTICES.md` §2 与双语致谢中登记。

核对证据写入发布记录（PR 描述或 tag 说明）：本清单 1–6 的逐项结论 + 执行的命令输出摘要。

## 2. 版本与变更（`0.2.3` 已更新）

- 按语义化版本更新 `package.json` 的 `version`（当前 `0.2.3`）。
- 变更记录写明「溯源与致谢规范」是否被触及；本仓库当前**无 `CHANGELOG.md`**，如需引入则先创建。
- 确认无未提交改动：`git status --porcelain` 为空。

## 3. 构建与测试（本地已通过；发版时重跑）

- 本仓库**无 lockfile**，使用 `npm install`（不要 `--frozen-lockfile`）→ `npm run typecheck` → `npm test` → `npm run build`。
- 实测基线：`tsc -p tsconfig.json` 与 `tsc --noUnusedLocals --noUnusedParameters` 通过；`vitest run` 13 个测试文件 / 89 个用例全通过（含上下文预算规则、404/503 退避状态机、独立行 id 与预算持久化、客户端运行时 inject、连接表单凭据隔离、缓存目录首刻可见与 last-good，以及本机自动发现的轮转日志扫描 / Key 逐个回环验活 / 账号公开投影 / 实时积分 / 运行时目录解析与 `/provider` 回退、真实 `LlmRuntime` 接缝（tools 到达 adapter 与 SDK 消息构造器）、SDK `BlockAssembler` 组装的思考/输出分离 / tools 往返 / 分片 tool_calls / usage / finish / abort）；`tsdown` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`。
- 4 个只读探针的静态契约由 `tests/probes.test.ts` 复核：只发 GET、不打印 token、不刷新凭据、不写盘、输出脱敏。
- 确认构建产物 `lib/` 被 `.gitignore` 忽略但被 `files` 白名单收录。

## 4. 随包清单复核（本轮已实测；发版时重跑）

- `npm pack --dry-run --json` 列出全部文件；实测 `entryCount=11`（本文件随包，`size` / `unpackedSize` 每次发版都变化，以当次输出为准）。
- 条目：`LICENSE`、`README.md`、`README.en.md`、`RELEASING.md`、`THIRD_PARTY_NOTICES.md`、`cordis.patch.yml`、`docs/DESIGN.md`、`lib/client.js`、`lib/index.d.ts`、`lib/index.js`、`package.json`。
- 复核 tarball 内的 `LICENSE` 与 `THIRD_PARTY_NOTICES.md` 内容与仓库一致；不得包含凭据、`.env`、日志、探针输出或本地实测原始数据。
- 本轮产物：`npm pack` 生成工程目录内的 `dsh-connect-dumate-0.2.3.tgz`；按用户要求**不写入宿主 / profile 目录**，由用户自行安装。

## 5. 打标签与发布（规划中／未实现）

- `git tag -a v<version> -m "v<version>"`；确认 tag 指向已通过第 1 节核对的提交。
- 按仓库约定的渠道发布；发布说明附第 1 节核对结论。
- `npm` 发布凭证本仓库未提供，不由本规程假定。

## 6. 发布后复核（`0.2.3` 待用户安装后执行）

- 下载/安装实际产物，确认四份合规文档随包可读。
- 在真实 DSH 宿主的模型选择器与模型管理卡片上做一次只读冒烟检查 —— `0.1.0` 已完成装机冒烟（`status` 200）但暴露两症状；用户自行安装 `0.2.3` 后需复核「设置页出现 + 启动即自动同步（登录状态 / 实时积分 / 模型切换列表出现 DuMate 分组）+ 重启 DuMate 后点自动同步可恢复 Key 轮换 + 用一次带工具的会话确认思考与正文分开、工具调用可完成 + 触发一次上游错误（如 429）确认以错误提示而非助手对话呈现 + 用一次长思考会话确认不再出现 8 秒后 `This operation was aborted`」，这是当前最大的未核实边界；不得用真实凭据产生非必要请求，也不发起真实 chat completion。
- 若发现溯源遗漏，先补 `THIRD_PARTY_NOTICES.md` 与双语 README，再发修订版，不静默修补已发布的包。

## 7. 探针与凭据安全（每次发布都适用）

- 探针仅用于取证，不进入运行时依赖，也不进入 tarball；发布物中若包含 `scripts/`，复核其仍为只读。
- 不提交任何 `uin`、昵称、token、`X-Dumate-Inapp-Key` 或凭据文件；`.gitignore` 的忽略规则保持有效。
- `node_modules` 忽略规则不带尾部斜杠，以便同时覆盖目录与临时符号链接。
