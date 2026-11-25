# 设计说明（DESIGN）

> 本文记录 「谁的工作被参考、各自的许可证义务、这些事实如何随包分发」 的设计依据，以及本机实测数据。
> **当前状态：插件实现已落地**（18 个 `src/` 源文件、18 个测试文件、构建产物 `lib/`、120 个单测通过）；模型卡片为 4 列精简行 + 本地 DSH 上下文预算，宿主入口固定独立 Cordis 行 id，`0.1.1` 新增设置页连接表单与公开目录缓存，`0.2.0` 启动即自动同步本机已登录 DuMate 的账号状态、实时积分、当前 Inapp Key 与运行时模型目录；`0.2.1` 把思考/输出分离与工具调用接入 `LlmAdapter` 协议，`0.2.2` 把错误以标准 `finish error` / `aborted` 上报而非伪装成助手正文；`0.2.3` 移除聊天流式请求自身的整体超时定时器，长思考不再被 8 秒定时器中断；`0.2.4` 设置页拆成账号/模型/能力/诊断四 tab、预算控件改下拉；`0.2.5` 新增自动每日签到与抽奖（用户授权解密本机 `auth.json` cookie 直连 console，仅内存不回显，opt-in 默认关）。
> **真实宿主验证与边界**：`0.1.0` 已在本机 DSH Desktop 宿主装机、HMR 激活且 `/api/dsh-connect-dumate/status` 返回 200；但实测发现 client 模块 `inject` 写成四个 npm 包名（宿主门检的是运行时服务名 `slots` / `locale`）导致模块永久 pending、设置页不出现，且没有 GUI 连接入口使 `DUMATE_BASE_URL` / `DUMATE_INAPP_KEY` 从未注入、空目录被 `buildModelCatalog` 丢弃、模型切换列表无 DuMate 分组。`0.1.1` 修复这两处，`0.2.0` 进一步去掉手填改为默认自动同步；**修复版均仅打包到工程目录由用户自行安装，0.1.1 / 0.2.0 / 0.2.1 尚未在真实宿主复测**，自动同步链路目前由离线单测、本机只读取证与同场景隔离渲染验证。
> 多模态能力核实、图片输入、自动续跑、账号池、DSML、CLI 等仍为规划中／未实现。回环端口与 Inapp Key 自动发现、账号公开投影与实时积分同步、`reasoning_content` → `reasoning` / `content` → `text` 分离、`tools` 与 `tool_calls` 往返已在 `0.2.1` 实现；缺配置 / 传输失败 / 上游 HTTP 错误（如 429）以标准 `finish error` / `aborted` 上报在 `0.2.2` 实现；聊天流式请求不设整体超时、长思考不被 8 秒定时器中断在 `0.2.3` 实现（`DUMATE_CONFIG_TIMEOUT_MS` 仅用于目录发现 GET）；自动发现只在 macOS + 本机桌面端已登录且运行时状态可读时生效，其它平台或桌面端未运行时保留手填回退。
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

## 3. 连接内核（已实现；`0.1.0` 装机验证，`0.1.1` / `0.2.0` / `0.2.1` 修复版待复测）

### 3.1 本地回环代理

- 桌面端在本机提供 OpenAI 兼容代理，形态为 `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`；端口随实例变化，**不硬编码**。`0.2.0` 从桌面端运行时状态推导当前回环端口与基址，仅当配置中的 origin 等于 `http://127.0.0.1:<验活端口>` 时才采用，否则回退为验活端口 + `/api/qianfanproxy/v1`。
- 先前取证观察到多个候选端口（49267 / 49268 / 39673 / 52371 / 52125 / 52666 / 19228）与 `X-Dumate-Inapp-Key` 头；`0.2.0` 本机只读取证见 52188 / 52493 / 52894 三个回环端口。这些都是本机进程事实，不是可移植契约；`app.asar` 的 `servicePortRange` 52000..52999 只作为验活候选范围。
- **已实现**：`src/provider.ts` 用 `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 子类把系统/用户/助手/工具结果消息与 `tools` 声明 POST 到 `<DUMATE_BASE_URL>/chat/completions` 并解析 SSE；响应侧按 `reasoning_content`（兼容 `reasoning` / `reasoning_text`）与 `content` 分别派发 `reasoning` / `text` 块，合并 `delta.tool_calls` 分片（按 wire index 或 id）为 `tool-call` 块，并把 `tool_calls` / `length` / `content_filter` 等 `finish_reason` 映射为 SDK 终止原因，usage 先于 finish；`src/index.ts` 用 `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 装配，所有 provider 请求合并 `attributionHeaders()`；启动时以串行 `sync()` 同步本机状态，目录变化时用 adapter handle 的 `replace` 发布 `llm/adapters-updated`。
- **凭据来源（0.2.0 默认自动，手填仅回退）**：`DUMATE_BASE_URL`、`DUMATE_INAPP_KEY`、可选的 `DUMATE_CONFIG_PATH` / `DUMATE_CONFIG_TIMEOUT_MS` 均为进程环境变量。自动模式由 `src/local-discovery.ts` 从桌面端子进程 env dump 读取当前 Key 并回环验活后写入 `process.env`；设置页「连接本机 DuMate」只接受回环 http(s) 基址与 1..4096 长度的 Key，`CONNECT_ROUTE` 也接受 `{auto:true}` 从手填恢复自动。Key **仅内存**，绝不落盘、打印或回显；账号与积分同样只存内存，不进设置文件。未配置时 `stream` 返回可操作诊断文本而非抛错。
- **本机自动发现**（0.2.0 新增，仅 macOS）：`src/local-discovery.ts` 按 mtime 从新到旧扫描最多 3 个 `electron.log` 及其轮转文件（每个 ≤8 MiB 全文，避免 512 KiB 尾部漏掉 env dump），用 `DUMATE_INAPP_KEY:` 后的 hex64 值取候选并新→旧逐个验活；端口从日志 `--port=` 与 `app.asar` 的 52000..52999 范围提取，逐个 GET `/health` 要求 200 + JSON + `controlPlane` / `opencode`，超时 1500ms。随后只读运行时 XDG `opencode.json`、`auth.json` 公开投影、`/api/dumate/points/quota_overview` 与 `/remaining`（超时 3000ms）；全部 IO 可注入以便测试。失败分类为 `unsupported-platform` / `duMate-not-running` / `credentials-unavailable` / `upstream catalog unavailable` 等，保留 last-good 缓存与手填回退。
- 图片输入、自动续跑、账号池、DSML、CLI 与多模态能力核实**未实现**，不伪造支持；`0.2.1` 的工具调用与思考/输出分离已实现，由 `tests/provider-protocol.test.ts` 用 SDK `BlockAssembler` 作为消费者验证。早期「`createProvider(...) + openAICompletionsApi()`」的方案已放弃，未进入源码。

### 3.2 模型目录（历史取证 + `0.2.0` 本机运行时目录；解析与卡片已实现）

- 历史上游配置接口（`/v3/config` 形态）返回 **200、28 个模型**，其中 **16 个 `cli` 模型**；`0.2.0` 本机活体 `/v3/config` 与 `/v1/models` 均返回 404（`dumate api not registered`），故运行时目录改由本机 XDG `opencode.json` 的 `provider.*.models` 字典读取，缺失时回退到 opencode 进程 `/provider`。
- 历史逐模型字段包含：**credits 倍率**、上下文/输出上限、**reasoning 档位**、**多模态标记**；本机运行时条目给出 `id` / `limit.input` / `limit.output` / `modalities` / `thinking` / `temperature` / `top_p`，缺失字段一律不猜测。
- 参照实现除 `id / name / tokens` 外**全部丢弃** —— 这是模型管理卡片必须重建字段映射的直接原因。
- **已实现**：`src/catalog.ts` 完整保留历史上游字段，并新增 `LOCAL_MODEL_EXCLUDE` 过滤非聊天用途（`embed` / `rerank` / `ocr` / `mock` / `routing` / `validate` / `ppt` / `meeting` / `wiki` / `followup` / `artifact` / `image` / `mm` / `gui` / `aiassist` / `reason-summary` / `tm-` / `auto-model`）、要求输出含 `text` 且 `limit.output > 0`、按 id 去重、上限 200 条；实测 43 个 model key → 17 条 → **16 个唯一聊天模型 id**，`/provider` 精简条目缺 `modalities` 时允许回退且 `multimodalFlag` 记 null。卡片精简为 4 列（启用 / 模型 / 最大上下文 / 本地 DSH 预算），行内合并名称、id、倍率与 CLI 标记，去掉 reasoning、多模态、输出上限三列；**刷新是草稿操作，需显式保存**；模型身份一律以 `provider + model id` 为连接键，显示名（含 ` · x<倍率>` 后缀）不参与映射。`src/context-budget.ts` 规定：最大上下文 ≤ 200K 固定用最大值，> 200K 默认 200K 且只能切到模型最大值，上限未知不显示预算控件且发现目录省略 `contextWindow`；不引入 500K 档。预算按模型持久化并作用于 `registerModelDiscovery` 的 `contextWindow`；0.2.4 起预算控件从 `fieldset` radio 改为 `<select>` 下拉框（≤ 200K 固定、> 200K 两档）。
- **设置页 tab 化（0.2.4）**：`src/model-card.tsx` 用四个 `role=tab`（账户/模型/能力/诊断，id 为 `dumate-tab-{accounts,models,capabilities,diagnostics}`）+ `role=tabpanel` 分区，沿用参考仓库的 tab 结构。账号 tab 有「立即检测」（`detectAccount()` 只 GET `STATUS`、不动模型草稿）与按能力页频率的 `setInterval` 主动轮询（`detectRef` 保持回调最新），展示占位账号名（`<nickname>`，不读真实昵称）、登录方式、最近登录与实时积分，以及连接表单（Key 仍用非受控 `keyRef`、提交后清空、不进组件状态或回显）。能力 tab 的「账号刷新频率」下拉（档位 `0`/`15`/`30`/`60`/`300` 秒，`0` 关闭轮询）是新增的第六个持久化字段 `accountRefreshSeconds`：`Config` 用 `z.number().step(1).min(0).default(60).volatile()`，`SAVE_ROUTE` 校验档位、局部合并写盘并在响应回读，`STATUS_ROUTE` 回显；刷新频率在显式保存（`save()` 一次提交三字段并读回校验）时与其它设置一起落盘，草稿编辑中轮询不覆盖。诊断 tab 只读展示连接模式、目录来源、模型数、启用数与检测状态，不含凭据或真实身份。0.2.5 起能力 tab 内嵌签到/抽奖面板：`autoSignin` / `autoDraw` 两个 opt-in 开关（默认关，随显式保存走 `SAVE_ROUTE` 落盘、八字段白名单），显示本地日键下的签到/抽奖完成情况、剩余抽奖次数、上次奖品与实物奖提示；新路由 `REWARDS_ROUTE` 的 GET 只读拉快照、POST（`action=signin|draw|both`，带 `x-dsh-dumate-write` 头）手动触发并串行去重；「立即执行」按钮供用户手动触发。会话过期时在面板提示重新登录 DuMate。
- `src/index.ts` 的上游目录读取只发 GET，带只读路径闸门、归属头、超时、`redirect: "error"` 与 `cache: "no-store"`；本机自动发现同样 GET-only + 回环护栏 + 超时，不写凭据文件、不读数据库。签到/抽奖链（0.2.5，用户授权）例外地只读解密 `auth.json` cookie 直连 console，但仅内存、不回显、不落盘、不写回。失败只回类别化错误，不带 URL / 头 / 响应体 / Key。
- 保存与连接以插件自有 `SAVE_ROUTE` / `CONNECT_ROUTE` 为权威写入（`~/.dsh/dsh-connect-dumate.settings.json`，临时文件 + rename 原子替换 + 读回确认），设置文件采用八字段闭合白名单（`enabledModelIds` / `contextBudgets` / `accountRefreshSeconds` / `autoSignin` / `autoDraw` / `baseUrl` / `cachedModels` / `cachedAt`）；两次写入都用 `patchStoredSettings` 局部合并，保存启用清单不会擦掉连接配置与目录缓存。`0.2.0` 的账号 / 积分 / Key / 端口状态**不写入该文件**，只在内存与 `STATUS` / `CATALOG` 的公开快照中投影。写操作要求回环 Host/Origin 与 `x-dsh-dumate-write` 专用头；`CONNECT_ROUTE` 另要求写专用头且响应不含 Key。宿主入口 `settingsNs` 固定为独立的 `CORDIS_ROW_ID = dsh-connect-dumate`，不再派生自 Loader 条目 id。不依赖未核实的 `settingsScope.set` 语义。
- **目录缓存与模型切换列表**（0.1.1 新增，0.2.0 自动同步复用）：每次同步成功后把公开基址与模型元数据缓存到设置文件（逐项校验 id/name、去重、上限 200 条）；boot 时在 `registerAdapter` **之前** `adapter.setCatalog(cachedModels)`，使宿主 `listModels` 首刻非空、空分组不再被 `buildModelCatalog` 丢弃。目录变化时用 adapter handle 的 `replace([DUMATE_PROVIDER])` 触发 `commitRoutes` → `emitAdaptersUpdated()` → GUI `ctx.remote.$on("llm/adapters-updated")` 刷新选择器缓存；本机读取失败、缺 Key 或桌面端未运行时保留 last-good 缓存并只回类别化错误。目录来自本机运行时配置并带 `source` 标记（`local-config` / `live-provider` / `manual-upstream` / `cache`），不写死静态兜底目录。
- **同步状态机与公开快照**（0.2.0 新增）：启动 `void sync()`、`registerModelDiscovery` 内 `await sync()`、目录/连接请求都汇入同一个串行 `sync()`（`syncInFlight` 去重）；自动成功时写 `process.env` 的两个变量并缓存公开基址 + 模型元数据，目录签名变化才 `publishCatalog()`。`STATUS` / `CATALOG` 追加 `account`（`connected` / `loginType` / `lastLogin` / `lastSuccessfulLoginAt` / `isActive` + 占位身份）、`credits`（`availablePoints` / `totalPoints` / `usedPoints` / `hasRemainingPoints` / `throttled` / `isSubscribed` / `syncedAt` / `stale` / `error`）、`connection`（`mode` = `auto` / `manual` / `unconfigured`，`baseUrl` / `hasKey` / `mainPort` / `opencodePort`）与 `source`。积分接口失败时数值为 null 且 `stale: true`，账号与目录仍保留；并发同步串行、落盘失败不阻断内存连接。
- **启动时序**：Desktop 上 `webServer` 可能晚于客户端挂载，卡片把目录/状态路由的 404/503 解释为「宿主路由尚未就绪」并以 3s 起、30s 封顶的指数退避自动重试，而非永久显示「读取失败」；该分类与退避节奏有单测与同场景隔离渲染覆盖，真实 Desktop 启动时序仍未在宿主复现。

### 3.3 凭据与隐私

- 凭据只做只读可达性核对；探针/实现均不打印 token / Inapp Key、不调用刷新凭据接口、不写凭据文件。自动发现取到的 Key 只写 `process.env`，重启后由下次同步重新取证。
- **0.2.5 自动签到/抽奖（用户明确授权）**：`src/console-credentials.ts` 只读解密 `auth.json` 的 `cookies` 字段（AES-256-GCM，密钥 `.cookie-key` 32 字节，密文格式 `base64(iv12 || tag16 || ciphertext)`），`csrftoken` 取 `bce-user-info` 值的去引号形式（与 DuMate `console-client.js` / `cookie.js` 口径一致）。解密结果仅存在于进程内存，不缓存、不打印、不落盘、不写回凭据文件；宿主路由与设置页一律不回显 cookie 值。会话过期（302/401/403）只归类为 `session-expired` 错误，不自动重登、不读取密码。用户可随时通过 `autoSignin` / `autoDraw` 开关关闭该能力。
- `uin`、昵称、账号标识在日志、文档、探针输出中统一替换为 `<uin>` / `<nickname>`（含签到/抽奖 UI）。
- `.gitignore` 忽略 `node_modules`、`lib/`、`.env*`、`*.key`、`credentials*.json`、日志与 `probe-output/`。

## 4. 本机实测记录（脱敏）

| # | 项目 | 结果 | 取证方式 |
| --- | --- | --- | --- |
| 1 | 历史上游模型目录 | 28 个模型（16 个 `cli`），带 credits 倍率、reasoning 档位、多模态标记、上下文/输出上限；参照实现仅保留 `id/name/tokens`；0.2.0 本机活体 `/v3/config` 与 `/v1/models` 均 404 | 只读 GET 探针 `scripts/probe-models.mjs` + 本机只读取证 |
| 2 | 积分 | 历史记录 **7150** 已过期；`0.2.0` 本机活体 `quota_overview` 单次快照 `totalPoints=10150`、`usedPoints=0`、可用 **10150**，`remaining.hasRemainingPoints=true`；倍率随模型不同 | 只读 GET 探针 `scripts/probe-credits.mjs`（不固化数值）+ `src/local-discovery.ts` 实时取证 |
| 3 | 凭据可达性 | 本机凭据状态均可用；`uin=<uin>`、昵称=`<nickname>`（已脱敏）；`0.2.0` 从 `auth.json` 只投影 `loginType` / `lastLogin` / `lastSuccessfulLoginAt` / `isActive`，身份恒为占位 | 只读 GET 探针 `scripts/probe-account.mjs` + `src/local-discovery.ts` 只读公开投影 |
| 4 | 本机回环端点 | **待补充实证** —— 用户说明在「并证实」处被截断，未给出第 4 项结论；本文不推断补齐 | 只读 GET 探针 `scripts/probe-local-endpoint.mjs` 预留 |
| 5 | `0.2.0` 本机自动取证 | 轮转日志 hex64 Key 候选逐个验活（有效端口 52493 / `controlPlane`）；运行时 XDG `opencode.json` 43 个 model key → 过滤去重 16 个唯一聊天 id；`auth.json` 公开登录状态；`quota_overview` 可用 10150；52188 / 52894 / 52493 三端口形态；`/v3/config`、`/v1/models` 404 | `src/local-discovery.ts` 的 GET-only 本机取证与离线单测（IO 全可注入） |

> 脱敏口径：只保留可复核的聚合数字与字段形态；不记录原始 `uin`、昵称、token、Inapp Key、请求头值、凭据文件路径内容或完整响应体。
> 数字口径：28 / 16 / 7150 是用户提供的历史实测值，原样记录且明确标注过期；`10150 / 0 / 10150` 与 43→16 是 `0.2.0` 本机只读活体证据，运行时重新读取，不写成常量或可用额度上限。
> 说明：历史记录来自用户提供的实证与只读探针设计；`0.2.0` 新增的本机只读取证不消耗积分、不发起 chat completion、不写宿主 / profile 目录，所得数值只用于校验自动同步链路，探针复跑结果以本机当前状态为准。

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
| `src/index.ts` | `corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu）；`dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）；`dsh-connect-doubao`（MIT, Wahwayhale）旁证 | 宿主入口的注册/释放链与 `ctx.inject(["webServer"])` 五条路由装配；回环护栏；adapter handle 的 `replace` 发布 `llm/adapters-updated`；逐模型 `contextBudgets` 字典；参考仓库的每日一次自动签到调度 | 上游只发 GET 且合并 `attributionHeaders()`；`settingsNs` 固定独立 `CORDIS_ROW_ID`；Config / status / save / connect 承载八字段（0.2.4 增 `accountRefreshSeconds`、0.2.5 增 `autoSignin` / `autoDraw`）并把预算传给发现目录；自有设置文件为权威写入并读回；公开目录缓存首刻可见、刷新失败保留 last-good；`0.2.0` 串行 `sync()` / `syncFromLocal()` 装配本机账号 / 积分 / Key / 端口状态，`CONNECT_ROUTE` 支持 `{auto:true}`，`STATUS` / `CATALOG` 追加 `account` / `credits` / `connection` / `source` 公开快照；0.2.5 加 `autoSignin` / `autoDraw` 开关与 `rewardsSnapshot`，新增 `REWARDS_ROUTE`（GET 只读 / POST 带写头触发、串行去重），按本地日键跨天去重触发自动签到/抽奖（借卡片 STATUS 轮询检测跨天），进度只存插件自有文件；`Config` 显式注解 `ReturnType<typeof z.object>` 规避 dts 生成的 TS2742；响应与设置文件绝不含 Key；`0.1.0` 装机验证，`0.1.1` / `0.2.0` / `0.2.1` 修复版待复测 | 已落地 |
| `src/provider.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | 本机回环 `chat/completions` 流式调用；`LlmAdapter` / `StreamChunk` / `FinishReason` 协议 | 改为 `LlmAdapter` 子类、POST 系统/用户/助手/工具结果消息与 `tools` 声明 + SSE 解析、思考/输出分离、分片 `tool_calls` 合并、finish/usage 映射、归属头；缺配置 / 传输失败 / 上游 HTTP 错误以标准 `finish error` / `aborted` 上报（含 429 的 message/code/Retry-After），不生成助手正文；`0.2.3` 移除聊天流式请求自身的整体超时定时器，长思考不再被 8 秒定时器中断（外部 signal 仍是唯一取消源）；`listModels` 只回 SDK 允许字段 | 已落地 |
| `src/catalog.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | `/v3/config` 模型目录字段及「丢弃除 id/name/tokens 外字段」的行为 | 完整保留 credits / reasoning / 多模态 / 上限；新增 `parseLocalProviderConfig` / `parseLiveProvider` 解析本机运行时 `provider.*.models`（过滤非聊天用途、按 id 去重、≤200 条、缺 `modalities` 可回退）；`toDiscoveredModels(models, enabledIds?, contextBudgets?)` 按本地预算换算 `contextWindow`；`provider + model id` 唯一连接键；缺上限不猜 | 已落地 |
| `src/credentials.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | 本机已登录会话的只读取证与诊断脱敏 | 收紧为 GET-only 路径闸门、不刷新/不写盘/不打印值；`uin` / 昵称占位 | 已落地 |
| `src/settings-store.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）；`dsh-connect-doubao`（MIT, Wahwayhale）旁证 | 插件自有设置文件的原子写与读回；逐模型预算字典 | 八字段闭合白名单（`enabledModelIds` / `contextBudgets` / `accountRefreshSeconds` / `autoSignin` / `autoDraw` / `baseUrl` / `cachedModels` / `cachedAt`）；`normaliseAccountRefresh` 只认 0/15/30/60/300 档、`normaliseBoolean` 只认布尔开关；`writeStoredSettings` 全量写、`patchStoredSettings` 局部合并；缓存目录逐项校验且上限 200 条；路径可注入以便测试；坏文件容错；绝不写 Key | 已落地 |
| `src/connection.ts` | 无第三方参考实现 | 无 | `normaliseLoopbackBaseUrl` 只接受回环 http(s) 基址（拒凭据、query、fragment、非回环 host）并去尾斜杠；SSRF 护栏的最小闭环 | 已落地 |
| `src/local-discovery.ts` | 无第三方参考实现 | 无 | darwin-only 的本机只读取证：轮转日志全文扫描与 hex64 Key 候选、端口提取、`/health` 逐个验活、配置 origin 一致性校验、`auth.json` 公开登录投影、`quota_overview` + `remaining` 实时积分、运行时 `opencode.json` / `/provider` 目录回退；纯函数 `extractInAppKey` / `extractServicePorts` / `projectAccount` / `parseQuotaOverview` / `pickLoopbackBaseUrl` 与可注入 `DiscoveryIO`；Key 只返回内存值，不打印、不落盘、不回显 | 已落地 |
| `src/client.ts` | `dingminhua/dsh-connect-workbuddy`、`dingminhua/dsh-connect-trae`（MIT, LaoDing） | client 的 `locale.register/bind`、`slots.inject`、`settings.section` 四段装配与 `configForms`；keyed 插槽行键约定 | 只保留最小装配；`inject = ["slots", "locale"]` 用宿主运行时服务名（`0.1.0` 曾误写四个 npm 包名导致模块永久 pending，`0.1.1` 修复）；name / bundle / row / section 全部使用独立 `CORDIS_ROW_ID`，行键为 `id#id`；卡片失败局部捕获；未声明服务用 `ctx.get` | 已落地 |
| `src/model-card.tsx` | `dingminhua/dsh-connect-workbuddy`、`dingminhua/dsh-connect-trae`（MIT, LaoDing） | 模型卡片的刷新 / 勾选 / 显式保存与表格布局；tab 分区与下拉框；404/503 退避重试 | 0.2.4 拆成账号/模型/能力/诊断四 tab（`role=tab` / `role=tabpanel`）；账号 tab 有「立即检测」+ 按频率轮询、占位账号名/登录方式/最近登录/积分、连接表单（Key 非受控 ref、提交后清空）；模型 tab 4 列（启用 / 模型 / 最大上下文 / 预算），预算改 `<select>`（> 200K 两档、≤ 200K 固定、未知不显示）；能力 tab 的「账号刷新频率」下拉随显式保存落盘；0.2.5 能力 tab 内嵌签到/抽奖开关与状态面板（剩余次数、上次奖品、实物奖提示、立即执行、会话过期提示），随显式保存写入八字段；诊断 tab 只读；404/503 自动退避重试；刷新只改草稿；自有 `SAVE_ROUTE` 权威写入 + 八字段回读 | 已落地 |
| `src/context-budget.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, Copyright (c) 2026 LaoDing） | `effectiveContextBudget(native, saved)` 的 `Math.min` 夹取与逐模型预算字典 | 档位收敛为「≤200K 固定最大值 / >200K 默认 200K 且只能切到模型最大值」两档，不引入 500K；未知/无效上限返回 null；宽松与严格两档校验 | 已落地 |
| `src/native-modality.ts` | 无第三方参考实现 | 无 | 精确 id 核验表取代前缀/族匹配；默认表为空，未登记一律「待核实」；卡片不再展示该列，但口径仍保留 | 已落地 |
| `src/card-state.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, Copyright (c) 2026 LaoDing） | 把 404/503 解释为「宿主尚无此路由」并以指数退避重试的节奏 | 「刷新只重建草稿、saved 永不被刷新改写」的纯状态机；同时承载逐模型预算草稿（默认档不存条目）与 `classifyRouteReadiness` / `nextRetryDelay` | 已落地 |
| `src/contract.ts` | 无第三方参考实现 | 无 | 宿主路由与浏览器卡片共享契约（provider id、独立 `CORDIS_ROW_ID`、`CONTEXT_BUDGETS_FIELD`、五条路由（0.2.5 增 `REWARDS_ROUTE`）、字段、77 个文案键、`DumateAccountSnapshot` / `DumateCreditsSnapshot` / `ConnectionMode` / `CatalogSource` / `ConnectionSnapshot` / `DumateCatalogResponse` 公开快照类型，0.2.5 增 `RewardsSnapshot` / `RewardsResponse`） | 已落地 |
| `src/locale.ts` | 无第三方参考实现 | 无 | 77 个中英文案键（含额外的签到/抽奖 18 键），覆盖精简行、预算下拉、固定值、连接状态、登录状态、可用积分、目录来源与签到/抽奖状态，与 `CardCopy` 一一对应 | 已落地 |
| `src/console-credentials.ts`（0.2.5） | 无第三方参考实现 | DuMate `console-client.js` / `cookie.js` / `crypto/cookie.js` 的只读口径（经 app.asar 静态分析） | 只读解密 `auth.json` 的 AES-256-GCM cookie 快照；`buildCookieHeader` 同域过滤+引号包裹、`extractCsrfToken` 取 `bce-user-info` 去引号值；仅内存、不缓存、不回显、不落盘；失败抛 `console credentials unavailable` | 已落地 |
| `src/console-upstream.ts`（0.2.5） | 无第三方参考实现 | DuMate `bceConsoleRequest` 的端点与请求头口径 | 直连 `console.bce.baidu.com` 的签到状态/代签、活动状态、抽奖状态/代抽只读与写操作；`X-Dumate-*` 头与 csrf；签到空 body POST、抽奖幂等 id `crypto.randomUUID() ?? Date.now()`；302/401/403 归类 `ConsoleAuthError`，实物奖 `needsContact`；`fetchImpl` 可注入以便离线测试 | 已落地 |
| `src/rewards-state.ts`（0.2.5） | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）auto-checkin-store 的进度存储模式 | 本地日键、进度文件原子写与跨天重置 | `localDayKey` 用本地时区生成 `YYYY-MM-DD`；进度文件 `~/.dsh/dsh-connect-dumate.rewards.json` 原子写 0600、坏文件容错、跨天重置；只存完成标记与奖品名，不存凭据/账号名 | 已落地 |
| `src/rewards-service.ts`（0.2.5） | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）auto-checkin 的调度模式 | 每日一次、幂等、有界退避与可观测 | 签到先读 `hasIssued` 幂等再 POST 再复核；抽奖校验 `activity.enabled` 与 `remaining_draws>0`；实物奖只写提示、不自动领取；错误归类 `session-expired` / `upstream-unavailable`；只读快照无写操作 | 已落地 |
| `tests/*.test.ts`（18 个） | 无第三方参考实现 | 无 | 120 个用例（其中 0.2.5 新增 console-credentials / console-upstream / rewards-state / rewards-service 共 23 个离线用例）：目录解析与预算换算（含本机运行时配置与 `/provider` 回退）、上下文预算规则、状态机与 404/503 退避、凭据只读、provider 协议、四条宿主路由与护栏、连接表单凭据隔离、回环基址归一化、设置文件五字段白名单与缓存校验、缓存目录首刻可见与 last-good、独立行 id 与预算持久化、客户端运行时 inject、本机自动发现（轮转日志全文扫描、Key 逐个回环验活、账号公开投影、实时积分、非 darwin / 缺 Key / 全部验活失败）、四探针静态契约，以及 SDK `BlockAssembler` 组装的思考/输出分离、tools 往返、分片 tool_calls、usage/finish/abort，以及错误以 error finish 上报（HTTP 429 的 body 解析 / Retry-After / 传输错误 / abort）、长流超过旧 8 秒期限仍完整产出 reasoning + text 不被中止；0.2.5 另覆盖凭据同域过滤/AES 解密/不回显、签到空 body POST 与会话过期、抽奖幂等 id 与实物奖标记、进度跨天重置与 0600 原子写、签到/抽奖幂等与前置校验与错误归类 | 已落地 |
| `tests/local-discovery.test.ts`（1 个） | 无第三方参考实现 | 无 | 10 个用例：5 个纯函数 + 5 个 `discoverLocalState` 场景（600 KiB padding 使 Key 落在 512 KiB 尾部之外 → 轮转日志全文扫描选中较旧但验活通过的 Key；配置缺失 → `/provider` 回退；配置 origin 不符或外部主机 → fallback BASE；quota 404 → `credits.stale` 但账号/目录保留；非 darwin → unsupported-platform、全部 Key 验活失败 → duMate-not-running、无 Key → credentials-unavailable）；不接触真实 home / 网络 / 凭据 | 已落地 |
| `tests/provider-protocol.test.ts`（1 个） | 无第三方参考实现 | 无 | 12 个用例：SDK `BlockAssembler` 作为真实消费者，覆盖 `reasoning_content` / `content` 独立成块、tools + assistant/tool 历史往返、按 id 归并分片与并行 tool_calls、disjoint usage 在 finish 之前、`length` → max-tokens 丢弃 tool-call、上游 error / network_error、stop 仍防错 tool-calls、abort 不派发半成品 tool call、signal 预取消零请求、尾部无空行 SSE buffer 与整段 JSON 事件 | 已落地 |
| `tests/runtime-integration.test.ts`（1 个） | 无第三方参考实现 | 无 | 4 个用例：真实 `LlmRuntime` + `new Context()` 注册 `DumateAdapter`，SDK 消息构造器造 system / user / assistant.tool_calls / tool 结果 / developer 消息，断言 wire body 的 tools / assistant 历史 / tool_call_id 与 `BlockAssembler` 组装的 reasoning + text + tool-call 三块、disjoint usage、finish tool-calls；不触碰真实宿主 / 网络 / 凭据 | 已落地 |
| `scripts/probe-models.mjs` | `dumate2api`（MIT）间接地证；`dsh-dumate-connect`（MIT, Corrine Hu） | 上游模型目录接口形态（字段名） | 只发 GET、不打印凭据、不写盘、输出聚合且脱敏 | 已落地 |
| `scripts/probe-credits.mjs` | 无第三方参考实现 | 无 | 只读积分 GET、脱敏聚合输出；不固化历史点数，实时值由 `src/local-discovery.ts` 读取 | 已落地 |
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
4. **端口与 Key 是本机运行时事实**：候选端口不可移植，Key 每次桌面端启动轮换；`0.2.0` 已实现按 mtime 扫描最多 3 个轮转日志（每个 ≤8 MiB 全文）、逐个回环 GET `/health` 验活与配置 origin 校验，非 macOS / 桌面端未运行 / Key 不可得时保留环境变量与手填回退。验活只证明本机可用，不证明真实宿主插件装配生效。
5. **隐私**：任何日志/文档/探针输出都不得出现原始 `uin`、昵称、token 或请求头值。
6. **修复版真实宿主复测未完成**：typecheck / 120 个单测 / 构建 / `npm pack --dry-run` 均已通过；同场景隔离渲染的 Before/After 截图证明配置卡片、连接表单与账号/积分区块的布局变化，不代表真实宿主装配生效。`0.1.0` 已在本机 DSH Desktop 宿主装机、HMR 激活、`status` 200，但暴露「client 模块 pending 导致无配置页」与「无连接入口导致模型列表为空」两症状；`0.1.1` / `0.2.0` / `0.2.1` 按用户要求只打包到工程目录，由用户自行安装后复核，尚未在真实宿主复测。`0.2.0` 的自动发现由离线单测（可注入 IO，不接触真实 home / 网络 / 凭据）与本机只读取证覆盖；404/503 退避、连接注入、目录缓存发布与真实 Desktop 启动时序仍未在宿主复现；`0.2.1` 的思考/输出分离与工具调用由 `tests/provider-protocol.test.ts` 以 SDK `BlockAssembler` 作消费者离线验证，并由 `tests/runtime-integration.test.ts` 以真实 `LlmRuntime` + SDK 消息构造器验证 tools 到达 adapter、思考/输出分离与工具块组装；真实会话中的工具往返仍待用户安装后复核；`0.2.2` 的错误以 error finish 上报不再伪装成助手正文，由 `tests/provider.test.ts` 与 `tests/provider-protocol.test.ts` 离线验证（含真实 429 body 与 Retry-After），真实错误呈现仍待用户安装后复核；`0.2.3` 移除聊天流整体超时由 `tests/provider.test.ts` 的长流回归用例离线验证，真实长思考会话仍待用户安装后复核；`0.2.5` 的签到/抽奖已在本机真实 DuMate 安装上以只读模式端到端验证（凭据读取 + 状态查询 200，未发写请求），写操作与跨天调度仍待用户安装后在真实宿主复核。
7. **未实现不写成现状**：图片输入、自动续跑、账号池、DSML、CLI 与多模态能力核实一律标「规划中／未实现」；自动凭据发现、思考/输出分离与工具调用已实现，不得再写成规划中，但自动发现只在 macOS + 已登录桌面端生效。
8. **Apache-2.0 边界**：本项目不复制、不修改 `dsh-codex-connect` 源码；若将来引入，先更新 `THIRD_PARTY_NOTICES.md` §3 的 NOTICE 与改动声明。
