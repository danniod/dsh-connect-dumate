# 设计事实与边界（DESIGN）

> 状态：`1.0.0` 适配 DSH 0.3.0（`engines.dsh ^0.3.0-rc.1`、peer `>=0.3.0-rc.1 <0.4.0-0`、React 19，并移除 DSH 0.3.0 已废弃的 `@deepseek-ai/dsh-client-ui-settings-plugins` 注入）；`0.3.5` 云端账号池单模式 + 积分/签到/抽奖（含积分落盘缓存与流水分 tab 检索）+ 自动模型两通道条目与按通道档位；`0.1.0`–`0.2.5` 的本机桌面端自动同步 / Web 直连 / 独立网关模式均已被 `0.3.0` 删除，仅保留其历史记录与本文件的既有实测证据；积分/签到/抽奖在 `0.3.1` 重新实现（按账号查询余额与流水、opt-in 自动签到、免费抽奖防重复）；`0.3.5` 增加与签到独立的 opt-in 每日自动抽奖调度；`0.3.6` 把积分余额与即将过期余额四舍五入到整数（落盘快照同口径），并在每次打开设置页时主动向宿主重查最新数据；同时把「刷新目录」改为「从 DuMate 刷新」，点击后由宿主重取云端实时模型目录；模型目录只来自云端网关，删除本机桌面 profile 检测（`src/desktop-catalog.ts`）；换票区分「登录态失效」与「暂时不可用」，失效时账号行提示重新登录并提供一键重登。签到与抽奖已彻底解耦：两条独立流程、两个独立持久化目录、两条独立路由与独立按钮；自动签到与自动抽奖是两条独立调度、互不调用，均逐账号 opt-in。真实宿主实测已在 `1.0.0` 通过（安装与使用流程见根 README「插件使用说明」），如实记录；`1.0.0` 的 DSH 0.3.0 兼容由 0.3.0-rc.1 依赖下的 typecheck、`1.0.2` 的 238 个离线单测、tsdown 构建与 `npm pack` 清单覆盖。`1.0.2` 把多模态通道的档位从「只公布 L0」放开为与文本一致的三档（`autoLevelsOf("mm")` 返回 `L0`/`L1`/`L2`，`resolveModel` 不再对单档短路抑制 `efforts`，默认仍为 `L0`），因此宿主在模型选择器与设置卡片对 `dm-auto-model/mm` 也渲染推理等级行。

## 1. 目标

`0.3.0` 起，插件只做一件事：**用云端账号池把 DuMate 云端模型接入 DSH**，不依赖本机 DuMate 桌面端、不提供独立网关配置。用户登录凭据（Cookie）托管在插件自有设置文件中，登录流程内置（playwright-core 弹浏览器窗口），模型调用直接请求云端推理网关。

## 2. 云端账号池模型

- 账号：`CloudAccount{id,cookie,enabled,uid?,nickname?,lastUsedAt?,lastError?,createdAt}`，公开投影 `CloudAccountPublic{id,enabled,uid,nickname,lastUsedAt,lastError,active,configured}` 不含 cookie。
- 凭据：Cookie 明文落盘 `~/.dsh/dsh-connect-dumate.settings.json`（mode 0600，≤50 条、单条 ≤65536 字符、按 BDUSS 尾 6 位去重），与 dumate2api `data/web-accounts.json` 同口径。
- 换票：`GET {host}/api/dumate/app/token/get` 带 Cookie 换模型 token（`{result:{token,expired_at}}`），提前 5 分钟刷新、并发去重、401 清缓存，双域容灾 `dumate.baidu.com` / `console.bce.baidu.com`（旧域 `www.dumate.cn` 已 301 到 `dumate.baidu.com`，且对部分积分接口只回空 body，故不再作为首选）。
- 用户信息：`GET {host}/api/dumate/user/info` 返回 `{uid,nickname}`（映射 `uid||userId`、`nickname||displayName||name`）。
- 调度：`scheduleMode = "manual" | "auto"`；手动固定 `activeAccountId`（缺省首个可用），自动从活跃账号起轮询。
- 目录：**唯一来源是云端网关** `GET https://dumate-svc.baidu.com/gateway/apis/v1/models`（本机实测 58 条，含 `limit.input/output`、`modalities.input`、`thinking.mode`），用账号池换到的模型 token 鉴权；插件不检测本机 DuMate 桌面应用、不读其 `opencode.json`（`src/desktop-catalog.ts` 已删除）。启动、宿主发现与设置页「从 DuMate 刷新」（POST `CATALOG_ROUTE`）都走同一条拉取路径，来源记为 `cloud`。只保留文本输出模型，并按 id 剔除 `embedding` / `rerank` / `ocr` / `routing` / `image` 等非对话条目（`dm-auto-model/*` 例外，折叠合成条目需要它）；取不到时保留上一次目录并回退 `model-text`。
- 自动模型：云端目录中的 `dm-auto-model/{text|mm}.{L0|L1|L2}` 六条真实模型折叠为两条合成条目 `dm-auto-model/text`（自动 · 文本）与 `dm-auto-model/mm`（自动 · 多模态）。通道在模型层选择，两个通道都公布云端真实存在的 `L0` / `L1` / `L2` 三档（显示名 Standard / Turbo / Ultra，后两档标注会员，默认 L0）——虽然多模态三档在目录字段上相同，用户已确认要能逐会话选档，故 `autoLevelsOf("mm")` 也返回三档，`resolveModel` 对两个通道都公布 efforts，宿主渲染推理等级行。档位选择经 `AutoModelChoice` 落在设置字段 `autoLevels`（两通道各记一份，`{text,mm}`），`stream()` 把 `dm-auto-model/{track}` 解析为上游真实 id `dm-auto-model/{track}.{level}`：优先取本轮 `reasoningEffort`（裸档位 id），否则取设置里的该通道档位。UI 侧表 `catalogWithAuto`、`autoGroup: AutoModelTrack | null`（旧 boolean 无法携带通道信息，故改为 track）。

## 3. 连接内核

- `src/provider.ts`：`LlmAdapter` 子类。`cloudTicket()` 返回 `{accountId,token}` 或 null；无可用账号 → `NOT_CONFIGURED`；只允许当前目录中的模型 ID；请求恒带 `Authorization: Bearer <token>`、`X-Dumate-Client-Type: web`、`X-Dumate-Account-Id: global`；401 → `invalidateAccount(accountId)` + `WEB_TOKEN_INVALID`；SSE 解析与 `ChunkProjector` 保留（思考/输出分离、分片 tool_calls 合并、usage 先于 finish、上游 error 载荷原样透传）。
- `src/web-session.ts`：`createCloudTokenPool(fetchImpl)` 返回 `{getTokenForAccount,exchangeToken,invalidate,readUserInfo,toPublic}`；`REFRESH_SKEW_MS=300000`、`TIMEOUT_MS=15000`、`FALLBACK_TTL_MS=3000000`。`exchangeToken` 把结果分为 `ok` / `session-expired` / `unavailable`：任一域名明确 401/403 才算登录态失效，两个域名都不可达或异常只算暂时不可用（避免让用户白跑一次登录）。失效时宿主把账号标记为 `lastError="session-expired"`，卡片显示「登录状态已失效」并给出「重新登录」按钮；对话请求遇到失效以 `SESSION_EXPIRED` 结束（不再误报 `NOT_CONFIGURED`）。
- `src/login-service.ts`：`createLoginManager({loginProvider?,onCookie?,onError?,onDone?})` 单飞 `start()`；`createPlaywrightLoginProvider({browserPath?})` 复用系统浏览器（Edge / Chrome / `DUMATE_BROWSER_PATH`），临时 profile，`LOGIN_URL=`login.bce.baidu.com?redirect=console.bce.baidu.com``，1500ms 轮询抓 `BDUSS` + `bce-long-term-sessionid` 双 cookie，`LOGIN_TIMEOUT_MS=900000`；`hasDisplay()` darwin/win32 恒 true，无显示返回 `no-display`。
- `src/index.ts`：七条回环路由 `CATALOG_ROUTE / POINTS_ROUTE / STATUS_ROUTE / SAVE_ROUTE / CONNECT_ROUTE / DRAW_ROUTE / LOGIN_ROUTE`（登录路由 GET 轮询 + POST 启动；`DRAW_ROUTE` 独立触发抽奖）；`handleConnect` 分支 `addAccount / removeAccount / setActive / setSchedule / enableAccount / setAutoCheckIn / setAutoDraw / refreshPoints`（`refreshPoints` 按当前账号池并发重取余额与最近到期额后回公开投影）；`loginHandler` POST 启动浏览器登录、GET 轮询状态；`addAccountFromCookie` 校验（normaliseAccountCookie → bdussTail 去重 → MAX_ACCOUNTS=50 → readUserInfo 最多等 5s）；`refreshAccountInfo()` 串行预读 enabled 账号补昵称；`saveHandler` 只校验 `enabledModelIds / contextBudgets / autoLevels / accountRefreshSeconds`。
- `src/settings-store.ts`：闭合白名单七字段（`enabledModelIds / contextBudgets / autoLevels / accountRefreshSeconds / accounts / scheduleMode / activeAccountId`），原子写 tmp + rename + 读回，mode 0600；`MAX_ACCOUNTS=50`。
- 护栏：`src/index.ts` 的 `guard()` 保留回环 Host/Origin + `sec-fetch-site` 校验与写头 `x-dsh-dumate-write`；`src/connection.ts` 提供 `LOOPBACK_HOSTS`。

## 4. 实测记录（脱敏）

| # | 项目 | 结果 | 取证方式 |
| --- | --- | --- | --- |
| 1 | 登录方式 | DuMate 登录走百度账号体系：`login.bce.baidu.com` 短信 / 账号 / 扫码 + 子用户；身份托管于 `BDUSS` 与 `console.bce.baidu.com` 会话 Cookie | Chrome 实测 + dumate2api `src/login-browser.js`（db5c434）对照 |
| 2 | 用户信息 | `GET /api/dumate/user/info` 返回 `{uid,nickname}`；未登录 401 `{"code":10001,"message":"登录已经过期"}` | Chrome 实测（dumate.baidu.com，未登录态，2026-12-13 复验） |
| 3 | token 换发 | `GET /api/dumate/app/token/get` 带 Cookie 返回 `{result:{token,expired_at}}`，约 1 小时有效；未登录 401 同上 | dumate2api `src/web-pool.js` + Chrome 实测 |
| 4 | 云端推理网关 | `POST https://dumate-svc.baidu.com/gateway/apis/v1/chat/completions`，头 `Authorization: Bearer <token>` + `X-Dumate-Client-Type: web` + `X-Dumate-Account-Id: global`，流式/非流式皆可 | dumate2api `src/web-pool.js` |
| 5 | 历史目录 | 用户早先提供的 `/v3/config` 返回 200、28 个模型（16 个 `cli`）；**历史取证**，不是当前目录计数 | 只读探针 + 历史记录 |
| 7 | 云端实时目录 | `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` 带 `Authorization: Bearer <token>` 返回 200、`{object,data}`、**58 条**；逐条含 `limit{input,output}`、`modalities{input,output,tool_result}`、`thinking{mode,levels?,default_effort?}`，无 name / 倍率字段；按非对话用途过滤后剩 35 条 | 本机实测（当前账号，2026-12-12） |
| 6 | 本机回环端点 | **待补充实证**——用户说明在「并证实」处被截断；本文不推断补齐 | 探针预留 |

> 脱敏口径：只保留可复核的聚合数字与字段形态；不记录原始 `uin`、昵称、token、请求头值、Cookie 内容。
> 数字口径：28 / 16 是历史实测值；`model-text` 是 云端目录不可用时的默认模型。

## 5. 源文件头标注规范

### 5.1 为什么

「参考了谁／参考了什么／改动了什么」必须在代码里就地可查。溯源链有一处 Apache-2.0 的间接转引，任何文件级借鉴都要落到具体改动，才能履行 `THIRD_PARTY_NOTICES.md` §3 义务。

### 5.2 三字段格式

每个源文件文件头写一块三字段注释（**缺一不可**）：

```ts
/**
 * 参考了谁：dsh-dumate-connect（MIT, Corrine Hu）；dumate2api（MIT）
 * 参考了什么：本机回环代理的端点形态与上游模型目录字段
 * 改动了什么：改为只读发现端口、不刷新凭据，并把 credits / reasoning / 多模态字段完整保留
 */
```

规则：参考了谁写项目名 + 许可证 + 版权人；参考了什么写具体机制/接口/字段名；改动了什么写实质差异；原创文件前两项写「无第三方参考实现」；新增/修改源文件必须同步更新 §5.3 归属表。适用范围：`src/`、`tests/`、`scripts/`、`tsdown.config.ts`、`vitest.config.ts`、`cordis.patch.yml`；YAML 用 `#` 注释。

### 5.3 逐文件归属表

> 下表与磁盘一致；「规划中／未实现」只用于尚未具备的能力。

| 文件 | 参考了谁 | 参考了什么 | 改动了什么 | 状态 |
| --- | --- | --- | --- | --- |
| `src/index.ts` | `corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu）；`dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）；`dsh-connect-doubao`（MIT, Wahwayhale）旁证 | 宿主入口注册/释放链与 `ctx.inject(["webServer"])` 路由装配；回环护栏；adapter handle 发布；逐模型 `contextBudgets` | 云端单模式装配：账号池增删/启停/选号/调度、`cloudTicket` 选号取票、`loginHandler` 启动/轮询浏览器登录、`statusExtras` 公开投影、七条路由（CATALOG / POINTS / STATUS / SAVE / CONNECT / DRAW / LOGIN）、写头护栏；删除本机自动同步 / rewards / gateway / web token 分支 | 已落地 |
| `src/provider.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | `chat/completions` 流式调用；`LlmAdapter` / `StreamChunk` / `FinishReason` 协议 | 云端单模式：`cloudTicket` 取票、恒云端网关与三头、401 单账号失效、思考/输出分离、分片 tool_calls、错误以标准 finish error/aborted 上报并透传上游载荷 | 已落地 |
| `src/web-session.ts` | `dumate2api`（MIT）`src/web-pool.js` @ db5c434 | token/get 换票协议、提前 5 分钟刷新、并发共享 inflight、401 清缓存、双域容灾、user/info | 只保留按账号取票/用户信息/公开投影；不移植惩罚/冷却/熔断；Cookie 与 token 只在内存与设置文件之间传递，公开响应不回显；超时 15s；`exchangeToken` 区分登录态失效与暂时不可用 | 已落地 |
| `src/login-service.ts` | `dumate2api`（MIT）`src/login-browser.js` @ db5c434 | `LOGIN_URL` 组装、目标域 console.bce.baidu.com、先导航 SETTLE_URLS 再收 Cookie、BDUSS + 会话双 cookie、playwright-core 复用系统浏览器、1500ms 轮询 | 只实现「弹独立浏览器窗口登录 → 自动抓 Cookie → 内存回调」；不移植多平台候选完整探测；Cookie 只进账号池（设置文件 0600），本模块不落盘、不打印、不回显 | 已落地 |
| `src/settings-store.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing）；`dsh-connect-doubao`（MIT, Wahwayhale）旁证；dumate2api `src/accounts.js` 落盘口径 | 插件自有设置文件原子写与读回；明文 Cookie 落盘 mode 0600、BDUSS 尾 6 位去重 | 七字段闭合白名单（含 `autoLevels / accounts / scheduleMode / activeAccountId`）；`normaliseAccounts` 坏条目跳过、去重、≤50 条；`commit` 原子写 0600 无尾换行；路径可注入 | 已落地 |
| `src/contract.ts` | 无第三方参考实现 | 无 | 云端契约：`LOGIN_ROUTE` / `POINTS_ROUTE`、`CLOUD_GATEWAY_BASE_URL`、`CLOUD_MODEL`、`CloudAccount` / `CloudLoginState` / `CloudConnectionSnapshot` / `DrawResult` 类型（`consoleCookieVerified` / `autoCheckIn` / `autoDraw` / `lastDraw`）与 83 个文案键（0.3.1 积分签到 21 键） | 已落地 |
| `src/model-entry.tsx` | 无第三方参考实现 | 模型页插槽 | 设置弹窗与 dialog 懒加载；样式迁至 `src/model-style.ts`；每次打开弹窗递增 `openRevision`，卡片据此主动重查积分 | 已落地 |
| `src/model-style.ts` | 无第三方参考实现 | 无（CSS 变量沿用 DSH 设计系统 `dsw-alias-*`） | 把 `src/model-entry.tsx` 内联样式抽为 `modelStyle` 字符串常量，补齐 tab 分区、账号表格、窄屏容器查询与响应式布局 | 已落地 |
| `src/chip-state.ts` | 无第三方参考实现 | `src/model-card.tsx` 的账号公开投影口径；宿主 `@deepseek-ai/dsh-client-ui-model-selection` 的 `ModelDirectoryState.current` 快照形状 | 输入框积分徽标的纯逻辑层：`dumateSelected` 判定当前会话是否选中 DuMate 模型、`readPool` 把 STATUS / CONNECT 回执解析成账号池、`activeAccountOf` 按「active 标记 → activeAccountId」兜底、`balanceText` / `poolRows` 的展示口径；不含 React、DOM 与网络 | 已落地 |
| `src/points-chip.tsx` | 无第三方参考实现 | `src/model-entry.tsx` 的 dialog + `openRevision` 懒加载写法；`src/model-card.tsx` 的 `expiringLabel` 与「CONNECT 回执只合并账号投影」口径 | 挂在 `conversation.input.right`：选中 DuMate 时渲染「DuMate · 余额」胶囊（`CHIP_BRAND` + `CHIP_SEPARATOR` + 余额），挂载即只读 `STATUS_ROUTE` 取一次账号池，点开小窗先读 STATUS 再 POST `CONNECT_ROUTE` 刷新余额（同一 ticket 防竞态），账号池用 `popover="manual"` 贴徽标正上方 8px、左对齐并夹在视口内，点空白/点徽标/Esc 关闭，小窗右上角齿轮先关小窗再打开插件设置弹窗并递增 `openRevision`；根元素自带 `modelStyle` 样式表 | 已落地 |
| `src/points-api.ts` | `dumate2api`（MIT, dumate2api contributors） | `db5c434` 的 `src/dumate-web.js` 中积分余额/流水/签到接口路径与请求头口径 | 实现余额与近 30 日流水只读查询、逐账号签到；余额/流水按 `dumate.baidu.com` → `console.bce.baidu.com` 顺序换域重试（旧域对 `quota_overview`/`records/usage` 只回 200+空 body，空 body 不得当作余额为零）；抽奖协议沿用本项目 `32143c2:src/console-upstream.ts` 的 `console.bce.baidu.com` growth-plan/draw，先查剩余次数再抽、写占位防重、北京时间每日一次；Cookie 不回显 | 已落地 |
| `src/points-service.ts` | 无第三方参考实现 | 无（原子写与 mode 0600 沿用 `src/settings-store.ts`） | 签到与抽奖两条独立流程：`createCheckInFlow` 只做签到（wx 占位防并发、每日一次），`createDrawFlow` 只管抽奖（按 sha256(account.id) 分目录保存逐账号结果、`wx` 占位防并发与重复、过期记录清理）；两者目录互不读写；30 分钟 tick 的每日自动签到逐账号 opt-in 且不触发抽奖 | 已落地 |
| `src/points-cache.ts` | 无第三方参考实现 | 无（原子写与 mode 0600 沿用 `src/settings-store.ts`） | 积分余额/最近到期积分的派生缓存落盘为设置文件旁的 `.points.json`：逐条校验、坏条目丢弃、写入 0600 且不留临时文件，读取时把旧版本的小数条目归一到整数；避免按账号刷新频率反复重写含 Cookie 的设置文件 | 已落地 |
| `src/model-card.tsx` | `dingminhua/dsh-connect-workbuddy`、`dingminhua/dsh-connect-trae`（MIT, LaoDing） | 卡片刷新/勾选/显式保存与表格布局；tab 分区；404/503 退避重试 | 账号 tab = 账号池列表 + 添加账号（走登录流程）+ Cookie 回退 + 调度 radio + 活跃账号下拉；模型/能力/诊断 tab；删除本机/网关/Web 连接表单与 rewards 面板；积分余额与即将过期余额按 `roundPoints` 取整展示，`openRevision` 变化即向 `CONNECT_ROUTE` 发 `refreshPoints` 重查 | 已落地 |
| `src/locale.ts` | 无第三方参考实现 | 无 | 116 个中英文案键（0.3.1 为 83 键，0.3.3 新增 14 键：积分快照缓存、到期汇总、流水分 tab 与检索分页；0.3.4 新增 5 键 `autoModelTitle / autoHint / autoTrackText / autoTrackMm / autoVip` 及签到抽奖相关键，0.3.5 新增 1 键 `autoDraw`，0.3.6 新增 `refreshCatalogFailed / refreshCatalogNoAccount / refreshCatalogSessionExpired / sessionExpired / relogin / reloginRunning / diagSourceCloud / diagSourceFallback / diagSourceUpdated`；1.1.0 删除不再使用的 `autoFixedLevel`），与 `CardCopy` 一一对应 | 已落地 |
| `src/catalog.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | 上游模型目录字段 | 保留 `parseUpstreamConfig / toDiscoveredModels / summariseCatalog / autoGroupModels`；目录解析只剩 `parseCloudModels`（云端网关 `GET {gateway}/models` 的 `{object,data:[…]}` 形态）；`parsePersonalQuotaModels / parseLocalProviderConfig / parseLiveProvider` 随本机桌面检测一并删除 | 已落地 |
| `src/context-budget.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing） | `Math.min` 夹取与逐模型预算字典 | 档位收敛为「≤200K 固定最大值 / >200K 默认 200K 且只能切到模型最大值」，未知返回 null，宽松/严格两档校验 | 已落地 |
| `src/card-state.ts` | `dingminhua/dsh-connect-workbuddy`（MIT, LaoDing） | 404/503 解释为「宿主尚无此路由」并指数退避 | 「刷新只重建草稿、saved 永不被刷新改写」的纯状态机 + `classifyRouteReadiness / nextRetryDelay` | 已落地 |
| `src/connection.ts` | 无第三方参考实现 | 无 | `LOOPBACK_HOSTS` 与 `normaliseLoopbackBaseUrl`；后者仅测试引用，运行时用 `LOOPBACK_HOSTS` 做护栏 | 已落地 |
| `src/credentials.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`corrinehu/dsh-workbuddy-connect`（MIT, Corrine Hu） | 本机已登录会话的只读取证与诊断脱敏 | GET-only 路径闸门、不刷新/不写盘/不打印值；`uin` / 昵称占位；`desensitiseIdentity / assertReadOnlyPath` 仅测试引用，云端运行时不再 import | 已落地 |
| `src/native-modality.ts` | 无第三方参考实现 | 无 | 精确 id 核验表，默认空、未登记一律「待核实」；卡片不展示该列但口径保留 | 已落地 |
| `src/client.ts` | `dingminhua/dsh-connect-workbuddy`、`dingminhua/dsh-connect-trae`（MIT, LaoDing） | client 的 locale/slots/settings.models.footer 装配 | 只保留最小装配；`inject = ["slots", "locale"]`；独立 `CORDIS_ROW_ID`；1.0.1 起在 `conversation.input.right` 注册积分徽标，模型选择经 `ctx.get("modelDirectories").directoryFor(sessionId).store` 软读取，缺服务/形状不符时徽标只隐藏 | 已落地 |
| `tests/*.test.ts`（20 个） | 无第三方参考实现 | 无 | 238 个用例（1.0.1 新增 22 个：徽标纯逻辑 7、徽标组件 14、积分换域兜底 1）：积分徽标的 dumate 判定 / 账号池投影 / 余额与到期文案、隐藏分支零请求、挂载即取数与「挂载不发写请求」、小窗账号行、齿轮进入设置弹窗；积分快照缓存读写、坏条目丢弃与旧小数条目归一、账号池增删改与调度、Cookie 校验去重、设置文件闭合白名单与 0600、浏览器登录流程、provider 云端协议（SDK `BlockAssembler` 组装、tools 往返、分片 tool_calls、usage/finish/abort、错误载荷透传）、七条宿主路由与护栏、积分余额/流水/签到/抽奖各分支（含取整与开页主动重查）、`wx` 占位防重复与每日调度（签到/抽奖各自独立的自动调度）、登录竞态不污染 token 缓存、缓存目录首刻可见、客户端运行时 inject、探针静态契约 | 已落地 |
| `scripts/probe-*.mjs`（4 个） | `dumate2api`（MIT）间接佐证；`dsh-dumate-connect`（MIT, Corrine Hu） | 上游目录/积分/凭据/回环端点形态 | 只发 GET、不打印凭据、不写盘、输出脱敏 | 已落地 |
| `tsdown.config.ts` / `vitest.config.ts` | 无第三方参考实现 | 无 | node 入口产出 `lib/index.js` + dts、client 入口 CJS 包装；测试仅收集 `tests/**/*.test.ts` | 已落地 |
| `cordis.patch.yml` | `dsh-connect-trae`、`dsh-connect-workbuddy`（MIT, LaoDing） | 最小 `insert` 装配形态 | 只声明本项目独立 id / name（`CORDIS_ROW_ID`） | 已落地 |
| `package.json` / `tsconfig.json` | `dsh-connect-workbuddy`、`dsh-connect-doubao`（均为 MIT） | peer 范围、`engines.dsh`、`files` 白名单与 `dsh.bundle.patch` / `dsh.client.inject` 字段形态 | 改为本项目 deps（含 `playwright-core`）与路径；JSON 不支持注释，三字段由本表登记 | 已落地 |
| `LICENSE` / `THIRD_PARTY_NOTICES.md` / `README.md` / `README.en.md` / `RELEASING.md` / `docs/README.md` / `docs/README.en.md` / `docs/DESIGN.md` | 版式参照 `dsh-connect-workbuddy`（MIT, LaoDing）；概念链 5 项 | 五节式声明、两类致谢、Apache-2.0 §4 四项、发布核对条目、§5.3 三字段 | 内容按本项目 8 项参考与脱敏实测重写，版本沿革与实现说明独立成 `docs/README.md` / `docs/README.en.md`；版权 `Copyright (c) 2026 dannio` | 已落地 |

> 归属口径：原 5 项概念溯源链保持不变；`dsh-connect-workbuddy`、`corrinehu/dsh-workbuddy-connect`、`dsh-connect-doubao` 是实现参照，登记于 `THIRD_PARTY_NOTICES.md` §2。dumate2api 的 `src/login-browser.js` 与 `src/accounts.js` 在 `0.3.0` 被新增借鉴，`src/dumate-web.js` 在 `0.3.1` 被积分接口借鉴，均已登记在 `THIRD_PARTY_NOTICES.md` §2 与双语 README 致谢。

## 6. 风险与边界

1. **未核实链接**：`dsh-dumate-connect` 与 `corrinehu/dsh-workbuddy-connect` 仓库实测 404，任何文档不得给出猜测 URL。
2. **截断的实证**：本机回环端点第 4 项结论缺失，标「待补充实证」，不靠推断补齐。
3. **Cookie 明文落盘**：与 dumate2api 同口径（mode 0600），风险由设置文件权限与宿主 API 回显闸门承担；任何日志/文档/探针输出不得出现原始 Cookie、`uin`、昵称或 token。
4. **真实宿主实测**：`1.0.0` 已在真实 DSH 宿主安装并实测通过——真实宿主装配、浏览器登录弹窗、真实换票与真实会话均跑通，流程见根 README「插件使用说明」；typecheck、单测（1.0.0 为 216，1.0.1 与 1.0.2 为 238）、构建与 pack 清单是离线覆盖层。插件自身只写本机设置文件，不写宿主 / profile 目录。
5. **未实现不写成现状**：自动续跑、DSML、CLI 一律标「规划中／未实现」；云端账号池、浏览器登录、思考/输出分离与工具调用已实现并经真实宿主实测；多模型目录与按通道档位的自动模型已实现并由离线单测 + 构建覆盖；`dm-auto-model/mm` 的图片输入声明来自云端目录的 `modalities` 字段，随 `1.0.0` 装入选型可用，未单独构造多模态会话验证。
6. **Apache-2.0 边界**：本项目不复制、不修改 `dsh-codex-connect` 源码；若将来引入，先更新 `THIRD_PARTY_NOTICES.md` §3。
7. **playwright-core**：内置登录复用系统浏览器；无显示环境返回 `no-display` 。`playwright-core` 为 npm 依赖，其许可证随 npm 包携带。

## 7. 输入框积分徽标（1.0.1）

挂在 `conversation.input.right`：宿主 `InputBar` 先渲染这个 list 插槽，再渲染 `conversation.input.model`，所以徽标正好落在模型选择器左侧；list 行根是 `display:contents` 的 `div`，徽标自己的 `span.dm-chip` 直接参与工具栏 flex 行。

- **可见条件**：`ctx.get("modelDirectories").directoryFor(sessionId).store`（会话 `ModelDirectoryState`）里 `current.provider === DUMATE_PROVIDER`；服务未挂载、会话无绑定或形状不符时徽标返回 `null`（行根留空），不影响其它注册。
- **取数**：挂载即发一次只读 `GET STATUS_ROUTE`（`accept: application/json`、`cache: no-store`）；点开小窗先读 STATUS，再 `POST CONNECT_ROUTE`（`x-dsh-dumate-write: 1`、`{refreshPoints:true}`）刷新余额，回执只按账号投影合并，不整轮刷新（否则设置页草稿被清空）。挂载期不发写请求。
- **竞态**：挂载读取与点击刷新共用同一个递增 ticket，后发起的一轮让前一轮的落池与写请求失效。
- **小窗**：`popover="manual"`（不用 auto：auto 的 UA light dismiss 会在 pointerdown 收起面板，紧接着徽标自己的 click 又打开，按钮就不成其为开关）+ `position: fixed`；打开时读徽标 `getBoundingClientRect()`，把面板放在徽标正上方 8px、左对齐并夹在视口内（`left = Math.max(8, Math.min(chip.left, innerWidth - width - 8))`、`bottom = innerHeight - chip.top + 8`）。尺寸按内容收缩（`width: max-content`、最宽 `min(320px, 100vw - 16px)`、最高 `min(320px, 60dvh)`、内边距 10px/12px，账号行 6px 行距），内容只有标题、齿轮与账号行/空态；关闭走「面板内点击不关」「点面板外空白关」「点徽标自身关（并吃掉随后那次 click，避免关了又开）」「Esc 关」，监听只在打开期间挂到 document 捕获阶段，卸载时摘除。
- **样式**：徽标按宿主 `ModelSelect.module.css` 的 `.trigger` 对齐成 composer 同排控件——28px 高、`--dsw-radius-sm` 圆角、13/20 常规字重、透明底、`--dsw-alias-interactive-bg-hover` 悬停填充、`--dsw-focus-ring-color` 焦点环；品牌「DuMate」与分隔符「·」用 `--dsw-alias-label-caption` 常规字重（分隔符 `opacity: .6`），余额用 `--dsw-alias-label-secondary` + `tabular-nums`，小窗用 `--dsw-radius-md` / `--dsw-alias-border-l1` / `--dsw-elevation-prominent`。composer 工具栏从未挂载设置页样式表，徽标根元素自带 `<style>{modelStyle}</style>`，小窗与设置弹窗共用这一份。popover 的 UA 样式是 `inset: 0; margin: auto`，`.dm-chip-dialog[popover]{position: fixed; inset: auto; margin: 0}` 让位给脚本写入的 left/bottom；设置弹窗仍是原生 `dialog`，重复 `showModal` 会抛 `InvalidStateError`，统一走 `dialog.open` 判空。
- **齿轮**：第三方插件没有「打开 DSH 设置」的官方客户端 API（`openSettings` 只作为 `settings.launcher` 的 props 下发，`ctx.shortcuts` 不暴露 `invoke`），因此齿轮先关账号池小窗，再打开本插件自己的设置弹窗（复用 `DumateModelCard`，`openRevision` 递增触发一次积分重查）。这是 1.0.1 的定版决策：宿主若将来把 `openSettings` 下发到输入框插槽或暴露可调用的命令注册表，再把齿轮换成跳转 DSH 设置页即可（脚本侧模拟点击不做，脆弱且随宿主改版失效）。

> 实测范围：离线覆盖（typecheck + 238 单测 + 构建）之外，另在复刻页（真实 `.dm-chip-*` CSS + 宿主 token，Chromium）量得面板与徽标的间距 8px、水平左对齐且未越出视口，并验证了点面板内不收、点空白收、点徽标开关一次、Esc 收；尚未在真实 DSH 宿主里目视核对徽标位置与小窗排版。
