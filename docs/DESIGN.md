# 设计说明（DESIGN）

> 本文记录 「谁的工作被参考、各自的许可证义务、这些事实如何随包分发」 的设计依据，以及本机实测数据。
> **当前状态：插件实现已落地**（12 个 `src/` 源文件、8 个测试文件、构建产物 `lib/`、48 个单测通过）；模型卡片已改为 4 列精简行 + 本地 DSH 上下文预算，宿主入口固定独立 Cordis 行 id。
> **真实宿主 / SDK 运行时集成验证规划中／未实现**：本机没有 DSH 宿主 API 的运行时验证环境，宿主面按已安装声明建模；
> 自动发现回环端口、凭据自动派生、多模态能力核实、工具/图片支持等亦为规划中／未实现。
> 实测数据已就 `uin` 与昵称做脱敏处理（`<uin>` / `<nickname>`）；不含任何 token、凭据原文或 `X-Dumate-Inapp-Key` 值。

## 1. 目标与边界

- 目标：DSH 通过本机已登录的 DuMate（百度搭子）桌面端使用其模型；模型管理卡片以精简行呈现模型身份、倍率、最大上下文与按模型选择的本地 DSH 预算，上游完整字段仍由 `src/catalog.ts` 完整解析保留。
- 边界：不自建登录流程、不刷新凭据、不写回凭据文件、不把上游源码打进本包、不宣称未实现的能力已可用。
- 合规基线：MIT（`Copyright (c) 2026 dannio`）+ `THIRD_PARTY_NOTICES.md`（8 项：5 项概念溯源链 + 3 项实现参照，含唯一 Apache-2.0 项）+ 双语致谢 + 发布前强制核对。

## 2. 溯源链与两类参考

```text
dsh-codex-connect (Apache-2.0) ──► dsh-dumate-connect (MIT, Corrine Hu) ──┐
dumate2api (MIT)             ──► dsh-dumate-connect                     ├──► 本项目
dsh-subagent-default-model(MIT)──► dsh-connect-trae (MIT, LaoDing)      ──┘
```

| 类别 | 项目 | 借鉴范围 |
| --- | --- | --- |
| 连接内核的参照 | `dsh-dumate-connect`、`dumate2api`、`corrinehu/dsh-workbuddy-connect` | 本机回环代理、凭据只读取证、provider 注册、上游模型目录字段 |
| 插件外观与结构的基准 | `dsh-connect-trae`、`dsh-subagent-default-model`、`dingminhua/dsh-connect-workbuddy`、`dsh-connect-doubao` | 目录骨架、client 装配与独立 keyed 行插槽、模型管理卡片、逐模型 `contextBudgets` 夹取、404/503 退避重试、`fieldset` radio 布局、路由护栏、设置文件写法、双语文档、发布规程 |
| 上游转引（单独履行） | `dsh-codex-connect`（Apache-2.0） | 经 `dsh-dumate-connect` 转引的 DSH 插件结构 / provider 注册思路；声明未修改，见 `THIRD_PARTY_NOTICES.md` §3 |

实现阶段用户具名增补 `corrinehu/dsh-workbuddy-connect`（连接内核）与 `dingminhua/dsh-connect-workbuddy`（外观）；
后者自身把 `dsh-connect-trae` 列为外观基准，故「trae 表现形式」通过该链对齐。
`src/index.ts` 与 `src/settings-store.ts` 另引用 `dsh-connect-doubao` 作路由护栏／设置文件写法的旁证，因此一并登记。
仓库链接、版权与许可证逐项列于 `THIRD_PARTY_NOTICES.md` §2；`dsh-dumate-connect` 与
`corrinehu/dsh-workbuddy-connect` 的仓库未公开／链接未核实（实测 404），本文不给出未核实 URL。

## 3. 连接内核（已实现，宿主运行时验证规划中／未实现）

### 3.1 本地回环代理

- 桌面端在本机提供 OpenAI 兼容代理，形态为 `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`；端口随实例变化，**不硬编码**。
- 先前取证中观察到多个候选端口（49267 / 49268 / 39673 / 52371 / 52125 / 52666 / 19228）与 `X-Dumate-Inapp-Key` 头；这些是本机进程事实，不是可移植契约。
- **已实现**：`src/provider.ts` 用 `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 子类把纯文本/系统消息 POST 到 `<DUMATE_BASE_URL>/chat/completions` 并解析 SSE；`src/index.ts` 用 `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 装配，所有 provider 请求合并 `attributionHeaders()`。
- **凭据由运行环境提供**：`DUMATE_BASE_URL`、`DUMATE_INAPP_KEY`、可选的 `DUMATE_CONFIG_PATH` / `DUMATE_CONFIG_TIMEOUT_MS` 均为进程环境变量；不自动发现端口、不自动派生 Inapp Key（规划中／未实现）。未配置时 `stream` 返回可操作诊断文本而非抛错。
- 工具调用、图片输入、自动续跑、账号池、DSML、CLI 等能力**未实现**，不伪造支持。早期「`createProvider(...) + openAICompletionsApi()`」的方案已放弃，未进入源码。

### 3.2 上游模型目录（数据基础已实测；解析与卡片已实现）

- 上游配置接口（`/v3/config` 形态）返回 **200、28 个模型**，其中 **16 个 `cli` 模型**。
- 逐模型字段包含：**credits 倍率**、上下文/输出上限、**reasoning 档位**、**多模态标记**。
- 参照实现除 `id / name / tokens` 外**全部丢弃** —— 这是模型管理卡片必须重建字段映射的直接原因。
- **已实现**：`src/catalog.ts` 完整保留字段；卡片精简为 4 列（启用 / 模型 / 最大上下文 / 本地 DSH 预算），行内合并名称、id、倍率与 CLI 标记，去掉 reasoning、多模态、输出上限三列；**刷新是草稿操作，需显式保存**；模型身份一律以 `provider + model id` 为连接键，显示名（含 ` · x<倍率>` 后缀）不参与映射。`src/context-budget.ts` 规定：最大上下文 ≤ 200K 固定用最大值，> 200K 默认 200K 且只能切到模型最大值，上限未知不显示预算控件且发现目录省略 `contextWindow`；不引入 500K 档。预算按模型持久化并作用于 `registerModelDiscovery` 的 `contextWindow`；radio 以 `fieldset` + `flex-wrap` 排列。
- `src/index.ts` 的目录读取只发 GET，带只读路径闸门、归属头、超时、`redirect: "error"` 与 `cache: "no-store"`；失败只回类别化错误，不带 URL / 头 / 响应体。
- 保存以插件自有 `SAVE_ROUTE` 为权威写入（`~/.dsh/dsh-connect-dumate.settings.json`，临时文件 + rename 原子替换 + 读回确认），闭合 `enabledModelIds` 与 `contextBudgets` 两字段白名单，并要求回环 Host/Origin 与 `x-dsh-dumate-write` 写专用头。宿主入口 `settingsNs` 固定为独立的 `CORDIS_ROW_ID = dsh-connect-dumate`，不再派生自 Loader 条目 id。不依赖未核实的 `settingsScope.set` 语义；**未对真实宿主运行时验证**。
- **启动时序**：Desktop 上 `webServer` 可能晚于客户端挂载，卡片把目录/状态路由的 404/503 解释为「宿主路由尚未就绪」并以 3s 起、30s 封顶的指数退避自动重试，而非永久显示「读取失败」；该分类与退避节奏有单测覆盖，真实宿主时序**未验证**。

### 3.3 凭据与隐私

- 凭据只做只读可达性核对；探针/实现均不打印 token、不调用刷新凭据接口、不写凭据文件。
- `uin`、昵称、账号标识在日志、文档、探针输出中统一替换为 `<uin>` / `<nickname>`。
- `.gitignore` 忽略 `node_modules`、`lib/`、`.env*`、`*.key`、`credentials*.json`、日志与 `probe-output/`。

## 4. 本机实测记录（脱敏）

| # | 项目 | 结果 | 取证方式 |
| --- | --- | --- | --- |
| 1 | 上游模型目录 | 28 个模型（16 个 `cli`），带 credits 倍率、reasoning 档位、多模态标记、上下文/输出上限；参照实现仅保留 `id/name/tokens` | 只读 GET 探针 `scripts/probe-models.mjs` |
| 2 | 积分 | 本机 DuMate 凭据**均可用**，积分 **7150**；倍率随模型不同 | 只读 GET 探针 `scripts/probe-credits.mjs` |
| 3 | 凭据可达性 | 本机凭据状态均可用；`uin=<uin>`、昵称=`<nickname>`（已脱敏） | 只读 GET 探针 `scripts/probe-account.mjs` |
| 4 | 本机回环端点 | **待补充实证** —— 用户说明在「并证实」处被截断，未给出第 4 项结论；本文不推断补齐 | 只读 GET 探针 `scripts/probe-local-endpoint.mjs` 预留 |

> 脱敏口径：只保留可复核的聚合数字与字段形态；不记录原始 `uin`、昵称、token、请求头值、凭据文件路径内容或完整响应体。
> 数字口径：28 / 16 / 7150 均按用户提供的实测值原样记录，未做换算，也未把 7150 误写成可用额度上限。
> 说明：以上记录来自用户提供的实证与只读探针设计；本轮实现未新增本机实测，探针复跑结果以本机当前状态为准。

## 5. 源文件头标注规范

### 5.1 为什么

「参考了谁／参考了什么／改动了什么」必须在代码里就地可查，而不是只写在 README 里：溯源链有一处 Apache-2.0 的间接转引，任何文件级借鉴都要能落到具体改动，才能履行 `THIRD_PARTY_NOTICES.md` §3 的「声明未修改 / 标注改动」义务。

### 5.2 三字段格式

每个借鉴自参考项目的源文件，文件头紧随 shebang / import 之前写一段块注释，三个字段**缺一不可**：

```ts
/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；dumate2api（MIT）
 * 参考了什么：本机回环代理的端点形态与上游模型目录字段
 * 改动了什么：改为只读发现端口、不刷新凭据，并把 credits / reasoning / 多模态字段完整保留
 */
```

规则：

- 「参考了谁」写项目名 + 许可证 + 版权人；多个来源逐项列出；间接转引写清链路（如 `dsh-codex-connect → dsh-dumate-connect`）。
- 「参考了什么」写具体机制/接口/字段名，不写「借鉴了设计思路」这类空话。
- 「改动了什么」写本文件相对参考点的实质差异；没有差异就写「未改动」，并说明为何可以原样保留。
- 原创文件也要写三字段，前两项写「无第三方参考实现」，第三项写本文件职责。
- 新增/修改源文件必须同步更新 §5.3 归属表；`RELEASING.md` §1 会在每次发版复核这一点。
- 适用范围：`src/`、`tests/`、`scripts/`、`tsdown.config.ts`、`vitest.config.ts`、`cordis.patch.yml` 均带三字段头；YAML 用 `#` 注释书写。`package.json` / `tsconfig.json` 因格式不允许注释，不属此口径，由本表统一登记。

### 5.3 逐文件归属表

> 下表所有「已落地」的行对应本仓库实际存在的文件；「规划中／未实现」只用于尚未具备的能力，不用于指代文件。

| 文件 | 参考了谁 | 参考了什么 | 改动了什么 | 状态 |
| --- | --- | --- | --- | --- |
| `src/index.ts` | `corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu）；`dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）；`dsh-connect-doubao`（MIT, Wahwayhale）旁证 | 宿主入口的注册/释放链与 `ctx.inject(["webServer"])` 三条路由装配；回环护栏；逐模型 `contextBudgets` 字典 | 上游只发 GET 且合并 `attributionHeaders()`；`settingsNs` 固定独立 `CORDIS_ROW_ID`；Config / status / save 同时承载两字段并把预算传给发现目录；自有设置文件为权威写入并读回；响应不含凭据；未验证真实宿主运行时 | 已落地 |
| `src/provider.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | 本机回环 `chat/completions` 流式调用；`LlmAdapter` / `StreamChunk` / `FinishReason` 协议 | 改为 `LlmAdapter` 子类、POST 纯文本 + SSE 解析、归属头、缺配置中文诊断；`listModels` 只回 SDK 允许字段 | 已落地 |
| `src/catalog.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | `/v3/config` 模型目录字段及「丢弃除 id/name/tokens 外字段」的行为 | 完整保留 credits / reasoning / 多模态 / 上限；`toDiscoveredModels(models, enabledIds?, contextBudgets?)` 按本地预算换算 `contextWindow`；`provider + model id` 唯一连接键；缺上限不猜 | 已落地 |
| `src/credentials.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | 本机已登录会话的只读取证与诊断脱敏 | 收紧为 GET-only 路径闸门、不刷新/不写盘/不打印值；`uin` / 昵称占位 | 已落地 |
| `src/settings-store.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）；`dsh-connect-doubao`（MIT, Wahwayhale）旁证 | 插件自有设置文件的原子写与读回；逐模型预算字典 | 只持久化 `enabledModelIds` 与 `contextBudgets` 两个闭合字段；新增 `writeStoredSettings` 一次写两字段；路径可注入以便测试；坏文件容错；绝不写凭据 | 已落地 |
| `src/client.ts` | `dingminhua/dsh-connect-workbuddy`、`dingminhua/dsh-connect-trae`（MIT, LaoDing） | client 的 `locale.register/bind`、`slots.inject`、`settings.section` 四段装配与 `configForms`；keyed 插槽行键约定 | 只保留最小装配；name / bundle / row / section 全部使用独立 `CORDIS_ROW_ID`，行键为 `id#id`；卡片失败局部捕获；未声明服务用 `ctx.get`；未验证真实宿主运行时 | 已落地 |
| `src/model-card.tsx` | `dingminhua/dsh-connect-workbuddy`、`dingminhua/dsh-connect-trae`（MIT, LaoDing） | 模型卡片的刷新 / 勾选 / 显式保存与表格布局；`fieldset` radio 与 `flex-wrap`；404/503 退避重试 | 精简为 4 列（启用 / 模型 / 最大上下文 / 预算），行内合并名称、id、倍率与 CLI；> 200K 才显示 200K 与模型最大值两档 radio，≤ 200K 显示固定值、未知上限不显示控件；404/503 自动退避重试；刷新只改草稿；自有 `SAVE_ROUTE` 权威写入 + 两字段回读 | 已落地 |
| `src/context-budget.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, Copyright (c) 2026 LaoDing） | `effectiveContextBudget(native, saved)` 的 `Math.min` 夹取与逐模型预算字典 | 档位收敛为「≤200K 固定最大值 / >200K 默认 200K 且只能切到模型最大值」两档，不引入 500K；未知/无效上限返回 null；宽松与严格两档校验 | 已落地 |
| `src/native-modality.ts` | 无第三方参考实现 | 无 | 精确 id 核验表取代前缀/族匹配；默认表为空，未登记一律「待核实」；卡片不再展示该列，但口径仍保留 | 已落地 |
| `src/card-state.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, Copyright (c) 2026 LaoDing） | 把 404/503 解释为「宿主尚无此路由」并以指数退避重试的节奏 | 「刷新只重建草稿、saved 永不被刷新改写」的纯状态机；同时承载逐模型预算草稿（默认档不存条目）与 `classifyRouteReadiness` / `nextRetryDelay` | 已落地 |
| `src/contract.ts` | 无第三方参考实现 | 无 | 宿主路由与浏览器卡片共享契约（provider id、独立 `CORDIS_ROW_ID`、`CONTEXT_BUDGETS_FIELD`、路由、字段、19 个文案键） | 已落地 |
| `src/locale.ts` | 无第三方参考实现 | 无 | 19 个中英文案键，覆盖精简行、预算单选、固定值与重试提示，与 `CardCopy` 一一对应 | 已落地 |
| `tests/*.test.ts`（8 个） | 无第三方参考实现 | 无 | 48 个用例：目录解析与预算换算、上下文预算规则、状态机与 404/503 退避、凭据只读、provider 协议、宿主路由护栏、独立行 id 与预算持久化、客户端独立行 id、四探针静态契约 | 已落地 |
| `scripts/probe-models.mjs` | `dumate2api`（MIT）间接地证；`dsh-dumate-connect`（MIT, Corrine Hu） | 上游模型目录接口形态（字段名） | 只发 GET、不打印凭据、不写盘、输出聚合且脱敏 | 已落地 |
| `scripts/probe-credits.mjs` | 无第三方参考实现 | 无 | 只读积分 GET、脱敏聚合输出 | 已落地 |
| `scripts/probe-account.mjs` | `dsh-dumate-connect`（MIT, Corrine Hu） | 本机凭据可达性核对思路 | 不打印任何值、不刷新、`uin` / 昵称占位脱敏 | 已落地 |
| `scripts/probe-local-endpoint.mjs` | `dumate2api`（MIT） | 回环代理端点形态 | 只做 GET 可达性/版本形态核对，不写状态、不固化端口 | 已落地 |
| `tsdown.config.ts` / `vitest.config.ts` | 无第三方参考实现 | 无 | node 入口产出 `lib/index.js` + 类型、client 入口 CJS 包装；测试仅收集 `tests/**/*.test.ts` | 已落地 |
| `cordis.patch.yml` | `dsh-connect-trae`、`dsh-connect-workbuddy`（MIT, LaoDing） | 最小 `insert` 装配形态 | 只声明本项目独立的 id / name（`CORDIS_ROW_ID`），不注入第三方条目、不派生自 Loader 条目 id | 已落地 |
| `package.json` / `tsconfig.json` | `dsh-connect-workbuddy`、`dsh-connect-doubao`（均为 MIT） | peer 范围、`files` 白名单与 `dsh.bundle.patch` / `dsh.client.inject` 字段形态 | 改为本项目 deps 与路径；JSON 不支持注释，三字段由本表登记 | 已落地 |
| `LICENSE` / `THIRD_PARTY_NOTICES.md` / `README.md` / `README.en.md` / `RELEASING.md` / `docs/DESIGN.md` | 版式参照 `dsh-connect-workbuddy`（MIT, LaoDing）；概念链 5 项 | 五节式声明、两类致谢、Apache-2.0 §4 四项、发布核对条目、§5.3 三字段 | 内容全部按本项目 8 项参考与脱敏实测重写；版权 `Copyright (c) 2026 dannio`；`dsh-connect-workbuddy` 同时是已登记的实现参照 | 已落地 |

> 归属口径：原 5 项概念溯源链保持不变；`dsh-connect-workbuddy`、`corrinehu/dsh-workbuddy-connect`、
> `dsh-connect-doubao` 是本轮「实现参照」增补，均登记于 `THIRD_PARTY_NOTICES.md` §2，不是替换。

## 6. 风险与边界

1. **未核实链接**：`dsh-dumate-connect` 与 `corrinehu/dsh-workbuddy-connect` 仓库实测 404，任何文档不得给出猜测 URL；如日后公开，先在 `THIRD_PARTY_NOTICES.md` 补链接。
2. **截断的实证**：第 4 项结论缺失，标「待补充实证」，不靠推断补齐。
3. **字段不等于能力**：上游多模态标记只是上游字段；核验表默认为空，卡片精简后不再展示该列，也不宣称多模态能力可用。
4. **端口是本机事实**：候选端口不可移植；当前由 `DUMATE_BASE_URL` 环境变量给出，自动发现规划中／未实现。
5. **隐私**：任何日志/文档/探针输出都不得出现原始 `uin`、昵称、token 或请求头值。
6. **宿主集成未验证**：typecheck / 48 个单测 / 构建 / `npm pack --dry-run` 均已通过；隔离渲染的 Before/After 同场景截图只证明卡片精简行与预算 radio 布局，不代表真实宿主装配生效。404/503 退避只在单测与隔离渲染中验证，真实 Desktop 启动时序未验证。本机无真实 DSH 宿主运行时验证环境；`settingsScope`、事件名、路由注册与客户端装配按已安装声明建模，装机冒烟规划中／未实现。
7. **未实现不写成现状**：自动凭据派生、工具/图片、自动续跑、账号池、DSML、CLI 与多模态能力核实一律标「规划中／未实现」。
8. **Apache-2.0 边界**：本项目不复制、不修改 `dsh-codex-connect` 源码；若将来引入，先更新 `THIRD_PARTY_NOTICES.md` §3 的 NOTICE 与改动声明。
