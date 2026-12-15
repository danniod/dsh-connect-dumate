# 版本与实现说明（VERSION & IMPLEMENTATION）

> 本文件承接从根 [`README.md`](../README.md) 移出的两部分内容：**版本相关**（兼容性、版本沿革、验证覆盖与边界）与**设计说明**（实现概览、工作原理、只读探针、脱敏实测、目录结构）。
> 内部设计事实、源文件三字段归属表与风险边界以 [`DESIGN.md`](./DESIGN.md) 为准，本文不复制其归属表。

## 1. 兼容性

当前版本 `1.0.0`。

| 项目 | 取值 |
| --- | --- |
| Node | `^22.19.0 \|\| >=24.0.0`（本机实测 v26.13.0） |
| DSH | `engines.dsh` = `^0.3.0-rc.1`；`@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-llm-pi-ai` / `@deepseek-ai/dsh-host-webserver` 的 peer = `>=0.3.0-rc.1 <0.4.0-0`（本机实测 0.3.0-rc.1） |
| React | peer `^19.0.0`（dev 19.3.1） |
| Cordis | peer `>=4.0.1-rc.1 <5.0.0 \|\| >=4.0.2 <5.0.0`（dev 4.2.0） |
| Schemastery | peer `>=3.18.1-rc.1 <4.0.0 \|\| >=3.18.2 <4.0.0`（dev 3.20.0） |
| 客户端注入 | `dsh.client.inject` = `@deepseek-ai/dsh-client-ui-settings` / `@deepseek-ai/dsh-client-ui-slots` / `@deepseek-ai/dsh-client-locale`，`platform: web` |

宿主侧 peer 由 DSH 提供；`@deepseek-ai/dsh-host-webserver` 为 optional peer。

## 2. 版本沿革

| 版本 | 变更要点 | 真实宿主复测 |
| --- | --- | --- |
| `0.1.0` | 本机 DSH Desktop 宿主装机、HMR 激活 | 已复测（唯一一次） |
| `0.1.1`–`0.2.5` | 本机桌面端自动同步 / Web 直连 / 独立网关时代；`0.3.0` 转云端单模式后全部删除 | 未复测 |
| `0.3.0` | 云端账号池单模式：浏览器登录抓 Cookie、Cookie 明文落盘 0600、按账号换票、手动/自动调度；模型目录改从云端网关拉取，删除桌面端 / 网关 / Web token 分支 | 未复测 |
| `0.3.1` | 按账号积分余额与近 30 日流水查询、逐账号 opt-in 自动签到、免费抽奖防重复 | 未复测 |
| `0.3.2` | 仅补 `package.json` 的 `repository` 字段（供市场 probe-npm 校验仓库归属），无功能变更 | 无功能可测 |
| `0.3.3` | 积分余额与即将过期积分落盘缓存（`src/points-cache.ts`）、流水分「积分账单／消耗」tab 与检索分页、签到改用 console 域并携带 CSRF token | 未复测 |
| `0.3.4` | 云端目录剔除非对话条目并对 `dm-auto-model/*` 例外放行；六条真实模型折叠为 `dm-auto-model/text` / `dm-auto-model/mm` 两条合成条目；推理等级按通道公布该通道的真实档位（多模态在 `0.3.4`–`1.0.1` 间只公布单档，`1.0.2` 起改为三档）；多模态条目声明 `image` 输入 | 未复测 |
| `0.3.5` | 逐账号 opt-in 的每日自动抽奖（`autoDraw`，独立 `startDailyDraw` 调度）；签到与抽奖彻底解耦为独立流程、持久化目录、路由与按钮 | 未复测 |
| `0.3.6` | 模型目录只来自云端网关（删除 `src/desktop-catalog.ts`）；换票区分 `session-expired` / `unavailable` 并提供一键重登；积分余额与到期额取整、打开设置页主动重查；「刷新目录」改为「从 DuMate 刷新」 | 未复测 |
| `1.0.0` | 适配 DSH 0.3.0：peer 收窄至 `>=0.3.0-rc.1 <0.4.0-0`、React 19、移除 DSH 0.3.0 已废弃的 `@deepseek-ai/dsh-client-ui-settings-plugins` 注入 | 已实测通过 |
| `1.0.1` | 输入框模型选择器前新增 DuMate+ 积分徽标：选中 `dumate` 模型时显示当前账号可用积分，点开小窗列出账号池与各账号余额，小窗右上角齿轮打开本插件设置弹窗 | 未复测 |
| `1.0.2` | 多模态自动模型启用 `L0`–`L2` 三档：`dm-auto-model/mm` 与文本通道同口径公布 Standard / Turbo / Ultra（后两档会员，默认 `L0`），宿主渲染推理等级行并可逐会话切档；删除不再使用的 `autoFixedLevel` 文案键（中英各 116 键） | 未复测 |

逐版本变更的完整说明（含涉及的字段与文件）见 [`RELEASING.md`](../RELEASING.md) §2；发布记录见 `CHANGELOG.md`。

## 3. 验证覆盖与边界

**当前实现清单**

- **云端账号池**：浏览器登录（`playwright-core` 复用系统浏览器，Edge / Chrome / `DUMATE_BROWSER_PATH`）、Cookie 落盘 mode 0600 与 BDUSS 尾 6 位去重（≤50 条）、按账号换票（提前 5 分钟刷新、并发去重、401 清缓存、双域容灾）、手动选号 / 自动轮询。
- **云端模型目录**：唯一来源 `GET https://dumate-svc.baidu.com/gateway/apis/v1/models`（本机实测 58 条）；按 id 过滤 `embedding` / `rerank` / `ocr` / `routing` / `image` 等非对话条目（`dm-auto-model/*` 例外）；`dm-auto-model/{text|mm}.{L0|L1|L2}` 六条折叠为文本 / 多模态两条通道条目，两个通道都公布 `L0` / `L1` / `L2` 三档（Standard / Turbo / Ultra，后两档会员，默认 `L0`），宿主对两者都渲染推理等级行。
- **积分与签到抽奖**：按账号查询官方余额与近 30 日流水、逐账号 opt-in 自动签到与自动抽奖（各按北京时间每日一次）、签到与抽奖独立流程 / 路由 / 按钮 / 防重复记录。
- **Provider 协议**：`reasoning_content` / `reasoning` / `reasoning_text` → `reasoning` 块，`content` → `text` 块；`tools`、`assistant.tool_calls`、`tool.tool_call_id` 往返；分片 `delta.tool_calls` 合并为 SDK `tool-call` 块；`finish_reason` 映射 `stop` / `tool-calls` / `max-tokens` / `aborted` / `error`，usage 在终止 finish 之前派发；缺账号 / token 失效 / 上游 HTTP 错误以标准 `finish {kind:"error"|"aborted", failure}` 上报，不伪装成助手正文。
- **积分徽标**：`conversation.input.right` 插槽（渲染在模型选择器左侧）。当前会话选中的 provider 为 `dumate` 时显示「DuMate · N」（品牌与余额之间是 `·` 分隔符，不再是加号）；挂载即只读一次 `STATUS_ROUTE`，点开小窗先读 STATUS 再 `POST CONNECT_ROUTE` 刷新余额（同一 ticket 防竞态，挂载期不发写请求）；小窗是贴在徽标正上方 8px 的 `popover="manual"` 面板（左对齐、夹在视口内，按内容收缩、最宽 320px），只有标题、齿轮与账号行（active 排首、昵称/uid 兜底、停用与状态错误标记、即将过期），点面板外空白、点徽标自身或 Esc 关闭；右上角齿轮先关小窗再打开本插件设置弹窗（`DumateModelCard`）。徽标根自带样式表，模型服务缺失时整体隐藏。
- **宿主路由**：七条回环路由 `CATALOG_ROUTE` / `POINTS_ROUTE` / `STATUS_ROUTE` / `SAVE_ROUTE` / `CONNECT_ROUTE` / `DRAW_ROUTE` / `LOGIN_ROUTE`（登录路由 GET 轮询 + POST 启动）；写操作要求回环 Host/Origin 与 `x-dsh-dumate-write` 专用头。

**验证方式（`1.0.2`）**

- `tsc -p tsconfig.json` 在 DSH 0.3.0-rc.1 依赖下通过。
- `vitest run` 20 个测试文件 / 238 个用例全通过（文件数在 1.0.1 增加 2 个：徽标纯逻辑 7、徽标组件 14、积分换域兜底 1，共 22 个新用例；1.0.2 未新增文件与用例，只改断言：mm 三档公布、默认 `L0`、`L2` 请求 `dm-auto-model/mm.L2`）（`vitest.config.ts` 固定 `env: { TZ: "Asia/Shanghai" }`）。范围：积分快照缓存读写、坏条目丢弃与旧小数条目归一、账号池增删改与调度、Cookie 校验去重、设置文件闭合白名单与 0600、浏览器登录流程、provider 云端协议（思考/输出分离、tools 往返、分片 tool_calls、usage/finish/abort、错误载荷透传）、七条宿主路由与护栏、积分余额/流水/签到/抽奖各分支（含取整与开页主动重查）、签到与抽奖独立防重复与每日调度、登录竞态不污染 token 缓存、缓存目录首刻可见、客户端运行时 inject、探针静态契约、自动模型折叠与按通道档位、徽标隐藏分支零请求与挂载即取数、小窗贴徽标上方定位与点空白/Esc 关闭。
- `tsdown` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`；`npm pack --dry-run --json` 核对随包清单。
- 4 个只读探针的契约由 `tests/probes.test.ts` 静态复核：只发 GET、不打印 token、不刷新凭据、不写盘、输出脱敏。

**实测记录**

- `1.0.0` 已在真实 DSH 宿主安装并实测通过：真实宿主装配、浏览器登录弹窗、真实换票与真实会话均跑通，流程见根 README「插件使用说明」。历史版本（`0.1.1`–`0.3.6`）的未复测标注属当时史实，保留在上表与本章记录中。

**规划中／未实现**

- 自动续跑、DSML、CLI。`dm-auto-model/mm` 的图片输入声明来自云端目录的 `modalities` 字段，随 `1.0.0` 装入选型可用，未单独构造多模态会话验证。未实现能力不宣称已验证。

## 4. 实现概览

- **连接内核**：`src/provider.ts` 以 `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 子类把系统/用户/助手/工具结果消息与 `tools` 声明 POST 到 `<CLOUD_GATEWAY_BASE_URL>/chat/completions` 并解析 SSE；请求恒带 `Authorization: Bearer <token>`、`X-Dumate-Client-Type: web`、`X-Dumate-Account-Id: global`。`src/index.ts` 用 `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 注册 provider，模型目录来自云端网关。早期 `createProvider(...) + openAICompletionsApi()` 方案已放弃。
- **账号池**：`src/web-session.ts` 按账号维护 token 运行时（缓存提前 5 分钟刷新、并发共享 inflight、401 清缓存、双域容灾、用户信息读取）；`src/index.ts` 持有账号列表与调度（手动 = 固定活跃账号，自动 = 轮询），`cloudTicket()` 选号取票交给 adapter，401 时 `invalidateAccount()` 只清对应账号。
- **登录流程**：`src/login-service.ts` 用 `playwright-core` 复用系统浏览器（Edge / Chrome / 环境变量 `DUMATE_BROWSER_PATH`），每次登录用全新临时 profile，打开百度账号登录页并在登录完成后抓取 `BDUSS` + `bce-long-term-sessionid`；无显示环境返回 `no-display`。
- **凭据与隐私**：Cookie 只存在于账号池设置文件（mode 0600）与进程内存之间，任何公开响应都不回显；状态页只投影 `uid` / `nickname` / 状态 / 活跃标记。token 全程内存、不落盘。
- **保存与连接**：设置文件采用闭合白名单（`enabledModelIds` / `contextBudgets` / `autoLevels` / `accountRefreshSeconds` / `accounts` / `scheduleMode` / `activeAccountId`），`SAVE_ROUTE` 与 `CONNECT_ROUTE` 均用局部合并写入；账号增删、启停、选号、调度都走 `CONNECT_ROUTE`，写操作要求回环 Host/Origin 与 `x-dsh-dumate-write` 专用头。宿主入口 `settingsNs` 固定为独立的 `CORDIS_ROW_ID = dsh-connect-dumate`。
- **设置页 tab 化**：卡片按「账号 / 模型 / 能力 / 诊断」四个 `role=tab` 面板组织。账号 tab = 账号池列表 +「添加账号」+ Cookie 回退输入 + 调度配置；模型 tab = 云端目录中的模型与本地上下文预算；能力 tab = 账号刷新频率；诊断 tab 只读展示云端连接、基址、模型数、模型来源与检测状态。
- **模型管理卡片**：模型目录来自云端网关，自动模型的两个通道条目排在列表最前；`src/context-budget.ts` 规则不变——最大上下文 ≤ 200K 时固定使用最大值；> 200K 时默认 200K、可切到模型最大值；上限未知则不显示预算控件。自动档位面板按通道分行，两通道都画 Standard / Turbo / Ultra 三档按钮（后两档标会员，默认 L0）。
- **溯源随包**：`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/README.md`、`docs/README.en.md`、`docs/DESIGN.md` 均在 `package.json` 的 `files` 白名单中；`npm pack --dry-run --json` 实测条目随包。

## 5. 工作原理

`src/index.ts`（宿主注册、七条回环路由、账号池装配、登录流程、调度、`cloudTicket` 选号取票、settingsNs 固定为独立行 id）→ `src/provider.ts`（`LlmAdapter` 子类、思考/输出分离、工具调用与 SSE、401 失效单账号）→ `src/web-session.ts`（按账号换票 / 用户信息 / 公开投影，双域容灾）→ `src/login-service.ts`（playwright-core 弹窗登录、抓取 BDUSS + 会话 Cookie）→ `src/settings-store.ts`（七字段闭合白名单 + 原子写 0600 + 账号去重）→ `src/catalog.ts`（云端目录字段解析 + 预算换算）→ `src/context-budget.ts`（200K 规则）→ `src/connection.ts`（回环护栏）；浏览器侧 `src/model-entry.tsx`（模型页插槽与设置弹窗）→ `src/client.ts`（`inject = ["slots", "locale"]`，locale / keyed 插槽 / settings.models.footer 装配）→ `src/model-card.tsx`（账号/模型/能力/诊断四 tab，404/503 退避重试）→ `src/card-state.ts`（草稿/预算/显式保存状态机）→ `src/chip-state.ts`（徽标的会话选中判定与账号池投影纯逻辑）→ `src/points-chip.tsx`（`conversation.input.right` 徽标、小窗与齿轮）；`src/points-api.ts`（积分余额/流水/签到/抽奖上游调用）→ `src/points-service.ts`（签到与抽奖两条独立流程）→ `src/points-cache.ts`（积分快照落盘缓存）。`src/credentials.ts` 与 `src/native-modality.ts` 分别负责脱敏与「待核实」口径。所有源文件按 `DESIGN.md` §5.3 带三字段头。

## 6. 只读探针（已实现）

| 脚本 | 取证内容 |
| --- | --- |
| `scripts/probe-models.mjs` | 历史上游目录形态：28 个模型 / 16 个 `cli`、credits 倍率、reasoning 档位、多模态标记、上下文与输出上限 |
| `scripts/probe-credits.mjs` | 积分余额与倍率的脱敏聚合形态；不固化历史数值 |
| `scripts/probe-account.mjs` | 本机凭据的可达性核对（`uin` / 昵称以 `<uin>` / `<nickname>` 占位）；不记录点数 |
| `scripts/probe-local-endpoint.mjs` | 本机 DuMate 回环端点 / 版本形态的只读可达性核对（第 4 项用户实证结论仍待补充，见 [`DESIGN.md`](./DESIGN.md) §4） |

共同契约：**只发 GET**、**不打印 token 或凭据**、**不调用刷新凭据接口**、**不写任何文件**、**输出统一脱敏**。仅用 Node 内置 `fetch`；基址由环境变量给出，未设置则空跑退出。`tests/probes.test.ts` 静态复核这些契约。

## 7. 实测数据（脱敏）

- 用户早先提供的上游 `/v3/config` 形态返回 **200、28 个模型**，其中 **16 个 `cli` 模型**；字段含 credits 倍率、上下文/输出上限、reasoning 档位与多模态标记。**该数值属历史取证**，不是当前目录计数。
- 云端实时目录 `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` 带 `Authorization: Bearer <token>` 返回 **200、58 条**（本机实测 2026-12-12），逐条含 `limit{input,output}`、`modalities{input,output,tool_result}`、`thinking{mode,levels?,default_effort?}`，按非对话用途过滤后剩 35 条。
- DuMate 登录走百度账号体系（`login.bce.baidu.com` 短信 / 账号 / 扫码 + 子用户），身份托管于 `BDUSS` 与 `console.bce.baidu.com` 会话 Cookie；用户信息接口 `GET /api/dumate/user/info` 返回 `{uid,nickname}`。
- 未登录时 `dumate.baidu.com/api/dumate/app/token/get` 与 `/api/dumate/user/info` 均 401 `{"code":10001,"message":"登录已经过期"}`（Chrome 实测，2026-12-13 复验）；旧域 `www.dumate.cn` 现 301 到该域。

完整脱敏记录与取证方式见 [`DESIGN.md`](./DESIGN.md) §4；本文件只保留可复核的聚合数字与字段形态。

## 8. 目录结构

```text
.
├── LICENSE
├── README.md
├── README.en.md
├── THIRD_PARTY_NOTICES.md
├── RELEASING.md
├── docs/
│   ├── README.md           本文件：版本沿革、兼容性、实现与实测说明
│   ├── README.en.md        英文版
│   └── DESIGN.md           设计事实、脱敏实测、§5.3 归属表
├── package.json
├── tsconfig.json
├── tsdown.config.ts
├── vitest.config.ts
├── cordis.patch.yml
├── src/                    20 个实现文件
│   ├── index.ts            provider.ts        catalog.ts
│   ├── web-session.ts      login-service.ts   settings-store.ts
│   ├── card-state.ts       contract.ts        context-budget.ts
│   ├── locale.ts           client.ts          connection.ts
│   ├── model-card.tsx      model-entry.tsx    model-style.ts
│   ├── credentials.ts      native-modality.ts points-api.ts
│   ├── points-cache.ts     points-service.ts
├── tests/                  20 个 *.test.ts（238 个用例）
├── scripts/                probe-models.mjs / probe-credits.mjs
│                           probe-account.mjs / probe-local-endpoint.mjs
├── lib/                    构建产物（被 .gitignore 忽略，被 files 收录）
└── .gitignore
```
