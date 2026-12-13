# dsh-connect-dumate

> 让 DeepSeek Harness（DSH）使用 **DuMate（百度搭子）** 云端模型。`0.3.0` 起为**云端账号池单模式**：不再依赖本机 DuMate 桌面端，也不再提供独立网关配置。`1.0.0` 起适配 **DSH 0.3.0**（`engines.dsh ^0.3.0-rc.1`，peer `>=0.3.0-rc.1 <0.4.0-0`，React 19）。

## 云端账号池

插件通过「账号池」托管 DuMate 登录凭据（Cookie），启动与模型调用时自动向云端换发短期模型 token，直接请求 DuMate 云端推理网关 `https://dumate-svc.baidu.com/gateway/apis/v1`。

- **添加账号**：账号页点「添加账号」→ 插件用 `playwright-core` 拉起系统浏览器并打开百度账号登录页（`login.bce.baidu.com`）→ 用户完成登录（短信 / 账号 / 扫码 / 子用户）→ 插件自动抓取 `BDUSS` 与会话 Cookie 存入账号池。浏览器登录需要图形界面。
- **凭据存储**：Cookie 明文写入 `~/.dsh/dsh-connect-dumate.settings.json`（mode 0600），与 dumate2api 的 `data/web-accounts.json` 同口径；任何公开响应、日志、状态页一律不回显 Cookie 值，UI 只显示账号昵称。
- **token 管理**：每个账号按需向 `www.dumate.cn/api/dumate/app/token/get` 换发模型 token（提前 5 分钟刷新、并发去重、401 清缓存），双域容灾（`www.dumate.cn` 与 `console.bce.baidu.com`）。
- **调度模式**：设置页配置「手动选号 / 自动轮询」。手动模式固定使用活跃账号；自动模式从活跃账号起轮询可用账号。
- **模型目录**：只来自云端网关 `GET https://dumate-svc.baidu.com/gateway/apis/v1/models`（用账号池换到的模型 token 鉴权，本机实测 58 条），插件不再检测本机 DuMate 桌面应用、也不读其 `opencode.json`。宿主启动与每次重新发现模型时都会拉取；设置页「模型」tab 的**从 DuMate 刷新**按钮（POST `CATALOG_ROUTE`，带 `x-dsh-dumate-write` 头）强制重取。解析时按 id 剔除 `embedding` / `rerank` / `ocr` / `routing` / `image` 等非对话条目（`dm-auto-model/*` 例外，它需要用来折叠合成条目），只保留文本输出模型；取不到时保留上一次目录并回退 `model-text`，同时在设置页按原因如实提示（无可用账号 / 登录已失效 / 上游不可用）。目录不代表云端调用权限。
- **自动模型**：云端目录里的 `dm-auto-model/{text|mm}.{L0|L1|L2}` 六条真实模型折叠成两个可选条目——`dm-auto-model/text`（自动 · 文本）与 `dm-auto-model/mm`（自动 · 多模态）；通道选在模型层，推理等级只给该通道真实存在的档位：文本三档 Standard / Turbo / Ultra（Turbo、Ultra 为会员档），多模态三档在云端逐字段相同，因此只公布一档、宿主不显示推理等级行。两个条目的档位分别记在设置里。

云端传输参考 [dumate2api 的 web-pool.js / login-browser.js / accounts.js / dumate-web.js（MIT）](https://github.com/wearetheone777/dumate2api/blob/db5c43483334618139464cc467bd28cf7a678004/)，独立实现；Cookie 管理与账号池落地在插件自有设置文件，与 dumate2api 不共享数据。

### 积分与签到

在账号面板按账号查询官方余额和近 30 日流水（发放、消耗各取最新一页，最多各 50 条）。余额为 0 与余额未知分别显示；不根据余额差推算流水。自动签到与自动抽奖均默认关闭，需逐账号开启，只有宿主运行且账号启用时才会执行。

积分余额与「即将过期」余额一律四舍五入到整数展示（官方接口会返回小数，落盘快照同样只存整数）。每次打开设置页都会主动向宿主发起一次重查：宿主按当前账号池并发向官方接口取最新余额与最近到期额，再把刷新后的公开投影返回卡片；上游失败时保留上一次的落盘快照，不显示为未知、也不弹错误。

签到与抽奖已彻底解耦：每个账号各有独立的「立即签到」「立即抽奖」按钮，触发各自独立的后端路由与防重复记录；自动签到与自动抽奖各自独立调度、互不耦合，均默认关闭、需逐账号开启。账号面板按账号显示最近抽到的积分（包括 0），并区分跳过、非积分奖品和结果未确认。每个账号按北京时间每天最多抽一次，插件不会代领实物奖品。

- 抽奖需要登录：未抽奖。通过「添加账号」重新登录，再点「立即抽奖」。
- 暂时无法查询剩余次数：未抽奖。稍后点「立即抽奖」重试。
- 抽奖结果未确认（包括旧记录）：无法判断是否消耗了机会。当天不会自动重抽，可前往官方页面检查剩余次数。

## 项目定位与现状

本项目是一个 DSH 连接插件：把 DuMate 云端模型接入 DSH 的模型选择器；账号页维护云端账号池，模型卡片展示桌面目录中的模型与本地上下文预算。

- **已实现**：`src/` 下 20 个源文件、18 个测试文件（216 个用例）、`tsdown` 构建产出 `lib/`、`npm pack --dry-run` 随包清单、4 个只读探针；`0.3.0` 落地云端账号池（浏览器登录、Cookie 落盘、按账号换票、手动/自动调度），`0.3.1` 增加按账号积分余额/流水查询与 opt-in 自动签到，`0.3.3` 增加积分余额与即将过期积分落盘缓存、流水分 tab 检索与签到 CSRF 修复，`0.3.4` 增加模型目录非对话条目过滤与自动模型两通道折叠（按通道档位、文本三档含两档会员），`0.3.5` 增加与签到独立的逐账号 opt-in 每日自动抽奖；签到与抽奖已拆分为各自独立的流程、路由与防重复记录，并提供独立「立即抽奖」按钮；`0.3.6` 积分余额与即将过期余额取整、打开设置页时主动重查最新数据，并把「刷新目录」改为「从 DuMate 刷新」（改读云端实时模型目录）；`1.0.0` 适配 DSH 0.3.0：peer 收窄到 `>=0.3.0-rc.1 <0.4.0-0`、React 19，并移除 DSH 0.3.0 已废弃的 `@deepseek-ai/dsh-client-ui-settings-plugins` 注入。
- **真实宿主验证与边界**：`0.1.0` 曾在本机 DSH Desktop 宿主装机、HMR 激活；`0.1.1`–`0.2.5` 均为本机桌面端自动同步 / Web / 网关时代的版本，**均未在真实宿主复测**。`0.3.0` 云端账号池、`0.3.1`–`0.3.3` 积分签到、`0.3.4` 自动模型折叠、`0.3.5` 自动抽奖与 `0.3.6` 积分取整/开页重查由 typecheck、216 个离线单测与 tsdown 构建覆盖；`1.0.0` 的 DSH 0.3.0 兼容由 0.3.0-rc.1 依赖下的 typecheck、216 个离线单测、tsdown 构建与 `npm pack` 清单覆盖。真实宿主装配仍未复测，安装后按「使用」一节复核。
- **已实现（协议）**：`src/provider.ts` 把 `reasoning_content` / `reasoning` / `reasoning_text` 映射为独立 `reasoning` 块、把 `content` 映射为 `text` 块，转发 `tools`、`assistant.tool_calls` 与 `tool.tool_call_id`，并把分片 `delta.tool_calls` 合并为 SDK `tool-call` 块；`finish_reason` 分别映射 `stop` / `tool-calls` / `max-tokens` / `aborted` / `error`，usage 在终止 finish 之前派发；缺账号 / token 失效 / 上游 HTTP 错误以标准 `finish {kind:"error"|"aborted", failure}` 上报，不伪装成助手正文。
- **规划中／未实现**：多模态能力的真实宿主复测、自动续跑、DSML、CLI。多模型目录与按通道档位的自动模型已实现（离线单测 + 构建覆盖）；`dm-auto-model/mm` 的图片输入声明来自桌面目录的 `modalities`，与其它模型一样尚未在真实宿主复测。这些未复测能力不宣称已验证。

| 文件 | 作用 |
| --- | --- |
| `LICENSE` | 本项目 MIT 全文（`Copyright (c) 2026 dannio`） |
| `THIRD_PARTY_NOTICES.md` | 8 个参考项目（5 项概念溯源链 + 3 项实现参照）、许可证与 Apache-2.0 第 4 条单独履行说明 |
| `README.md` / `README.en.md` | 中英双语项目说明与两类致谢（同等完整） |
| `RELEASING.md` | 发布流程，「核对溯源与致谢」为强制阻断步骤 |
| `docs/DESIGN.md` | 设计事实、脱敏实测数据、§5.3 源文件头标注规范与逐文件归属表 |
| `package.json` / `tsconfig.json` / `tsdown.config.ts` / `vitest.config.ts` | 依赖、类型检查、构建与测试配置 |
| `cordis.patch.yml` | 宿主 bundle 的最小 insert 装配 |
| `src/` | 插件实现：宿主入口、provider、账号池换票、浏览器登录、目录、上下文预算、设置存储、client 装配、模型卡片、文案、积分查询与签到抽奖 |
| `tests/` | 216 个用例：积分快照缓存读写、坏条目丢弃与旧小数条目归一、账号池增删改与调度、Cookie 校验去重、设置文件闭合白名单与 0600、浏览器登录流程、provider 云端协议（思考/输出分离、tools 往返、分片 tool_calls、usage/finish/abort、错误载荷透传）、七条宿主路由与护栏、积分余额/流水/签到/抽奖各分支（含取整与开页主动重查）、签到与抽奖独立防重复与每日调度（含独立自动抽奖调度）、登录竞态不污染 token 缓存、缓存目录首刻可见、客户端运行时 inject、探针静态契约、自动模型折叠与按通道档位（目录折叠成两条目、只在多模态条目声明图片输入、任一子 id 启用即条目启用、六条真实 id 不外泄、两通道档位独立存取与旧 `{track,level}` 兼容、档位面板按通道分行且单档通道不画按钮） |
| `scripts/probe-*.mjs` | 4 个只读探针（不打印 token、不刷新凭据、不写入） |
| `.gitignore` | 忽略 `node_modules`、`lib/`、凭据与日志 |

## 实现概览

- **连接内核**：`src/provider.ts` 以 `@deepseek-ai/dsh-llm` 的 `LlmAdapter` 子类把系统/用户/助手/工具结果消息与 `tools` 声明 POST 到 `<CLOUD_GATEWAY_BASE_URL>/chat/completions` 并解析 SSE；请求恒带 `Authorization: Bearer <token>`、`X-Dumate-Client-Type: web`、`X-Dumate-Account-Id: global`。`src/index.ts` 用 `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 注册 provider，模型目录来自桌面配置。早期 `createProvider(...) + openAICompletionsApi()` 方案已放弃。
- **账号池**：`src/web-session.ts` 按账号维护 token 运行时（缓存提前 5 分钟刷新、并发共享 inflight、401 清缓存、双域容灾、用户信息读取）；`src/index.ts` 持有账号列表与调度（手动 = 固定活跃账号，自动 = 轮询），`cloudTicket()` 选号取票交给 adapter，401 时 `invalidateAccount()` 只清对应账号。
- **登录流程**：`src/login-service.ts` 用 `playwright-core` 复用系统浏览器（Edge / Chrome / 环境变量 `DUMATE_BROWSER_PATH`），每次登录用全新临时 profile，打开百度账号登录页并在登录完成后抓取 `BDUSS` + `bce-long-term-sessionid`；无显示环境返回 `no-display`。
- **凭据与隐私**：Cookie 只存在于账号池设置文件（mode 0600）与进程内存之间，任何公开响应都不回显；状态页只投影 `uid` / `nickname` / 状态 / 活跃标记。token 全程内存、不落盘。
- **保存与连接**：设置文件采用闭合白名单（`enabledModelIds` / `contextBudgets` / `autoLevels` / `accountRefreshSeconds` / `accounts` / `scheduleMode` / `activeAccountId`），`SAVE_ROUTE` 与 `CONNECT_ROUTE` 均用局部合并写入；账号增删、启停、选号、调度都走 `CONNECT_ROUTE`，写操作要求回环 Host/Origin 与 `x-dsh-dumate-write` 专用头。宿主入口 `settingsNs` 固定为独立的 `CORDIS_ROW_ID = dsh-connect-dumate`。
- **设置页 tab 化**：卡片按「账号 / 模型 / 能力 / 诊断」四个 `role=tab` 面板组织。账号 tab = 账号池列表 +「添加账号」+ Cookie 回退输入 + 调度配置；模型 tab = 目录中的模型 与本地上下文预算；能力 tab = 账号刷新频率；诊断 tab 只读展示云端连接、基址、模型数与检测状态。
- **模型管理卡片**：模型目录来自桌面配置，自动模型的两个通道条目排在列表最前；`src/context-budget.ts` 规则不变——最大上下文 ≤ 200K 时固定使用最大值；> 200K 时默认 200K、可切到模型最大值；上限未知则不显示预算控件。自动档位面板按通道分行，单档通道只提示「该通道只有一个档位」，不画无效档位按钮。
- **溯源随包**：`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/DESIGN.md` 均在 `package.json` 的 `files` 白名单中；`npm pack --dry-run --json` 实测条目随包。

## 安装与构建

- 环境：Node `^22.19.0 || >=24.0.0`（本机实测 v26.13.0）；**DSH `^0.3.0-rc.1`**（`engines.dsh`，peer `>=0.3.0-rc.1 <0.4.0-0`，本机实测 0.3.0-rc.1）；宿主侧由 DSH 提供 peer 依赖。
- 本地开发：`pnpm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`。仓库使用 pnpm 管理（`pnpm-lock.yaml` 已跟踪），安装依赖用 `pnpm install --frozen-lockfile`。
- `npm run build` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`；`lib/` 被 `.gitignore` 忽略但被 `files` 收录。
- 按用户要求**只打包到工程目录**，不写宿主 / profile 目录，由用户自行安装；`1.0.0` 的 DSH 0.3.0 兼容由 0.3.0-rc.1 依赖下的 typecheck、216 个单测与构建覆盖，真实宿主装配仍未复测，安装后按「使用」一节复核。

## 配置

| 配置项 | 含义 | 状态 |
| --- | --- | --- |
| `accounts` | 云端账号池数组（`id` / `cookie` / `enabled` / `uid` / `nickname` / `lastUsedAt` / `lastError` / `createdAt`）；Cookie 明文写入 `~/.dsh/dsh-connect-dumate.settings.json`（mode 0600，≤50 条，单条 ≤65536 字符，按 BDUSS 尾 6 位去重）；公开响应只含脱敏投影 | 已实现（0.3.0） |
| `scheduleMode` | 调度模式：`manual`（固定活跃账号）/ `auto`（从活跃账号起轮询可用账号）；设置页配置项 | 已实现（0.3.0） |
| `activeAccountId` | 手动模式的活跃账号 id；缺省取首个可用账号 | 已实现（0.3.0） |
| `enabledModelIds` | 模型启用清单，由卡片显式保存；仅展示已保存的勾选项；未配置或清单为空时不展示模型 | 已实现 |
| `contextBudgets` | 逐模型本地 DSH 上下文预算；只保存「模型最大值」档，缺省或 200K 档不存条目 | 已实现 |
| `autoLevels` | 自动模型两个通道各自的默认档位，形如 `{ text: "L0"\|"L1"\|"L2", mm: 同上 }`；缺省 `{text:"L0",mm:"L0"}`；旧版 `autoModel: {track,level}` 与 `autoModel` 键仍可读取，写盘一律用新键 | 已实现 |
| `accountRefreshSeconds` | 账号状态主动刷新间隔（秒）；下拉档位 `0`（关闭）/ `15` / `30` / `60` / `300`，缺省 `60`；`0` 关闭轮询后账号页仍可手动刷新 | 已实现 |
| `DUMATE_BROWSER_PATH` | 内置登录使用的浏览器可执行文件路径；缺省依次探测 Edge / Chrome，最后回退 `playwright-core` 自带 Chromium | 已实现（0.3.0） |
| `connection` / `source` / `accounts` / `login` | `STATUS` / `CATALOG` 的公开快照字段：`connection` 为 `{mode:"cloud",baseUrl,configured,accountCount,activeAccountId}`，`accounts` 为账号公开投影数组，`login` 为登录流程状态（idle/running/success/failed） | 已实现（0.3.0） |
| `autoCheckIn` | 账号级配置项：是否对该账号启用每日自动签到（仅签到，不含抽奖），默认关闭；仅宿主运行时且账号启用时执行，按北京时间每天一次 | 已实现（0.3.1） |
| `autoDraw` | 账号级配置项：是否对该账号启用每日自动抽奖，默认关闭；独立于自动签到调度，仅宿主运行时且账号启用时执行，按北京时间每天一次，复用抽奖流程的当日防重复 | 已实现（0.3.5） |
| `lastDraw` / 积分路由 | 账号公开投影的 `lastDraw` 为最近抽奖结果（积分数量 / 非积分奖品 / 跳过 / 未确认 / 需登录 / 状态不可用）；`POINTS_ROUTE` 按账号查询官方余额与近 30 日流水（发放、消耗各取最新一页，最多各 50 条）；`DRAW_ROUTE` 独立触发抽奖，与签到路由 `CONNECT_ROUTE` 的 `checkInNow` 完全分离 | 已实现（0.3.1） |
| 思考 / 输出分离与工具调用 | `reasoning_content` → `reasoning`、`content` → `text`，转发 `tools` 与 `tool_calls` 往返，分片合并为 SDK `tool-call`，按 `finish_reason` 映射终止原因 | 已实现（未真实宿主复测） |
| 错误不以对话呈现 | 缺账号 / token 失效 / 上游 HTTP 错误（含 401/429 的 message/code/Retry-After）以标准 `finish error` / `aborted` 上报，不生成助手正文块 | 已实现（未真实宿主复测） |

## 使用

装入插件 → 打开「设置 → 模型 → DuMate → 更多设置」→ 账号 tab 点「添加账号」→ 在浏览器弹窗完成百度账号登录 → 插件自动抓取 Cookie 入池并显示昵称 → 选择「手动选号 / 自动轮询」并指定活跃账号 → 保存。DSH 模型选择器出现 DuMate 分组，选择已启用的模型开始对话；首次推理由云端验证 token。账号 tab 可停用 / 删除账号；自动轮询间隔在能力 tab 调整（默认 60 秒，可选关闭/15/30/60/300 秒）。诊断 tab 查看只读云端连接状态。**`1.0.0` 尚未在真实宿主复测**：账号池、换票与云端流式由离线单测覆盖，真实登录弹窗与真实会话仍待安装后复核；不写宿主目录，也不发起真实 chat completion。

## 只读探针（已实现）

| 脚本 | 取证内容 |
| --- | --- |
| `scripts/probe-models.mjs` | 历史上游目录形态：28 个模型 / 16 个 `cli`、credits 倍率、reasoning 档位、多模态标记、上下文与输出上限 |
| `scripts/probe-credits.mjs` | 积分余额与倍率的脱敏聚合形态；不固化历史数值 |
| `scripts/probe-account.mjs` | 本机凭据的可达性核对（`uin` / 昵称以 `<uin>` / `<nickname>` 占位）；不记录点数 |
| `scripts/probe-local-endpoint.mjs` | 本机 DuMate 回环端点 / 版本形态的只读可达性核对（第 4 项用户实证结论仍待补充，见 `docs/DESIGN.md` §4） |

共同契约：**只发 GET**、**不打印 token 或凭据**、**不调用刷新凭据接口**、**不写任何文件**、**输出统一脱敏**。仅用 Node 内置 `fetch`；基址由环境变量给出，未设置则空跑退出。`tests/probes.test.ts` 静态复核这些契约。

## 实测数据（脱敏）

- 用户早先提供的上游 `/v3/config` 形态返回 **200、28 个模型**，其中 **16 个 `cli` 模型**；字段含 credits 倍率、上下文/输出上限、reasoning 档位与多模态标记。**该数值属历史取证**，不是当前目录计数。
- DuMate 登录走百度账号体系（`login.bce.baidu.com` 短信 / 账号 / 扫码 + 子用户），身份托管于 `BDUSS` 与 `console.bce.baidu.com` 会话 Cookie；用户信息接口 `GET /api/dumate/user/info` 返回 `{uid,nickname}`。
- 未登录时 `www.dumate.cn/api/dumate/app/token/get` 与 `/api/dumate/user/info` 均 401 `{"code":10001,"message":"登录已经过期"}`（Chrome 实测）。完整记录见 `docs/DESIGN.md` §4。

## 工作原理

`src/index.ts`（宿主注册、六条回环路由、账号池装配、登录流程、调度、`cloudTicket` 选号取票、settingsNs 固定为独立行 id）→ `src/provider.ts`（`LlmAdapter` 子类、思考/输出分离、工具调用与 SSE、401 失效单账号）→ `src/web-session.ts`（按账号换票 / 用户信息 / 公开投影，双域容灾）→ `src/login-service.ts`（playwright-core 弹窗登录、抓取 BDUSS + 会话 Cookie）→ `src/settings-store.ts`（七字段闭合白名单 + 原子写 0600 + 账号去重）→ `src/catalog.ts`（上游字段解析 + 预算换算）→ `src/context-budget.ts`（200K 规则）→ `src/connection.ts`（回环护栏）；浏览器侧 `src/client.ts`（`inject = ["slots", "locale"]`，locale / keyed 插槽 / settings.models.footer 装配）→ `src/model-card.tsx`（账号/模型/能力/诊断四 tab，404/503 退避重试）→ `src/card-state.ts`（草稿/预算/显式保存状态机）。`src/credentials.ts` 与 `src/native-modality.ts` 分别负责脱敏与「待核实」口径。所有源文件按 `docs/DESIGN.md` §5.3 带三字段头。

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
│   ├── web-session.ts      login-service.ts   settings-store.ts
│   ├── card-state.ts       contract.ts        context-budget.ts
│   ├── locale.ts           client.ts          connection.ts
│   ├── model-card.tsx      credentials.ts     native-modality.ts
│   ├── model-style.ts      points-api.ts
│   ├── points-service.ts
├── tests/                  18 个 *.test.ts
├── scripts/                probe-models.mjs / probe-credits.mjs
│                           probe-account.mjs / probe-local-endpoint.mjs
├── lib/                    构建产物（被 .gitignore 忽略）
└── .gitignore
```

## 致谢

本项目站在以下开源工作之上。按借鉴性质分为两类，并补列实现参照；完整清单与许可证义务见 `THIRD_PARTY_NOTICES.md`，英文版同等完整。

### 连接内核的参照

- **`dsh-dumate-connect`**（MIT，Copyright (c) Corrine Hu）—— DuMate 桌面端接入 DSH 的连接内核、本机凭据与 provider 注册思路。该仓库未公开／链接未核实（实测 404），故不引用未核实 URL。
- **`dumate2api`**（MIT，Copyright (c) 2026 dumate2api contributors）—— https://github.com/wearetheone777/dumate2api ：DuMate 后端到 OpenAI / Anthropic / Google 三协议网关的端点形态；`0.3.0` 的云端换票、浏览器登录抓 Cookie、账号 Cookie 落盘分别参考其 `src/web-pool.js`、`src/login-browser.js`、`src/accounts.js`（`db5c434`）；`0.3.1` 的积分余额/流水/签到接口参考其 `src/dumate-web.js`（`db5c434`）。
- **`corrinehu/dsh-workbuddy-connect`**（MIT，Copyright (c) 2026 Corrine Hu）—— 用户指定的连接内核实现参照；仓库未公开／链接未核实（实测 404），不编造 URL。
- 三者共同决定了「连接内核」这一侧的取证范围：云端推理网关、token 换发协议、浏览器登录与凭据只读。

### 插件外观与结构的基准

- **`dsh-connect-trae`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-trae ：插件目录骨架、宿主注册流程、模型管理卡片、双语 README 与发布文档的组织方式。
- **`dsh-subagent-default-model`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-subagent-default-model ：子代理默认模型设置与模型元数据呈现的参照。
- **`dingminhua/dsh-connect-workbuddy`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-workbuddy ：用户指定的插件外观基准；逐模型 `contextBudgets`、`effectiveContextBudget` 的 `Math.min` 夹取、404/503 退避重试与 `fieldset` radio 布局亦参照其已安装版本；其 `THIRD_PARTY_NOTICES.md` 把 `dsh-connect-trae` 列为外观基准，故「trae 表现形式」通过该链对齐。
- **`dsh-connect-doubao`**（MIT，Copyright (c) 2026 Wahwayhale）—— https://github.com/Wahwayhale/dsh-connect-doubao ：回环路由护栏与插件自有设置文件写法的旁证；因源文件头已引用，一并如实登记。
- 四者共同决定了插件「长什么样、怎么摆」：client 装配、卡片字段与本地预算控件、配置分层、文档骨架。

### 说明

- **`dsh-codex-connect`**（Apache License 2.0）—— https://github.com/franksong2702/dsh-codex-connect ：经 `dsh-dumate-connect` **间接转引**其 DSH 插件结构与 provider 注册思路，是唯一非 MIT 参考项。本项目未复制或修改其源码，仍按 Apache-2.0 第 4 条在 `THIRD_PARTY_NOTICES.md` 第三节单独履行：保留声明、NOTICE 说明、声明未修改、专利与商标不减损。
- 致谢是溯源事实，不是背书；本项目不打包以上任何项目的源码或二进制。

## 第三方开源依赖

- 运行时：`playwright-core`（`src/login-service.ts` 内置登录，依赖随 npm 包安装）、`@deepseek-ai/dsh-llm`、`@deepseek-ai/schemastery`（`src/index.ts` / `src/provider.ts` 实际 import）、`react` 19（`src/model-card.tsx`）；另声明 `@deepseek-ai/cordis`、`@deepseek-ai/dsh-host-webserver`（optional）、`@deepseek-ai/dsh-llm-pi-ai`、`@earendil-works/pi-ai` 为宿主 peer。
- 开发/构建：`typescript` 5.9.3、`tsdown` 0.22.2、`vitest` 4.1.8、`@types/node` 22.20.0、`@types/react` 19.3.3；typecheck/test 使用与 DSH 0.3.0 一致的精确版本：`@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-llm-pi-ai` / `@deepseek-ai/dsh-host-webserver` 0.3.0-rc.1、`@deepseek-ai/cordis` 4.2.0、`@deepseek-ai/schemastery` 3.20.0、`@earendil-works/pi-ai` 1.9.0、`react` 19.3.1。
- 4 个探针只用 Node 内置模块，无第三方依赖。各依赖的许可证随其自身 npm 包携带；参考项目与许可证统一见 `THIRD_PARTY_NOTICES.md`。

## 许可证

本项目以 **MIT License** 发布，`Copyright (c) 2026 dannio`，全文见 `LICENSE`。
第三方参考项目的许可证与 Apache-2.0 第 4 条声明义务见 `THIRD_PARTY_NOTICES.md`；两者均随包分发。
