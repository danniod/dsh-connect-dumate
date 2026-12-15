# dsh-connect-dumate

> 让 DeepSeek Harness（DSH）通过**托管账号池**使用 **DuMate（百度搭子）** 云端模型。插件托管 DuMate 登录凭据、按账号向云端换发短期模型 token，并把对话直接流式请求到 DuMate 云端推理网关；不依赖本机 DuMate 桌面端，也不提供独立网关配置。当前版本 `1.0.0`，适配 DSH 0.3.0。

## 云端账号池

插件通过「账号池」托管 DuMate 登录凭据（Cookie），启动与模型调用时自动向云端换发短期模型 token，直接请求 DuMate 云端推理网关 `https://dumate-svc.baidu.com/gateway/apis/v1`。

- **添加账号**：账号页点「添加账号」→ 插件用 `playwright-core` 拉起系统浏览器并打开百度账号登录页（`login.bce.baidu.com`）→ 用户完成登录（短信 / 账号 / 扫码 / 子用户）→ 插件自动抓取 `BDUSS` 与会话 Cookie 存入账号池。浏览器登录需要图形界面。
- **凭据存储**：Cookie 明文写入 `~/.dsh/dsh-connect-dumate.settings.json`（mode 0600），与 dumate2api 的 `data/web-accounts.json` 同口径；任何公开响应、日志、状态页一律不回显 Cookie 值，UI 只显示账号昵称。
- **token 管理**：每个账号按需向 `dumate.baidu.com/api/dumate/app/token/get` 换发模型 token（提前 5 分钟刷新、并发去重、401 清缓存），双域容灾（`dumate.baidu.com` 与 `console.bce.baidu.com`）。
- **积分查询**：余额与流水同样按 `dumate.baidu.com` → `console.bce.baidu.com` 顺序换域重试；旧域 `www.dumate.cn` 对部分积分接口只回空 body，已不再使用。
- **调度模式**：设置页配置「手动选号 / 自动轮询」。手动模式固定使用活跃账号；自动模式从活跃账号起轮询可用账号。
- **模型目录**：只来自云端网关 `GET https://dumate-svc.baidu.com/gateway/apis/v1/models`（用账号池换到的模型 token 鉴权，本机实测 58 条），插件不再检测本机 DuMate 桌面应用、也不读其 `opencode.json`。宿主启动与每次重新发现模型时都会拉取；设置页「模型」tab 的**从 DuMate 刷新**按钮（POST `CATALOG_ROUTE`，带 `x-dsh-dumate-write` 头）强制重取。解析时按 id 剔除 `embedding` / `rerank` / `ocr` / `routing` / `image` 等非对话条目（`dm-auto-model/*` 例外，它需要用来折叠合成条目），只保留文本输出模型；取不到时保留上一次目录并回退 `model-text`，同时在设置页按原因如实提示（无可用账号 / 登录已失效 / 上游不可用）。目录不代表云端调用权限。
- **自动模型**：云端目录里的 `dm-auto-model/{text|mm}.{L0|L1|L2}` 六条真实模型折叠成两个可选条目——`dm-auto-model/text`（自动 · 文本）与 `dm-auto-model/mm`（自动 · 多模态）；通道选在模型层，两个条目都公布云端真实存在的三档 Standard / Turbo / Ultra（Turbo、Ultra 为会员档，默认 L0），可在会话里逐次切换推理等级，两个条目的档位分别记在设置里。

云端传输为独立实现，Cookie 管理与账号池落地在插件自有设置文件，与 dumate2api 不共享数据；参考来源见「致谢」。

### 积分与签到

在账号面板按账号查询官方余额和近 30 日流水（发放、消耗各取最新一页，最多各 50 条）。余额为 0 与余额未知分别显示；不根据余额差推算流水。自动签到与自动抽奖均默认关闭，需逐账号开启，只有宿主运行且账号启用时才会执行。

积分余额与「即将过期」余额一律四舍五入到整数展示（官方接口会返回小数，落盘快照同样只存整数）。每次打开设置页都会主动向宿主发起一次重查：宿主按当前账号池并发向官方接口取最新余额与最近到期额，再把刷新后的公开投影返回卡片；上游失败时保留上一次的落盘快照，不显示为未知、也不弹错误。

签到与抽奖已彻底解耦：每个账号各有独立的「立即签到」「立即抽奖」按钮，触发各自独立的后端路由与防重复记录；自动签到与自动抽奖各自独立调度、互不耦合，均默认关闭、需逐账号开启。账号面板按账号显示最近抽到的积分（包括 0），并区分跳过、非积分奖品和结果未确认。每个账号按北京时间每天最多抽一次，插件不会代领实物奖品。

- 抽奖需要登录：未抽奖。通过「添加账号」重新登录，再点「立即抽奖」。
- 暂时无法查询剩余次数：未抽奖。稍后点「立即抽奖」重试。
- 抽奖结果未确认（包括旧记录）：无法判断是否消耗了机会。当天不会自动重抽，可前往官方页面检查剩余次数。

## 定位与现状

本项目是一个 DSH 连接插件：把 DuMate 云端模型接入 DSH 的模型选择器；账号页维护云端账号池，模型卡片展示云端目录中的模型与本地上下文预算。

- **已实现**：云端账号池（浏览器登录、Cookie 落盘 0600、按账号换票、手动/自动调度）、按账号积分余额/流水与逐账号 opt-in 的签到与抽奖、云端模型目录与按通道档位的自动模型、provider 的思考/输出分离与工具调用、七条回环路由与写头护栏；`src/` 20 个源文件、`tests/` 20 个文件（238 个用例）、`tsdown` 构建与 `npm pack` 清单、4 个只读探针。
- **实测记录**：`1.0.0` 已在真实 DSH 宿主安装并实测通过——真实宿主装配、浏览器登录弹窗、真实换票与真实会话均按「插件使用说明」跑通；上文已实现项另有 typecheck、238 个离线单测、`tsdown` 构建与 `npm pack` 清单覆盖。
- **规划中／未实现**：自动续跑、DSML、CLI。未实现能力不宣称已验证。
- 版本沿革、兼容性矩阵、验证范围、实现概览、工作原理、脱敏实测与目录结构见 [`docs/README.md`](docs/README.md)。

| 文件 | 作用 |
| --- | --- |
| `LICENSE` | 本项目 MIT 全文（`Copyright (c) 2026 dannio`） |
| `THIRD_PARTY_NOTICES.md` | 8 个参考项目（5 项概念溯源链 + 3 项实现参照）、许可证与 Apache-2.0 第 4 条单独履行说明 |
| `README.md` / `README.en.md` | 面向安装与使用的双语项目说明：功能、配置、插件使用说明、贡献与致谢（同等完整） |
| `docs/README.md` / `docs/README.en.md` | 版本沿革与兼容性、验证边界、实现概览、工作原理、只读探针、脱敏实测与目录结构 |
| `docs/DESIGN.md` | 设计事实、脱敏实测记录、§5.3 源文件头标注规范与逐文件归属表 |
| `RELEASING.md` | 发布流程，「核对溯源与致谢」为强制阻断步骤 |
| `package.json` / `tsconfig.json` / `tsdown.config.ts` / `vitest.config.ts` | 依赖、类型检查、构建与测试配置 |
| `cordis.patch.yml` | 宿主 bundle 的最小 insert 装配 |
| `src/` | 插件实现：宿主入口、provider、账号池换票、浏览器登录、目录、上下文预算、设置存储、client 装配、模型卡片、文案、积分查询与签到抽奖 |
| `tests/` | 238 个用例（20 个文件），覆盖范围见 [`docs/README.md`](docs/README.md) §3 |
| `scripts/probe-*.mjs` | 4 个只读探针（不打印 token、不刷新凭据、不写入） |
| `.gitignore` | 忽略 `node_modules`、`lib/`、凭据与日志 |

## 安装与构建

- 环境：Node `^22.19.0 || >=24.0.0`（本机实测 v26.13.0）；**DSH `^0.3.0-rc.1`**（`engines.dsh`，peer `>=0.3.0-rc.1 <0.4.0-0`，本机实测 0.3.0-rc.1）；宿主侧由 DSH 提供 peer 依赖。完整兼容性矩阵见 [`docs/README.md`](docs/README.md) §1。
- 本地开发：`pnpm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`。仓库使用 pnpm 管理（`pnpm-lock.yaml` 已跟踪），安装依赖用 `pnpm install --frozen-lockfile`。
- `npm run build` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`；`lib/` 被 `.gitignore` 忽略但被 `files` 收录。
- 发布：`npm view dsh-connect-dumate version` 可核对已上架版本（当前 `1.0.0`）；用户侧直装见「插件使用说明」方式一。
- 已上架 npm（`dsh-connect-dumate@1.0.0`）；本地 `npm pack` 仍**只产到工程目录**，不写宿主 / profile 目录。真实宿主装配已在 `1.0.0` 实测通过，流程见「插件使用说明」。

## 配置

| 配置项 | 含义 | 状态 |
| --- | --- | --- |
| `accounts` | 云端账号池数组（`id` / `cookie` / `enabled` / `uid` / `nickname` / `lastUsedAt` / `lastError` / `createdAt`）；Cookie 明文写入 `~/.dsh/dsh-connect-dumate.settings.json`（mode 0600，≤50 条，单条 ≤65536 字符，按 BDUSS 尾 6 位去重）；公开响应只含脱敏投影 | 已实现 |
| `scheduleMode` | 调度模式：`manual`（固定活跃账号）/ `auto`（从活跃账号起轮询可用账号）；设置页配置项 | 已实现 |
| `activeAccountId` | 手动模式的活跃账号 id；缺省取首个可用账号 | 已实现 |
| `enabledModelIds` | 模型启用清单，由卡片显式保存；仅展示已保存的勾选项；未配置或清单为空时不展示模型 | 已实现 |
| `contextBudgets` | 逐模型本地 DSH 上下文预算；只保存「模型最大值」档，缺省或 200K 档不存条目 | 已实现 |
| `autoLevels` | 自动模型两个通道各自的默认档位，形如 `{ text: "L0"\|"L1"\|"L2", mm: 同上 }`；缺省 `{text:"L0",mm:"L0"}`；旧版 `autoModel: {track,level}` 与 `autoModel` 键仍可读取，写盘一律用新键 | 已实现 |
| `accountRefreshSeconds` | 账号状态主动刷新间隔（秒）；下拉档位 `0`（关闭）/ `15` / `30` / `60` / `300`，缺省 `60`；`0` 关闭轮询后账号页仍可手动刷新 | 已实现 |
| `DUMATE_BROWSER_PATH` | 内置登录使用的浏览器可执行文件路径；缺省依次探测 Edge / Chrome，最后回退 `playwright-core` 自带 Chromium | 已实现 |
| `connection` / `source` / `accounts` / `login` | `STATUS` / `CATALOG` 的公开快照字段：`connection` 为 `{mode:"cloud",baseUrl,configured,accountCount,activeAccountId}`，`accounts` 为账号公开投影数组，`login` 为登录流程状态（idle/running/success/failed） | 已实现 |
| `autoCheckIn` | 账号级配置项：是否对该账号启用每日自动签到（仅签到，不含抽奖），默认关闭；仅宿主运行时且账号启用时执行，按北京时间每天一次 | 已实现 |
| `autoDraw` | 账号级配置项：是否对该账号启用每日自动抽奖，默认关闭；独立于自动签到调度，仅宿主运行时且账号启用时执行，按北京时间每天一次，复用抽奖流程的当日防重复 | 已实现 |
| `lastDraw` / 积分路由 | 账号公开投影的 `lastDraw` 为最近抽奖结果（积分数量 / 非积分奖品 / 跳过 / 未确认 / 需登录 / 状态不可用）；`POINTS_ROUTE` 按账号查询官方余额与近 30 日流水（发放、消耗各取最新一页，最多各 50 条）；`DRAW_ROUTE` 独立触发抽奖，与签到路由 `CONNECT_ROUTE` 的 `checkInNow` 完全分离 | 已实现 |
| 思考 / 输出分离与工具调用 | `reasoning_content` → `reasoning`、`content` → `text`，转发 `tools` 与 `tool_calls` 往返，分片合并为 SDK `tool-call`，按 `finish_reason` 映射终止原因 | 已实现（实测通过） |
| 错误不以对话呈现 | 缺账号 / token 失效 / 上游 HTTP 错误（含 401/429 的 message/code/Retry-After）以标准 `finish error` / `aborted` 上报，不生成助手正文块 | 已实现（实测通过） |

## 插件使用说明

本节给出从安装到日常使用的完整路径；`1.0.0` 已在真实 DSH 宿主安装并按下列流程实测通过。版本沿革、兼容性与验证覆盖见 [`docs/README.md`](docs/README.md)。

### 1. 安装

`dsh-connect-dumate` 已发布到 npm，两种方式任选其一。

**方式一：在 DSH 内直装（推荐，无需本地构建）**
![DSH内直装](docs/images/install-plugin-zh.png)
1. 在 DSH 插件管理中添加并安装 npm 包 `dsh-connect-dumate`（对应 `plugin_manager` 的 `install_bundle`，spec 传 `dsh-connect-dumate`；需要锁定版本时传 `dsh-connect-dumate@1.0.0`）。
2. 安装完成后启用该 bundle，确认 profile 中出现 `dsh-connect-dumate`。
3. 重载或重启宿主后，DSH「设置 → 模型」中应出现 DuMate。

**方式二：dsh-market插件市场中安装**

1. 打开dsh-market插件市场搜索`dsh-connect-dumate`。
2. 点击安装，安装完成后启用该 bundle，确认 profile 中出现 `dsh-connect-dumate`。
3. 重载或重启宿主后，DSH「设置 → 模型」中应出现 DuMate。

**方式三：手动安装（本地目录或 tgz）**

1. 构建：`pnpm install --frozen-lockfile` → `npm run build`（产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`），或使用 `npm pack` 生成的 `dsh-connect-dumate-1.0.0.tgz`。
2. 在 DSH 插件管理中安装该本地目录或 tgz（`install_bundle` 传本地路径），随后启用并确认 profile 中出现 `dsh-connect-dumate` bundle。
3. 重载或重启宿主后，DSH「设置 → 模型」中应出现 DuMate。

以上方式装入的是同一份代码；插件只写入自己的设置文件 `~/.dsh/dsh-connect-dumate.settings.json`（mode 0600），不修改宿主或 profile 目录。

### 2. 首次配置

1. 打开「设置 → 模型 → DuMate → 更多设置」→ 账号 tab。
2. 点「添加账号」，在浏览器弹窗完成百度账号登录；插件自动抓取 Cookie 入池并回显昵称（Cookie 只落本机设置文件，公开响应仅脱敏投影）。
3. 选择调度模式：「手动选号」固定活跃账号，或「自动轮询」从活跃账号起轮转可用账号（`scheduleMode` / `activeAccountId`）。
4. 能力 tab 勾选要展示的模型（`enabledModelIds`）；可逐模型设置本地 DSH 上下文预算（`contextBudgets`）与两个自动模型条目各自的通道档位（`autoLevels`）。
5. 保存。DSH 模型选择器出现 DuMate 分组；首次推理向云端换取并校验 token。

### 3. 日常使用

- **对话**：在模型选择器中选择 DuMate 模型；思考内容与正文分离呈现，工具调用按标准 SDK 结构往返。
- **自动模型**：`dm-auto-model/text` 与 `dm-auto-model/mm` 由云端目录合成，两个通道都公布 `L0` / `L1` / `L2` 三档。
- **积分与签到**：账号页查看逐账号积分余额与近 30 日流水；按账号 opt-in 每日自动签到（`autoCheckIn`）与每日自动抽奖（`autoDraw`），默认关闭，按北京时间每天一次。
- **刷新**：账号页可手动刷新账号状态；「从 DuMate 刷新」按需重取云端模型目录。
- **诊断**：诊断 tab 显示只读云端连接状态，不打印 token。

### 4. 账号与凭据

- Cookie 明文写入本机设置文件（mode 0600），上限 50 条、单条 ≤65536 字符，按 BDUSS 尾 6 位去重。
- 账号可停用或删除；登录态失效（`session-expired`）时账号行会提示并提供一键重登。
- 任何日志、文档与探针都不输出原始 Cookie、`uin`、昵称或 token。

### 5. 故障排查

| 现象 | 排查方向 |
| --- | --- |
| 模型选择器没有 DuMate 分组 | 插件是否已启用、bundle 是否已装配、`enabledModelIds` 是否为空 |
| 添加账号后弹窗无反应 | 检查 `DUMATE_BROWSER_PATH` 或系统 Edge / Chrome；无显示环境会返回 `no-display` |
| 对话报 `finish error` | 账号是否可用、token 是否失效（需重登）、上游限流（401/429 带 message 与 `Retry-After`） |
| 积分 / 签到无数据 | 账号是否启用、当天是否已签到或已抽奖、云端状态是否为「不可用」 |
| 目录为空或陈旧 | 用「从 DuMate 刷新」重取；确认网络可达云端网关 |
| 直装时找不到或装不上 `dsh-connect-dumate` | 确认 npm registry 可达、`npm view dsh-connect-dumate version` 有返回、`engines.dsh` 与当前 DSH 版本匹配；否则改用手动方式三 |

### 6. 升级与卸载

- 升级：直装方式重新安装新版本（`dsh-connect-dumate@<version>`），或手动方式重新构建安装；设置文件保留，跨版本口径见 [`docs/README.md`](docs/README.md) §2。
- 卸载：在插件管理中移除 bundle 并停用；如需清理凭据，删除 `~/.dsh/dsh-connect-dumate.settings.json`。

## 贡献

- 开发流程：`pnpm install --frozen-lockfile` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`；`npm run check` 串起类型检查与测试。提交前这四项须全绿。
- 代码规范：新增实现文件必须有三字段头（参考了谁 / 参考了什么 / 改动了什么），原创文件写明「无第三方参考实现」；归属表与磁盘一致，见 [`docs/DESIGN.md`](docs/DESIGN.md) §5.3。
- 测试：新增行为需补齐 `tests/` 用例；只读能力保持在只读边界内（只发 GET、不打印 token、不刷新凭据、不写盘）。
- 文档同步：同一事实若涉及 `README.md`、`README.en.md`、`docs/README.md`、`docs/README.en.md`、`docs/DESIGN.md`、`RELEASING.md`，须同步修改，不得只改一种语言或一处。
- 溯源与致谢：新增依赖或参考实现须先更新 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 与「致谢」，再提交代码；Apache-2.0 项按其第 4 条单独履行义务。
- 不写入宿主 / profile 目录；不提交凭据、日志与 `lib/` 产物。
- 提交与发版步骤见 [`RELEASING.md`](RELEASING.md)。

## 致谢

本项目站在以下开源工作之上。参考分两类共 **5 项概念溯源链**（其中 1 项为 Apache-2.0 间接转引，见「说明」），另有 **3 项实现参照**；完整清单与许可证义务见 `THIRD_PARTY_NOTICES.md`，英文版同等完整。

### 连接内核的参照

- **`dsh-dumate-connect`**（MIT，Copyright (c) Corrine Hu）—— DuMate 桌面端接入 DSH 的连接内核、本机凭据与 provider 注册思路。该仓库未公开／链接未核实（实测 404），故不引用未核实 URL。
- **`dumate2api`**（MIT，Copyright (c) 2026 dumate2api contributors）—— https://github.com/wearetheone777/dumate2api ：DuMate 后端到 OpenAI / Anthropic / Google 三协议网关的端点形态；`0.3.0` 的云端换票、浏览器登录抓 Cookie、账号 Cookie 落盘分别参考其 `src/web-pool.js`、`src/login-browser.js`、`src/accounts.js`（`db5c434`）；`0.3.1` 的积分余额/流水/签到接口参考其 `src/dumate-web.js`（`db5c434`）。
- 两者共同决定了「连接内核」这一侧的取证范围：云端推理网关、token 换发协议、浏览器登录与凭据只读。

### 插件外观与结构的基准

- **`dsh-connect-trae`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-trae ：插件目录骨架、宿主注册流程、模型管理卡片、双语 README 与发布文档的组织方式。
- **`dsh-subagent-default-model`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-subagent-default-model ：子代理默认模型设置与模型元数据呈现的参照。
- 两者共同决定了插件「长什么样、怎么摆」：client 装配、卡片字段与本地预算控件、配置分层、文档骨架。

### 实现参照（3 项）

- **`corrinehu/dsh-workbuddy-connect`**（MIT，Copyright (c) 2026 Corrine Hu）—— 用户指定的连接内核实现参照；仓库未公开／链接未核实（实测 404），不编造 URL。
- **`dingminhua/dsh-connect-workbuddy`**（MIT，Copyright (c) 2026 LaoDing）—— https://github.com/dingminhua/dsh-connect-workbuddy ：用户指定的插件外观基准；client 四段装配、模型卡片交互、`settingsScope` 用法与五节式声明文档版式亦参照其已安装版本；其 `THIRD_PARTY_NOTICES.md` 把 `dsh-connect-trae` 列为外观基准，故「trae 表现形式」通过该链对齐。
- **`dsh-connect-doubao`**（MIT，Copyright (c) 2026 Wahwayhale）—— https://github.com/Wahwayhale/dsh-connect-doubao ：回环路由护栏与插件自有设置文件写法的旁证；因源文件头已引用，一并如实登记。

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
