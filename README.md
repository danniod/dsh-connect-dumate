# dsh-connect-dumate

> 让 DeepSeek Harness（DSH）通过本机安装的 **DuMate（百度搭子）** 桌面端使用其模型。

## 项目定位与现状

本项目是一个 DSH 连接插件：复用本机 DuMate 桌面端已经登录的凭据与本地回环代理，把 DuMate 的模型按本地 DSH 上下文预算接入 DSH 的模型选择器；模型管理卡片精简展示模型名称 / id、积分倍率、最大上下文与按模型选择的本地预算。

- **已实现**：`src/` 下 12 个源文件、8 个测试文件（48 个用例）、`tsdown` 构建产出 `lib/`、`npm pack --dry-run` 随包清单、4 个只读探针。
- **未对真实宿主 / SDK 运行时验证**：本机没有 DSH 宿主运行时验证环境；`ctx.llm`、`webServer`、`settingsScope`、客户端插槽与事件名按已安装声明和本机同系列 SDK 类型建模。Desktop 启动时 `webServer` 尚未挂载导致的卡片 404/503 已按「宿主路由尚未就绪」做指数退避自动重试（单测覆盖），但真实宿主装配与装机冒烟**规划中／未实现**。
- **规划中／未实现**：自动发现回环端口、自动派生 `X-Dumate-Inapp-Key`、多模态能力核实、工具调用、图片输入、自动续跑、账号池、DSML、CLI。这些能力不宣称可用。

| 文件 | 作用 |
| --- | --- |
| `LICENSE` | 本项目 MIT 全文（`Copyright (c) 2026 dannio`） |
| `THIRD_PARTY_NOTICES.md` | 8 个参考项目（5 项概念溯源链 + 3 项实现参照）、许可证与 Apache-2.0 第 4 条单独履行说明 |
| `README.md` / `README.en.md` | 中英双语项目说明与两类致谢（同等完整） |
| `RELEASING.md` | 发布流程，「核对溯源与致谢」为强制阻断步骤 |
| `docs/DESIGN.md` | 设计事实、脱敏实测数据、§5.3 源文件头标注规范与逐文件归属表 |
| `package.json` / `tsconfig.json` / `tsdown.config.ts` / `vitest.config.ts` | 依赖、类型检查、构建与测试配置 |
| `cordis.patch.yml` | 宿主 bundle 的最小 insert 装配 |
| `src/` | 插件实现：宿主入口、provider、目录解析、凭据脱敏、状态机、上下文预算、设置存储、client 装配、模型卡片、文案 |
| `tests/` | 48 个用例：目录字段、上下文预算规则、404/503 退避状态机、凭据只读、provider 协议、宿主路由与护栏、独立行 id 与预算持久化、客户端独立行 id、探针静态契约 |
| `scripts/probe-*.mjs` | 4 个只读探针（不打印 token、不刷新凭据、不写入） |
| `.gitignore` | 忽略 `node_modules`、`lib/`、凭据与日志 |

## 实现概览

- **连接内核**：`src/provider.ts` 以 `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 子类把纯文本/系统消息 POST 到 `<DUMATE_BASE_URL>/chat/completions` 并解析 SSE；`src/index.ts` 用 `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 注册 provider，所有 provider 请求合并 `attributionHeaders()`。早期 `createProvider(...) + openAICompletionsApi()` 方案已放弃。
- **模型管理卡片（数据基础已实测）**：上游一次返回 **28 个模型（其中 16 个 `cli` 模型）**，并带 **credits 倍率、reasoning 档位、多模态标记与上下文/输出上限**；参照实现除 `id/name/tokens` 外全部丢弃。`src/catalog.ts` 完整保留字段，但 `src/model-card.tsx` 只显示 4 列（启用 / 模型 / 最大上下文 / 本地 DSH 预算），行内合并名称、id、倍率与 CLI 标记，去掉 reasoning、多模态与输出上限三列；**刷新是草稿操作、需显式保存**；模型身份一律以 `provider + model id` 为连接键，显示名（含 ` · x<倍率>` 后缀）不参与映射。`src/context-budget.ts` 的规则是：最大上下文 ≤ 200K 时固定使用最大值；> 200K 时默认 200K、可切到模型最大值；上限未知则不显示预算控件且发现目录省略 `contextWindow`。预算按模型持久化并作用于 `registerModelDiscovery` 的 `contextWindow`，不新增 500K 档；radio 用 `fieldset` + `flex-wrap` 排列，窄屏可换行。
- **凭据与隐私**：不自建登录、不刷新凭据、不写回凭据文件、不打印 token 或请求头值；`uin` / 昵称统一占位为 `<uin>` / `<nickname>`。目录 GET 带只读路径闸门、归属头、超时、`redirect: "error"` 与 `cache: "no-store"`；失败只回类别化错误。
- **显式保存**：以插件自有的 `SAVE_ROUTE` 为权威写入（`~/.dsh/dsh-connect-dumate.settings.json`，临时文件 + rename 原子替换 + 读回确认），闭合 `enabledModelIds` 与 `contextBudgets` 两字段白名单，要求回环 Host/Origin 与 `x-dsh-dumate-write` 写专用头。不依赖未核实的 `settingsScope.set` 语义。宿主入口的 `settingsNs` 固定为独立的 `CORDIS_ROW_ID = dsh-connect-dumate`，不再派生自 Loader 条目 id。
- **溯源随包**：`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/DESIGN.md` 均在 `package.json` 的 `files` 白名单中；`npm pack --dry-run --json` 实测 11 个条目随包。

## 安装与构建

- 环境：Node `^22.19.0 || >=24.0.0`（本机实测 v26.13.0）；宿主侧由 DSH 提供 peer 依赖。
- 本地开发：`npm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`。仓库当前**不含 lockfile**，因此不要用 `--frozen-lockfile`。
- `npm run build` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`；`lib/` 被 `.gitignore` 忽略但被 `files` 收录。
- 在 DSH宿主中的安装位置、启用方式与客户端卡片冒烟：**未对真实宿主运行时验证，规划中／未实现**。请勿把本包当作已在宿主上验证可用的发行版。

## 配置

| 配置项 | 含义 | 状态 |
| --- | --- | --- |
| `DUMATE_BASE_URL` | 本机 DuMate 回环代理基址，如 `http://127.0.0.1:<port>/api/qianfanproxy/v1`；端口随实例变化，不硬编码 | 已实现（必填；未设时 `stream` 返回中文诊断，目录为空） |
| `DUMATE_INAPP_KEY` | 本机 `X-Dumate-Inapp-Key` 头值，仅从进程环境读取，不打印不落盘 | 已实现（* 见下） |
| `DUMATE_CONFIG_PATH` | 上游模型目录路径，默认 `/v3/config` | 已实现 |
| `DUMATE_CONFIG_TIMEOUT_MS` | 目录 GET 超时，默认 `8000` | 已实现 |
| `enabledModelIds` | 模型启用清单，由卡片显式保存到 `~/.dsh/dsh-connect-dumate.settings.json`；空/缺省表示提供全目录 | 已实现 |
| `contextBudgets` | 逐模型本地 DSH 上下文预算；只保存「模型最大值」档，缺省或 200K 档不存条目 | 已实现 |
| `DUMATE_PROBE_BASE_URL` | 4 个只读探针的基址；未设置则空跑退出 | 已实现（探针） |
| 自动发现端口 / 自动派生 Inapp Key | 由桌面端运行时状态推导 | 规划中／未实现 |

* `X-Dumate-Inapp-Key` 的形态来自本机取证；**凭据派生方式未核实**，故必须可配置，本项目不猜测也不刷新。

## 使用

启用插件并在进程环境提供 `DUMATE_BASE_URL` 与 `DUMATE_INAPP_KEY` → 在 DSH 模型选择器中看到 DuMate 模型（显示名带积分倍率）→ 在模型管理卡片刷新目录、勾选模型并按最大上下文选择 200K / 模型最大值 → 点击保存，按 `provider + model id` 路由。若启动时宿主路由尚未挂载（404/503），卡片会自动退避重试而不永久显示读取失败。
该流程的**宿主端集成未验证**；上述步骤只描述实现意图与本地可验证部分。

## 只读探针（已实现）

| 脚本 | 取证内容 |
| --- | --- |
| `scripts/probe-models.mjs` | 上游模型目录：28 个模型 / 16 个 `cli`、credits 倍率、reasoning 档位、多模态标记、上下文与输出上限 |
| `scripts/probe-credits.mjs` | 积分余额与倍率（脱敏输出，实测 7150） |
| `scripts/probe-account.mjs` | 本机凭据的可达性核对（`uin` / 昵称以 `<uin>` / `<nickname>` 占位，均可用） |
| `scripts/probe-local-endpoint.mjs` | 本机 DuMate 回环端点 / 版本形态的只读可达性核对（第 4 项实证尚待补充，见 `docs/DESIGN.md` §4） |

共同契约：**只发 GET**、**不打印 token 或凭据**、**不调用刷新凭据接口**、**不写任何文件**、**输出统一脱敏**。仅用 Node 内置 `fetch`；基址由环境变量给出，未设置则空跑退出。`tests/probes.test.ts` 静态复核这些契约。

## 实测数据（脱敏）

- 上游 `/v3/config` 形态返回 **200、28 个模型**，其中 **16 个 `cli` 模型**；字段含 credits 倍率、上下文/输出上限、reasoning 档位与多模态标记。参照实现仅保留 `id/name/tokens`，其余字段全部丢弃 —— 这是模型管理卡片必须重新取证的原因。
- 本机 DuMate 凭据**均可用**，积分为 **7150**；所有 `uin` 与昵称已替换为 `<uin>` / `<nickname>`，探针输出不含任何原始值。
- 本机回环代理形态：`http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`（端口随桌面端运行实例变化，不固化）。
- 说明：用户提供的实证说明在「并证实」处被截断，第 4 项结论标为**待补充实证**，不推断补齐；完整记录见 `docs/DESIGN.md` §4。本轮实现未新增本机实测。

## 工作原理

`src/index.ts`（宿主注册与三条回环路由，settingsNs 固定为独立行 id）→ `src/provider.ts`（`LlmAdapter` 子类与 SSE）→ `src/catalog.ts`（完整字段目录 + 本地预算换算）→ `src/context-budget.ts`（200K 规则）→ `src/settings-store.ts`（两字段原子写 + 回读）；浏览器侧 `src/client.ts`（locale / slots 装配与独立 keyed 插槽）→ `src/model-card.tsx`（4 列精简行、radio 预算、404/503 退避重试）→ `src/card-state.ts`（草稿/预算/显式保存状态机）。`src/credentials.ts` 与 `src/native-modality.ts` 分别负责脱敏与「待核实」口径。所有源文件按 `docs/DESIGN.md` §5.3 带三字段头。

## 目录结构

```text
.
├── LICENSE
├── README.md
├── README.en.md
├── THIRD_PARTY_NOTICES.md
├── RELEASING.md
├── docs/DESIGN.md
├── package.json
├── tsconfig.json
├── tsdown.config.ts
├── vitest.config.ts
├── cordis.patch.yml
├── src/
│   ├── index.ts            provider.ts        catalog.ts
│   ├── credentials.ts      native-modality.ts card-state.ts
│   ├── settings-store.ts   contract.ts        locale.ts
│   ├── context-budget.ts   client.ts          model-card.tsx
├── tests/                  8 个 *.test.ts
├── scripts/                probe-models.mjs / probe-credits.mjs
│                           probe-account.mjs / probe-local-endpoint.mjs
├── lib/                    构建产物（被 .gitignore 忽略）
└── .gitignore
```

## 致谢

本项目站在以下开源工作之上。按借鉴性质分为两类，并补列本轮实现参照；完整清单与许可证义务见 `THIRD_PARTY_NOTICES.md`，英文版同等完整。

### 连接内核的参照

- **`dsh-dumate-connect`**（MIT，Copyright (c) Corrine Hu）—— DuMate 桌面端接入 DSH 的连接内核、本机凭据与 provider 注册思路。该仓库未公开／链接未核实（实测 404），故不引用未核实 URL。
- **`dumate2api`**（MIT，Copyright (c) 2026 dumate2api contributors）—— https://github.com/wearetheone777/dumate2api ：DuMate 后端到 OpenAI / Anthropic / Google 三协议网关的端点形态、无 GUI 拉起后端。
- **`corrinehu/dsh-workbuddy-connect`**（MIT，Copyright (c) 2026 Corrine Hu）—— 用户指定的连接内核实现参照；仓库未公开／链接未核实（实测 404），不编造 URL。
- 三者共同决定了「连接内核」这一侧的取证范围：本地回环代理、上游模型目录、凭据只读。

### 插件外观与结构的基准

- **`dsh-connect-trae`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-trae ：插件目录骨架、宿主注册流程、模型管理卡片、双语 README 与发布文档的组织方式。
- **`dsh-subagent-default-model`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-subagent-default-model ：子代理默认模型设置与模型元数据呈现的参照。
- **`dingminhua/dsh-connect-workbuddy`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-workbuddy ：用户指定的插件外观基准；逐模型 `contextBudgets`、`effectiveContextBudget` 的 `Math.min` 夹取、404/503 退避重试与 `fieldset` radio 布局亦参照其已安装版本；其 `THIRD_PARTY_NOTICES.md` 把 `dsh-connect-trae` 列为外观基准，故「trae 表现形式」通过该链对齐。
- **`dsh-connect-doubao`**（MIT，Copyright (c) 2026 Wahwayhale）—— https://github.com/Wahwayhale/dsh-connect-doubao ：`src/index.ts` / `src/settings-store.ts` 引用的回环路由护栏与插件自有设置文件写法的旁证；因源文件头已引用，一并如实登记。
- 四者共同决定了插件「长什么样、怎么摆」：client 装配、卡片字段与本地预算控件、配置分层、文档骨架。

### 说明

- **`dsh-codex-connect`**（Apache License 2.0）—— https://github.com/franksong2702/dsh-codex-connect ：经 `dsh-dumate-connect` **间接转引**其 DSH 插件结构与 provider 注册思路，是唯一非 MIT 参考项。本项目未复制或修改其源码，仍按 Apache-2.0 第 4 条在 `THIRD_PARTY_NOTICES.md` 第三节单独履行：保留声明、NOTICE 说明、声明未修改、专利与商标不减损。
- 致谢是溯源事实，不是背书；本项目不打包以上任何项目的源码或二进制。

## 第三方开源依赖

- 运行时 peer：`@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery`（`src/index.ts` / `src/provider.ts` 实际 import）、`react`（`src/model-card.tsx`）；另声明 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-host-webserver`（optional）、`@deepseek-ai/dsh-llm-pi-ai`、`@earendil-works/pi-ai` 为宿主 peer。
- 开发/构建：`typescript` 5.9.3、`tsdown` 0.22.2、`vitest` 4.1.8、`@types/node` 22.20.0、`@types/react` 18.3.31，以及上述 peer 的精确本机版本用于 typecheck/test。
- 4 个探针只用 Node 内置模块，无第三方依赖。各依赖的许可证随其自身 npm 包携带；参考项目与许可证统一见 `THIRD_PARTY_NOTICES.md`。

## 许可证

本项目以 **MIT License** 发布，`Copyright (c) 2026 dannio`，全文见 `LICENSE`。
第三方参考项目的许可证与 Apache-2.0 第 4 条声明义务见 `THIRD_PARTY_NOTICES.md`；两者均随包分发。
