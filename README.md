# dsh-connect-dumate

> 让 DeepSeek Harness（DSH）通过本机安装的 **DuMate（百度搭子）** 桌面端使用其模型。
>
> **当前状态：文档与合规基线阶段，插件实现规划中／未实现。** 本仓库尚无 `package.json`、构建产物或可安装的插件包。下文凡标注「规划中／未实现」的章节都不是现状，不表示已经具备的能力。

## 项目定位与现状

本项目是一个 DSH 连接插件：复用本机 DuMate 桌面端已经登录的凭据与本地回环代理，把 DuMate 的模型接入 DSH 的模型选择器，并让模型管理卡片如实展示上游返回的积分倍率、推理档位与多模态标记。

本次提交只固化三件事：**谁的工作被参考、各自的许可证义务、这些事实如何随包分发**。当前文件：

| 文件 | 作用 |
| --- | --- |
| `LICENSE` | 本项目 MIT 全文（`Copyright (c) 2026 dannio`） |
| `THIRD_PARTY_NOTICES.md` | 5 个参考项目、许可证与 Apache-2.0 第 4 条单独履行说明 |
| `README.md` / `README.en.md` | 中英双语项目说明与两类致谢 |
| `RELEASING.md` | 发布流程，「核对溯源与致谢」为强制步骤 |
| `docs/DESIGN.md` | 设计事实、脱敏实测数据、§5.3 源文件头标注规范与逐文件归属 |
| `scripts/probe-*.mjs` | 4 个只读探针（不打印 token、不刷新凭据、不写入） |
| `.gitignore` | 忽略 `node_modules/`、`lib/`、凭据与日志 |

## 设计目标（规划中／未实现）

- **连接内核**：以 `createProvider(...)` + `openAICompletionsApi()` 注册 provider，指向本机回环代理（形如 `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`），沿用本机已登录会话，不自建登录流程。
- **模型管理卡片（数据基础已实测）**：上游一次返回 **28 个模型（其中 16 个 `cli` 模型）**，并带 **credits 倍率、reasoning 档位与多模态标记**；参照实现除 `id/name/tokens` 外全部丢弃。本项目的卡片按完整字段逐项勾选启用，刷新为草稿操作、需显式保存。
- **凭据处理**：只读发现、只读校验；不打印 token、不刷新凭据、不写回凭据文件；uin 与昵称一律脱敏。
- **溯源随包**：`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md` 进入 `package.json` 的 `files` 白名单（规划中／未实现，见 `RELEASING.md`）。

## 安装（规划中／未实现）

实现落地后本节给出：Node / DSH 版本要求、`pnpm install`、`pnpm build`、插件目录或 npm 包安装位置、启用方式。当前仓库无构建脚本与可安装产物，**请勿按占位说明操作**。

## 配置（规划中／未实现）

| 配置项 | 计划含义 | 状态 |
| --- | --- | --- |
| 本机 DuMate 回环端口 | 从桌面端运行时状态只读取证，不硬编码端口 | 规划中／未实现 |
| 模型启用清单 | 由模型管理卡片显式保存，默认不猜多模态能力 | 规划中／未实现 |
| 凭据来源 | 只读复用桌面端已有会话，不新增、不刷新、不落盘 | 规划中／未实现 |
| 探针基址 | `DUMATE_PROBE_BASE_URL` 环境变量，仅用于 4 个只读探针 | 已实现（探针） |

## 使用（规划中／未实现）

实现落地后的预期流程：启用插件 → 在 DSH 模型选择器中看到 DuMate 模型（显示名带积分倍率）→ 在模型管理卡片刷新目录并勾选 → 保存后按 `provider + model id` 路由。此流程当前**不可执行**。

## 只读探针（已实现）

| 脚本 | 取证内容 |
| --- | --- |
| `scripts/probe-models.mjs` | 上游模型目录：28 个模型 / 16 个 `cli`、credits 倍率、reasoning 档位、多模态标记、上下文与输出上限 |
| `scripts/probe-credits.mjs` | 积分余额与倍率（脱敏输出，实测 7150） |
| `scripts/probe-account.mjs` | 本机凭据的可达性核对（uin / 昵称以 `<uin>` / `<nickname>` 占位，均可用） |
| `scripts/probe-local-endpoint.mjs` | 本机 DuMate 回环端点 / 版本形态的只读可达性核对（第 4 项实证尚待补充，见 `docs/DESIGN.md` §4） |

四个探针的共同契约：**只发 GET**、**不打印 token 或凭据**、**不调用刷新凭据接口**、**不写任何文件**、**输出统一脱敏**。它们不依赖第三方包，仅用 Node 内置 `fetch`；基址由环境变量给出，未设置则空跑退出，绝不猜测或写入本机状态。

## 实测数据（脱敏）

- 上游 `/v3/config` 形态返回 **200、28 个模型**，其中 **16 个 `cli` 模型**；字段含 credits 倍率、上下文/输出上限、reasoning 档位与多模态标记。参照实现仅保留 `id/name/tokens`，其余字段全部丢弃 —— 这是模型管理卡片必须重新取证的原因。
- 本机 DuMate 凭据**均可用**，积分为 **7150**；所有 `uin` 与昵称已替换为 `<uin>` / `<nickname>`，探针输出不含任何原始值。
- 本机回环代理形态：`http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`（端口随桌面端运行实例变化，不固化）。
- 说明：用户提供的实证说明在「并证实」处被截断，第 4 项结论标为**待补充实证**，不推断补齐；完整记录见 `docs/DESIGN.md` §4。

## 工作原理（规划中／未实现）

预期分层：`src/index.ts`（注册）→ `src/provider.ts`（回环 shim + provider）→ `src/credentials.ts`（只读取证）→ `src/model-card.tsx`（完整字段卡片）。所有借鉴点按 `docs/DESIGN.md` §5.3 的三字段头标注。当前这些源文件**尚不存在**。

## 目录结构

```text
.
├── LICENSE
├── README.md
├── README.en.md
├── THIRD_PARTY_NOTICES.md
├── RELEASING.md
├── docs/DESIGN.md
├── scripts/probe-models.mjs
├── scripts/probe-credits.mjs
├── scripts/probe-account.mjs
├── scripts/probe-local-endpoint.mjs
└── .gitignore
```

## 致谢

本项目站在以下开源工作之上。按借鉴性质分为两类，完整清单与许可证义务见 `THIRD_PARTY_NOTICES.md`。

### 连接内核的参照

- **`dsh-dumate-connect`**（MIT，Copyright (c) Corrine Hu）—— DuMate 桌面端接入 DSH 的连接内核、本机凭据与 provider 注册思路。该仓库未公开／链接未核实（实测 404），故不引用未核实 URL。
- **`dumate2api`**（MIT，Copyright (c) 2026 dumate2api contributors）—— https://github.com/wearetheone777/dumate2api ：DuMate 后端到 OpenAI / Anthropic / Google 三协议网关的端点形态、无 GUI 拉起后端。
- 两者共同决定了「连接内核」这一侧的取证范围：本地回环代理、上游模型目录、凭据只读。

### 插件外观与结构的基准

- **`dsh-connect-trae`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-trae ：插件目录骨架、宿主注册流程、模型管理卡片、双语 README 与发布文档的组织方式。
- **`dsh-subagent-default-model`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-subagent-default-model ：子代理默认模型设置与模型元数据呈现的参照。
- 两者共同决定了插件「长什么样、怎么摆」：卡片字段、配置分层、文档骨架。

### 说明

- **`dsh-codex-connect`**（Apache License 2.0）—— https://github.com/franksong2702/dsh-codex-connect ：经 `dsh-dumate-connect` **间接转引**其 DSH 插件结构与 provider 注册思路，是唯一非 MIT 参考项。本项目未复制或修改其源码，仍按 Apache-2.0 第 4 条在 `THIRD_PARTY_NOTICES.md` 第三节单独履行：保留声明、NOTICE 说明、声明未修改、专利与商标不减损。
- 致谢是溯源事实，不是背书；本项目不打包以上任何项目的源码或二进制。

## 第三方开源依赖

实现落地后本节列出运行时依赖（预计 `@deepseek-ai/dsh-llm`、`@earendil-works/pi-ai` 等，以实际 `package.json` 为准）。当前仓库**无任何第三方依赖**；4 个探针仅使用 Node 内置模块。参考项目与许可证统一见 `THIRD_PARTY_NOTICES.md`。

## 许可证

本项目以 **MIT License** 发布，`Copyright (c) 2026 dannio`，全文见 `LICENSE`。
第三方参考项目的许可证与 Apache-2.0 第 4 条声明义务见 `THIRD_PARTY_NOTICES.md`；两者均随包分发。
