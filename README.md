# dsh-connect-dumate

> 让 DeepSeek Harness（DSH）通过本机安装的 **DuMate（百度搭子）** 桌面端使用其模型。

## 项目定位与现状

本项目是一个 DSH 连接插件：复用本机 DuMate 桌面端已经登录的凭据与本地回环代理，把 DuMate 的模型按本地 DSH 上下文预算接入 DSH 的模型选择器；模型管理卡片精简展示模型名称 / id、积分倍率、最大上下文与按模型选择的本地预算。

- **已实现**：`src/` 下 14 个源文件、13 个测试文件（89 个用例）、`tsdown` 构建产出 `lib/`、`npm pack --dry-run` 随包清单、4 个只读探针。
- **真实宿主验证与边界**：`0.1.0` 已在本机 DSH Desktop 宿主装机、HMR 激活，`/api/dsh-connect-dumate/status` 返回 200；但实测发现 client 模块的 `inject` 写成四个 npm 包名（宿主门检的是运行时服务名 `slots` / `locale`），模块永久 pending 导致设置页不出现；同时没有 GUI 连接入口，空目录被宿主 `buildModelCatalog` 丢弃，模型切换列表无 DuMate 分组。`0.1.1` 修复这两处（运行时服务名 + 连接表单 + 公开目录缓存 + `llm/adapters-updated` 发布）；`0.2.0` 进一步启动即自动取证本机已登录 DuMate 的账号状态、实时积分、当前 Inapp Key 与运行时模型目录，无需手填。按用户要求**各修复版只打包在工程目录，由用户自行安装；0.1.1 / 0.2.0 / 0.2.1 / 0.2.2 / 0.2.3 均尚未在真实宿主复测**，自动同步链路目前由离线单测、本机只读取证与同场景隔离渲染验证。
- **已实现（0.2.1 协议补全）**：`src/provider.ts` 把 `reasoning_content` / `reasoning` / `reasoning_text` 映射为独立 `reasoning` 块、把 `content` 映射为 `text` 块，转发 `tools`、`assistant.tool_calls` 与 `tool.tool_call_id`，并把 `delta.tool_calls` 分片合并为 SDK `tool-call` 块；`finish_reason` 分别映射 `stop` / `tool-calls` / `max-tokens` / `aborted` / `error`，usage 在终止 finish 之前派发；缺配置 / 传输失败 / 上游 HTTP 错误（如 429）以标准 `finish {kind:"error"|"aborted", failure}` 上报，不再伪装成助手正文。
- **规划中／未实现**：多模态能力核实、图片输入、自动续跑、账号池、DSML、CLI。这些能力不宣称可用；本机自动发现只在 macOS + 已登录桌面端生效，其它平台或桌面端未运行时保留手填回退。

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
| `tests/` | 89 个用例：目录字段、上下文预算规则、404/503 退避状态机、凭据只读、provider 协议（含 SDK `BlockAssembler` 组装的思考/输出分离、tools 往返、分片 tool_calls、usage/finish/abort）、四条宿主路由与护栏、连接表单凭据隔离、缓存目录首刻可见与 last-good、独立行 id 与预算持久化、客户端运行时 inject、探针静态契约、真实 `LlmRuntime` 接缝（tools 到达 adapter / SDK 消息构造器 / `BlockAssembler` 组装），以及本机自动发现（轮转日志全文扫描、Key 逐个回环验活、账号公开投影、实时积分、目录过滤与 `/provider` 回退） |
| `scripts/probe-*.mjs` | 4 个只读探针（不打印 token、不刷新凭据、不写入） |
| `.gitignore` | 忽略 `node_modules`、`lib/`、凭据与日志 |

## 实现概览

- **连接内核**：`src/provider.ts` 以 `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 子类把系统/用户/助手/工具结果消息与 `tools` 声明 POST 到 `<DUMATE_BASE_URL>/chat/completions` 并解析 SSE；响应侧把 `reasoning_content` 与 `content` 拆成 `reasoning` / `text` 块、把分片 `delta.tool_calls` 组装成 `tool-call` 块，按 `finish_reason` 派发终止原因与 usage；`src/index.ts` 用 `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 注册 provider，启动与每次目录/发现请求串行同步本机状态，所有 provider 请求合并 `attributionHeaders()`。早期 `createProvider(...) + openAICompletionsApi()` 方案已放弃。
- **模型管理卡片（字段口径来自本机历史取证）**：历史上游一次返回 **28 个模型（其中 16 个 `cli` 模型）**，并带 **credits 倍率、reasoning 档位、多模态标记与上下文/输出上限**；参照实现除 `id/name/tokens` 外全部丢弃。`src/catalog.ts` 完整保留字段，但 `src/model-card.tsx` 只显示 4 列（启用 / 模型 / 最大上下文 / 本地 DSH 预算），行内合并名称、id、倍率与 CLI 标记，去掉 reasoning、多模态与输出上限三列；**刷新是草稿操作、需显式保存**；模型身份一律以 `provider + model id` 为连接键，显示名（含 ` · x<倍率>` 后缀）不参与映射。`src/context-budget.ts` 的规则是：最大上下文 ≤ 200K 时固定使用最大值；> 200K 时默认 200K、可切到模型最大值；上限未知则不显示预算控件且发现目录省略 `contextWindow`。预算按模型持久化并作用于 `registerModelDiscovery` 的 `contextWindow`，不新增 500K 档；radio 用 `fieldset` + `flex-wrap` 排列，窄屏可换行。0.2.0 自动模式的目录来自本机运行时 `opencode.json`（43 项过滤去重为 16 个唯一聊天模型 id），缺失字段一律不猜测。
- **凭据与隐私**：不自建登录、不刷新凭据、不写回凭据文件、不打印 token 或请求头值；`uin` / 昵称统一占位为 `<uin>` / `<nickname>`。目录 GET 带只读路径闸门、归属头、超时、`redirect: "error"` 与 `cache: "no-store"`；失败只回类别化错误。自动发现只读 `electron.log` 的 env dump、`auth.json` 的公开登录状态与运行时配置，不读 cookie / `.cookie-key` / 数据库。
- **保存与连接**：设置文件采用五字段闭合白名单（`enabledModelIds` / `contextBudgets` / `baseUrl` / `cachedModels` / `cachedAt`），`SAVE_ROUTE` 与 `CONNECT_ROUTE` 均用局部合并写入，保存启用清单不会擦掉连接配置与目录缓存；写操作要求回环 Host/Origin 与 `x-dsh-dumate-write` 专用头。不依赖未核实的 `settingsScope.set` 语义。宿主入口 `settingsNs` 固定为独立的 `CORDIS_ROW_ID = dsh-connect-dumate`，不再派生自 Loader 条目 id。
- **连接表单与目录缓存**（0.1.1 新增）：设置页填写本机回环基址与 Inapp Key → `CONNECT_ROUTE` 把两者写入当前进程的 `process.env`（Key **仅内存**，绝不落盘、打印或回显；宿主重启后需重新填写），再 GET 上游 `/v3/config`；成功后把**公开**的基址与模型元数据缓存到设置文件，boot 时在 `registerAdapter` 之前 `adapter.setCatalog(cachedModels)`，让宿主首刻 `listModels` 就非空。目录变化时用 adapter handle 的 `replace` 发布 `llm/adapters-updated`，GUI 模型选择器才会丢弃旧缓存；上游读取失败或缺配置时保留 last-good 缓存并只回类别化错误。本机运行时配置现可作为权威目录源；手填模式仍是自动发现不可用时的回退，不写死任何静态兜底目录。
- **本机自动同步**（0.2.0 新增）：macOS 上启动即由 `src/local-discovery.ts` 按 mtime 从新到旧扫描最多 3 个轮转 `electron.log`（每个 ≤8 MiB 全文），取出 Inapp Key 候选与 52000..52999 回环端口，逐个 GET `/health` 验活（要求 200 + JSON + `controlPlane` / `opencode`）；随后只读运行时 XDG `opencode.json` 得模型目录、`auth.json` 得公开登录状态、`/api/dumate/points/quota_overview` 与 `/remaining` 得实时积分。Key **仅写进程内存**，绝不落盘、打印或回显；账号身份恒为 `<uin>` / `<nickname>` 占位；积分与账号只存内存、不进设置文件。`STATUS` / `CATALOG` 追加 `account` / `credits` / `connection` / `source` 公开快照；卡片显示登录状态、可用积分与「自动同步本机 DuMate」按钮（`{auto:true}` 可从手填恢复自动）。并发同步串行、失败保留 last-good 缓存与类别化错误，DuMate 重启导致 Key 轮换后下次同步自动恢复。
- **溯源随包**：`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/DESIGN.md` 均在 `package.json` 的 `files` 白名单中；`npm pack --dry-run --json` 实测 11 个条目随包。

## 安装与构建

- 环境：Node `^22.19.0 || >=24.0.0`（本机实测 v26.13.0）；宿主侧由 DSH 提供 peer 依赖。
- 本地开发：`npm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`。仓库当前**不含 lockfile**，因此不要用 `--frozen-lockfile`。
- `npm run build` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`；`lib/` 被 `.gitignore` 忽略但被 `files` 收录。
- `0.1.0` 已在本机 DSH Desktop profile 用 `plugin_manager install_bundle` 装入并 HMR 激活，`list_plugins` 显示 `enabled: true / fiberPhase: active`，宿主 `/api/dsh-connect-dumate/status` 返回 200；该版本暴露配置页缺失与模型列表为空两症状，故 `0.1.1` 修复、`0.2.0` 去掉手填改为默认自动同步。按用户要求本轮**只打包到工程目录**（`dsh-connect-dumate-0.2.3.tgz`），不写宿主 / profile 目录，由用户自行安装；`0.1.1` / `0.2.0` / `0.2.1` / `0.2.2` / `0.2.3` 真实宿主复测均尚未完成，安装后按「使用」一节复核。

## 配置

| 配置项 | 含义 | 状态 |
| --- | --- | --- |
| `DUMATE_BASE_URL` | 本机 DuMate 回环代理基址，如 `http://127.0.0.1:<port>/api/qianfanproxy/v1`；端口随实例变化，不硬编码 | 已实现（自动模式由本机运行时配置给出，手填模式可覆盖；未设时 `stream` 返回中文诊断，目录用缓存） |
| `DUMATE_INAPP_KEY` | 本机 `X-Dumate-Inapp-Key` 头值；自动模式从 `electron.log` 当前 env dump 取值并回环验活后写入进程环境，仅内存、不打印、不落盘、不回显 | 已实现（* 见下） |
| `DUMATE_CONFIG_PATH` | 上游模型目录路径，默认 `/v3/config` | 已实现 |
| `DUMATE_CONFIG_TIMEOUT_MS` | 目录 GET 超时，默认 `8000`；0.2.3 起不再作用于聊天流式请求 | 已实现 |
| `enabledModelIds` | 模型启用清单，由卡片显式保存到 `~/.dsh/dsh-connect-dumate.settings.json`；空/缺省表示提供全目录 | 已实现 |
| `contextBudgets` | 逐模型本地 DSH 上下文预算；只保存「模型最大值」档，缺省或 200K 档不存条目 | 已实现 |
| `DUMATE_PROBE_BASE_URL` | 4 个只读探针的基址；未设置则空跑退出 | 已实现（探针） |
| 设置页「连接本机 DuMate」 | 自动模式下无需填写；手填回退仅接受回环 http(s) 基址与 Key，持久化公开基址与缓存目录 | 已实现（0.1.1 引入，0.2.0 改为回退） |
| `cachedModels` / `cachedAt` | 上次成功同步的公开模型元数据；boot 首刻可见，逐项校验且上限 200 条 | 已实现（0.1.1 新增，0.2.0 自动同步复用） |
| 自动发现端口 / Inapp Key 验活 / 本机账号与积分同步 | 由桌面端运行时状态只读推导；非 macOS 或桌面端未运行时停用 | 已实现（0.2.0，未真实宿主复测） |
| `account` / `credits` / `connection` / `source` | `STATUS` / `CATALOG` 的公开快照字段；账号只含登录状态与占位身份，积分为实时数值，均只存内存 | 已实现（0.2.0） |
| 思考 / 输出分离与工具调用 | `reasoning_content` → `reasoning`、`content` → `text`，转发 `tools` 与 `tool_calls` 往返，分片合并为 SDK `tool-call`，按 `finish_reason` 映射终止原因 | 已实现（0.2.1，未真实宿主复测） |
| 错误不以对话呈现（0.2.2 新增） | 缺配置 / 传输失败 / 上游 HTTP 错误（含 429 的 message/code/Retry-After）以标准 `finish error` / `aborted` 上报，不生成助手正文块 | 已实现（0.2.2，未真实宿主复测） |
| 长思考不被 8 秒超时中断（0.2.3 新增） | 聊天流式请求取消只由调用方 `signal` 决定，移除插件自身的整体超时定时器；`DUMATE_CONFIG_TIMEOUT_MS` 仍只用于目录发现 GET | 已实现（0.2.3，未真实宿主复测） |

* `X-Dumate-Inapp-Key` 来自桌面端每次启动注入子进程的 env dump（每次重启轮换）；本项目只读日志中的当前值并回环验活，不解密 Cookie、不读 `.cookie-key`、不刷新凭据。自动发现不可用时仍可手填。

## 使用

装入插件 → 打开设置页「DuMate」→ 默认启动即自动同步本机已登录 DuMate：卡片显示登录状态与实时可用积分，DSH 模型选择器出现 DuMate 分组 → 在卡片刷新目录、勾选模型并按最大上下文选择 200K / 模型最大值 → 点击保存，按 `provider + model id` 路由。若自动发现不可用（非 macOS / 桌面端未运行 / Key 不可得），在「连接本机 DuMate」手填回环基址与 Inapp Key，或点「自动同步本机 DuMate」重试；也可以直接在进程环境提供 `DUMATE_BASE_URL` 与 `DUMATE_INAPP_KEY`。
首次同步后公开目录会缓存到本机设置文件：宿主重启时模型切换列表仍首刻可见；实际会话由下次自动同步重新取证 Key，无需重填。启动时宿主路由尚未挂载（404/503）时卡片自动退避重试。**`0.2.1` / `0.2.2` / `0.2.3` 尚未在真实宿主复测**：本机取证、轮转日志扫描与 Key 验活由离线单测覆盖，账号/积分/目录区块由同场景隔离渲染验证；不写宿主目录，也不发起真实 chat completion。

## 只读探针（已实现）

| 脚本 | 取证内容 |
| --- | --- |
| `scripts/probe-models.mjs` | 历史上游目录形态：28 个模型 / 16 个 `cli`、credits 倍率、reasoning 档位、多模态标记、上下文与输出上限（0.2.0 本机活体 `/v3/config` 实测 404） |
| `scripts/probe-credits.mjs` | 积分余额与倍率的脱敏聚合形态；不固化历史数值，实时积分由 `src/local-discovery.ts` 读取 |
| `scripts/probe-account.mjs` | 本机凭据的可达性核对（`uin` / 昵称以 `<uin>` / `<nickname>` 占位）；不记录点数 |
| `scripts/probe-local-endpoint.mjs` | 本机 DuMate 回环端点 / 版本形态的只读可达性核对（第 4 项用户实证结论仍待补充，见 `docs/DESIGN.md` §4） |

共同契约：**只发 GET**、**不打印 token 或凭据**、**不调用刷新凭据接口**、**不写任何文件**、**输出统一脱敏**。仅用 Node 内置 `fetch`；基址由环境变量给出，未设置则空跑退出。`tests/probes.test.ts` 静态复核这些契约。

## 实测数据（脱敏）

- 用户早先提供的上游 `/v3/config` 形态返回 **200、28 个模型**，其中 **16 个 `cli` 模型**；字段含 credits 倍率、上下文/输出上限、reasoning 档位与多模态标记。参照实现仅保留 `id/name/tokens`，其余字段全部丢弃。**该数值属历史取证**：0.2.0 本机活体 `/v3/config` 与 `/v1/models` 均返回 404，目录改由运行时配置读取。
- 本机 DuMate 已登录：`auth.json` 的公开投影只保留 `loginType` / `lastLogin` / `lastSuccessfulLoginAt` / `isActive`，身份恒为 `<uin>` / `<nickname>`；历史记录的 **7150** 积分已过期，0.2.0 活体 `quota_overview` 单次快照 `totalPoints=10150`、`usedPoints=0`、可用 **10150**（运行时重新读取，不写死）。
- 本机回环代理形态：`http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`（端口随实例变化，不固化）；本机只读取证见 52188 / 52493 / 52894 三个回环端口，Key 经 `/health` 验活；运行时 XDG `opencode.json` 有 43 个 model key，过滤非聊天用途并按 id 去重后 **16 个唯一聊天模型 id**。
- 说明：用户提供的实证说明在「并证实」处被截断，第 4 项结论仍标为**待补充实证**，不推断补齐；0.2.0 的本机只读取证不改变该历史缺口。完整记录见 `docs/DESIGN.md` §4。

## 工作原理

`src/index.ts`（宿主注册、四条回环路由、串行自动同步与目录缓存，settingsNs 固定为独立行 id）→ `src/provider.ts`（`LlmAdapter` 子类、思考/输出分离、工具调用与 SSE）→ `src/local-discovery.ts`（本机账号/积分/Key/端口只读发现）→ `src/catalog.ts`（上游字段目录 + 运行时本地配置解析 + 预算换算）→ `src/context-budget.ts`（200K 规则）→ `src/settings-store.ts`（五字段闭合白名单 + 原子写 + 局部合并）→ `src/connection.ts`（回环基址归一化）；浏览器侧 `src/client.ts`（`inject = ["slots", "locale"]`，locale / keyed 插槽 / settings.section 装配）→ `src/model-card.tsx`（账号/积分区块、自动同步按钮、连接表单回退、4 列精简行、radio 预算、404/503 退避重试）→ `src/card-state.ts`（草稿/预算/显式保存状态机）。`src/credentials.ts` 与 `src/native-modality.ts` 分别负责脱敏与「待核实」口径。所有源文件按 `docs/DESIGN.md` §5.3 带三字段头。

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
│   ├── local-discovery.ts  credentials.ts    native-modality.ts
│   ├── card-state.ts       settings-store.ts contract.ts
│   ├── locale.ts           context-budget.ts client.ts
│   ├── model-card.tsx      connection.ts     （回环基址归一化）
├── tests/                  13 个 *.test.ts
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
