# 发布流程（RELEASING）

> 本文件是仓库内发布规程。当前仓库处于文档与合规基线阶段，尚无 `package.json`、构建脚本或 npm 发布凭证；
> 下列步骤在实现落地后由维护者逐项执行，标「规划中」的项不得提前宣称完成。

## 0. 发布前总则

- 每次发版都必须走完本清单，任一阻断项未过即**不得发版**。
- 发布顺序固定：**核对溯源与致谢 → 版本与变更 → 构建测试 → 随包清单 → 打标签 → 发布 → 复核**。
- 维护者对本清单的每一项留下可核对证据（命令输出、diff 或勾选项），不凭记忆签字。

## 1. 【强制 / 阻断项】核对溯源与致谢

> **「核对溯源与致谢」是发布前的强制步骤。** 目的：避免后续发版遗漏「谁的工作被参考、各自的许可证义务、这些事实如何随包分发」这三件事。

逐项核对，缺一即阻断：

1. **`THIRD_PARTY_NOTICES.md`**
   - 5 个参考项目齐全：`dsh-dumate-connect`、`dumate2api`、`dsh-connect-trae`、`dsh-subagent-default-model`、`dsh-codex-connect`。
   - 每个项目的许可证标识与版权归属与上游 `LICENSE` 一致；未核实链接明确标「未核实」，**不得编造 URL**。
   - 第三节 Apache-2.0 第 4 条四项说明完整：保留声明 / NOTICE 说明 / 声明未修改 / 专利与商标不减损；`dsh-codex-connect` 仍是唯一非 MIT 项。
   - 若本版新增参考项目、改动许可证、或直接引入上游源码，本文件必须先于代码更新。
2. **`README.md` 与 `README.en.md`**
   - 致谢按「连接内核的参照」与「插件外观与结构的基准」两类如实标注；英文版（`Reference for the connection core` / `Baseline for the plugin appearance and structure`）**同等完整**，不得只改一种语言。
   - 间接转引的 Apache-2.0 项在「说明 / Note」中单独说明，不混入两类的 MIT 清单。
   - 未实现的能力一律标「规划中／未实现 / PLANNED / NOT IMPLEMENTED」，不得把设计目标写成现状。
3. **`docs/DESIGN.md` §5.3**
   - 新增/改动的每个源文件都在逐文件归属表里有三字段标注：「参考了谁 / 参考了什么 / 改动了什么」；原创文件写明「无第三方参考实现」。
   - 实测数据中的 uin 与昵称保持脱敏（`<uin>` / `<nickname>`）。
4. **`LICENSE`**
   - MIT 全文与 `Copyright (c) 2026 dannio` 未被改动；版权归属变更需先取得权利人确认并同步全部文档。
5. **随包分发**
   - `package.json` 的 `files` 白名单包含 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`  （当前规划中／未实现，实现落地后成为硬阻断项）。
   - 用 `npm pack --dry-run` 实测这四个文件确实进入 tarball；漏列即阻断。
6. **交叉核对**
   - 搜索是否存在未登记的参考项目名、过期链接、旧版权行、残留 uin/昵称。

核对证据写入发布记录（PR 描述或 tag 说明）：本清单 1–6 的逐项结论 + 执行的命令输出摘要。

## 2. 版本与变更（规划中／未实现）

- 按语义化版本更新 `package.json` 的 `version`。
- 在 `CHANGELOG.md` 记录本版变更，文档类变更要写明「溯源与致谢规范」是否被触及。
- 确认无未提交改动：`git status --porcelain` 为空。

## 3. 构建与测试（规划中／未实现）

- `pnpm install --frozen-lockfile`、`pnpm build`、`pnpm test` 全部通过。
- 4 个只读探针的静态契约复核：只发 GET、不打印 token、不刷新凭据、不写盘、输出脱敏。
- 确认构建产物 `lib/` 被 `.gitignore` 忽略但被 `files` 白名单收录。

## 4. 随包清单复核（规划中／未实现）

- `npm pack --dry-run --json` 列出全部文件；不得包含凭据、`.env`、日志、探针输出或本地实测原始数据。
- 复核 tarball 内的 `LICENSE` 与 `THIRD_PARTY_NOTICES.md` 内容与仓库一致。

## 5. 打标签与发布（规划中／未实现）

- `git tag -a v<version> -m "v<version>"`；确认 tag 指向已通过第 1 节核对的提交。
- 按仓库约定的渠道发布；发布说明附第 1 节核对结论。

## 6. 发布后复核

- 下载/安装实际产物，确认四份合规文档随包可读。
- 在模型选择器与模型管理卡片上做一次只读冒烟检查；不得用真实凭据产生非必要请求。
- 若发现溯源遗漏，先补 `THIRD_PARTY_NOTICES.md` 与双语 README，再发修订版，不静默修补已发布的包。

## 7. 探针与凭据安全（每次发布都适用）

- 探针仅用于取证，不进入运行时依赖；发布物中若包含 `scripts/`，复核其仍为只读。
- 不提交任何 `uin`、昵称、token、`X-Dumate-Inapp-Key` 或凭据文件；`.gitignore` 的忽略规则保持有效。
