# 发布流程（RELEASING）

> 本文件是仓库内发布规程。当前仓库已有 `package.json`、构建脚本、20 个测试文件（238 个用例）与 `lib/` 产物；`0.3.1` 在 `0.3.0` 云端账号池单模式（浏览器登录、Cookie 落盘、按账号换票、手动/自动调度）之上增加按账号积分余额/流水查询、opt-in 自动签到与免费抽奖防重复，由 typecheck、238 个离线单测与 tsdown 构建覆盖，**`1.0.0` 已在真实 DSH 宿主实测通过**。`0.3.2` 为补丁版本，仅补 `package.json` 的 `repository` 字段（供市场 probe-npm 验证仓库归属），无功能变更。`0.3.3` 增加积分余额与即将过期积分落盘缓存、流水分 tab 与检索分页、签到改用 console 域并携带 CSRF token。历史版本（`0.1.0`–`0.2.5`）为本机桌面端自动同步 / Web 直连 / 独立网关时代，已随 `0.3.0` 删除。`1.0.0` 适配 DSH 0.3.0：`engines.dsh` 设为 `^0.3.0-rc.1`、peer 收窄到 `>=0.3.0-rc.1 <0.4.0-0`、React 19，并移除 DSH 0.3.0 已废弃的 `@deepseek-ai/dsh-client-ui-settings-plugins` 注入；由 0.3.0-rc.1 依赖下的 typecheck、238 单测、构建与 pack 清单覆盖。
> 下列步骤在每次发版时由维护者逐项执行，任一阻断项未过即不得发版。

## 0. 发布前总则

- 每次发版都必须走完本清单，任一阻断项未过即**不得发版**。
- 发布顺序固定：**核对溯源与致谢 → 版本与变更 → 构建测试 → 随包清单 → 打标签 → 发布 → 复核**。
- 维护者对本清单的每一项留下可核对证据（命令输出、diff 或勾选项），不凭记忆签字。

## 1. 【强制 / 阻断项】核对溯源与致谢

> **「核对溯源与致谢」是发布前的强制步骤。** 目的：避免后续发版遗漏「谁的工作被参考、各自的许可证义务、这些事实如何随包分发」这三件事。

逐项核对，缺一即阻断：

1. **`THIRD_PARTY_NOTICES.md`**
   - 8 个参考项目齐全：概念溯源链 5 项 `dsh-dumate-connect`、`dumate2api`、`dsh-connect-trae`、`dsh-subagent-default-model`、`dsh-codex-connect`；实现参照 3 项 `corrinehu/dsh-workbuddy-connect`、`dingminhua/dsh-connect-workbuddy`、`dsh-connect-doubao`。
   - `dumate2api` 行须写明 `0.3.0` 新增借鉴 `src/login-browser.js`（浏览器登录抓 Cookie）与 `src/accounts.js`（明文 Cookie 落盘 mode 0600、bduss_tail 去重、toPublic 抹 cookie），保留 `src/web-pool.js` 换票口径；`0.3.1` 新增借鉴 `src/dumate-web.js`（积分余额/流水/签到接口路径与请求头口径）亦须列明。
   - 每个项目的许可证标识与版权归属与上游 `LICENSE` 一致；未核实链接明确标「未核实」，**不得编造 URL**。
   - 第三节 Apache-2.0 第 4 条四项说明完整：保留声明 / NOTICE 说明 / 声明未修改 / 专利与商标不减损；`dsh-codex-connect` 仍是唯一非 MIT 项。
2. **`README.md` 与 `README.en.md`**
   - 致谢按「连接内核的参照」与「插件外观与结构的基准」两类如实标注，并同样列出 3 项实现参照；英文版（`Reference for the connection core` / `Baseline for the plugin appearance and structure`）**同等完整**，不得只改一种语言。
   - 版本沿革、兼容性矩阵与实现说明集中在 `docs/README.md` / `docs/README.en.md`，双语 README 保留「插件使用说明」（安装 / 首次配置 / 日常使用 / 账号与凭据 / 故障排查 / 升级与卸载）、「贡献 / Contributing」与致谢；改版时中英两处同步，不得只在其中一处更新口径。
   - 「插件使用说明 / Plugin usage」须与当前实现一致：新增或删除路由、设置项、按钮与诊断项时同步增删该节条目，不得保留已删除的设置项或已移除的入口。安装方式须与 npm 发布状态一致：已发布时先写「在 DSH 内直装」（`install_bundle` 传 npm 包名与版本），再写手动方式（本地目录 / tgz）；未发布时反向。
   - 间接转引的 Apache-2.0 项在「说明 / Note」中单独说明，不混入两类的 MIT 清单。
   - 未实现的能力（自动续跑、DSML、CLI）一律标「规划中／未实现 / PLANNED / NOT IMPLEMENTED」；云端账号池、浏览器登录、手动/自动调度已在 `0.3.0` 实现，多模型目录与按通道档位的自动模型已实现（离线单测 + 构建覆盖），均不得写成规划中；`0.3.0` 及更早版本的「未复测」标注属当时史实，版本沿革中保留；`1.0.0` 已在真实 DSH 宿主实测通过，发版说明与 README 必须与之一致；`dm-auto-model/mm` 的图片输入声明随 `1.0.0` 装入选型可用，但未单独构造多模态会话验证。
3. **`docs/DESIGN.md` §5.3**
   - `src/`、`tests/`、`scripts/`、`tsdown.config.ts`、`vitest.config.ts`、`cordis.patch.yml` 每个文件都有三字段头：「参考了谁 / 参考了什么 / 改动了什么」；原创文件写明「无第三方参考实现」。JSON 配置因格式不支持注释，由 §5.3 归属表统一登记。
   - 归属表状态与磁盘一致；已删除文件（local-discovery / console-credentials / console-upstream / rewards-state / rewards-service 及对应测试）不得再登记为存在。
   - 实测数据中的 `uin` 与昵称保持脱敏（`<uin>` / `<nickname>`）。
4. **`LICENSE`**
   - MIT 全文与 `Copyright (c) 2026 dannio` 未被改动；版权归属变更需先取得权利人确认并同步全部文档。
5. **随包分发（硬阻断项）**
   - `package.json` 的 `files` 白名单包含 `lib`、`cordis.patch.yml`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/README.md`、`docs/README.en.md`、`docs/DESIGN.md`、`docs/images`（README 截图）。
   - 用 `npm pack --dry-run --json` 实测四份合规文档、`docs/README.md` / `docs/README.en.md`、`docs/DESIGN.md`、`cordis.patch.yml` 与 `lib/` 确实进入 tarball，且不含凭据、探针输出或源码；漏列即阻断。
6. **交叉核对**
   - 搜索是否存在未登记的参考项目名、过期链接、旧版权行、残留 `uin` / 昵称、以及「5 项」「尚无 package.json」「无任何第三方依赖」「6 个测试文件 / 34 个用例」「8 个测试文件 / 48 个用例」「7 列完整字段卡片」「三条路由」「两字段白名单」「19 个文案键」「本机桌面端自动同步」「独立网关」「Web 直连」等过期口径（注意：`0.3.1` 已重新实现积分签到/抽奖，不得再将其标为「均已删除」，但也不得沿用 `0.1.0`–`0.2.5` 时代的旧描述）。
   - 确认源文件头引用的每个项目都在 `THIRD_PARTY_NOTICES.md` §2 与双语致谢中登记。

核对证据写入发布记录（PR 描述或 tag 说明）：本清单 1–6 的逐项结论 + 执行的命令输出摘要。

## 2. 版本与变更（`1.0.2` 已更新）

- 按语义化版本更新 `package.json` 的 `version`（当前 `1.0.2`）。
- `0.3.2` 变更：补 `repository` 字段指向 `https://github.com/danniod/dsh-connect-dumate`，未触及溯源与致谢规范；由 awesome-dsh-plugin PR #21555 的 `held: author` 反馈触发。
- `0.3.3` 变更：积分余额与最近到期积分落盘缓存（`src/points-cache.ts`）、流水分「积分账单／消耗」tab 并支持账号与起止日期检索分页、签到改用 console 域并携带 CSRF token；新增源文件与测试均带三字段头并登记 §5.3。
- `0.3.4` 变更：模型目录剔除 non-chat 条目时对 `dm-auto-model/*` 例外放行（`src/catalog.ts` 的 `modelFromLocalEntry` 不再对 quota 源跳过过滤）；`dm-auto-model/{text|mm}.{L0|L1|L2}` 六条真实模型折叠为两条合成条目 `dm-auto-model/text` / `dm-auto-model/mm`，推理等级只公布该通道真实档位（文本 Standard / Turbo / Ultra，后两档标注会员；多模态当时按目录字段相同只公布单档、不公布 efforts，宿主不渲染推理等级行，**`1.0.2` 起改为与文本一致的三档**）；设置字段由 `autoModel` 改为 `autoLevels`（两通道各记一份，旧键兼容读取）；多模态条目声明 `image` 输入并按源尺寸转 base64 上行。
- `0.3.5` 变更：新增逐账号 opt-in 的每日自动抽奖（`autoDraw`），由独立的 `startDailyDraw` 30 分钟 tick 调度，与自动签到调度互不调用；`CONNECT_ROUTE` 增加 `setAutoDraw` 写操作、`CloudAccount`/`CloudAccountPublic` 与设置白名单增加 `autoDraw` 字段、卡片增加「自动抽奖」勾选框；自动抽奖复用 `createDrawFlow` 的当日防重复，仅对 `statusUnavailable`/`loginRequired` 在下次 tick 重试。
- `0.3.6` 变更：模型目录改为**只来自云端网关** `GET {CLOUD_GATEWAY_BASE_URL}/models`——删除 `src/desktop-catalog.ts` 与本机 `opencode.json` / `/provider` 两套解析（`src/catalog.ts` 只保留 `parseCloudModels`），插件不再检测本机 DuMate 桌面应用；启动、宿主发现与按钮刷新共用 `refreshCloudCatalog`。换票结果细分为 `ok` / `session-expired` / `unavailable`（`src/web-session.ts` 的 `exchangeToken`）：登录态失效时账号标记 `lastError="session-expired"`，卡片提示「登录状态已失效」并提供「重新登录」按钮；目录刷新失败按 `no-account` / `session-expired` / `unavailable` 分别提示；诊断 tab 的「目录来源」改为「模型来源」，显示「DuMate 云端 · <时间> 更新」。设置页「刷新目录」改为「从 DuMate 刷新」——按钮走 `CATALOG_ROUTE` 的 POST（带写头），由宿主用当前调度账号换票后直接读云端网关 `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` 的实时目录（`src/catalog.ts` 新增 `parseCloudModels`，`src/contract.ts` 新增 `CatalogSource` 与 `refreshed`），成功即发布 `llm/adapters-updated`，失败保留旧目录并如实提示；GET `CATALOG_ROUTE` 返回当前目录快照（仅在没有缓存时才补拉一次云端目录），只有 POST 才强制重取。积分余额与即将过期余额四舍五入到整数（`contract.ts` 新增纯函数 `roundPoints`，`points-api.ts` 的 `readPointsSummary`/`expiringFromQuota` 与 `points-cache.ts` 的读取归一都走它）；`CONNECT_ROUTE` 增加 `refreshPoints` 动作，按当前账号池并发重取余额与最近到期额后返回刷新后的公开投影；`model-entry.tsx` 每次打开弹窗递增 `openRevision`，卡片据此在打开设置页时主动重查并合回结果，失败保留上一次的落盘快照。
- `1.0.0` 变更：适配 DSH 0.3.0。`package.json` 的 `engines.dsh` 设为 `^0.3.0-rc.1`；`@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-llm-pi-ai` / `@deepseek-ai/dsh-host-webserver` 的 peer 范围收窄到 `>=0.3.0-rc.1 <0.4.0-0`（旧 `>=0.2.2-rc.1` 双分支删除）；`@deepseek-ai/cordis` 保留 `>=4.0.1-rc.1 <5.0.0 || >=4.0.2 <5.0.0`；`react` peer 改为 `^19.0.0`；`dsh.client.inject` 移除 DSH 0.3.0 已删除的 `@deepseek-ai/dsh-client-ui-settings-plugins`，只保留 `@deepseek-ai/dsh-client-ui-settings` / `@deepseek-ai/dsh-client-ui-slots` / `@deepseek-ai/dsh-client-locale`；`dsh.client.platform` 为 `web`。client 入口 `src/client.ts` 的 `inject` 本就只声明运行时服务名 `["slots","locale"]`（不含任何 npm 包名），`configForms` 由 `ctx.get("configForms")` 安全读取，无需改动。devDependencies 对齐 DSH 0.3.0：`@deepseek-ai/cordis` 4.2.0、`@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-llm-pi-ai` / `@deepseek-ai/dsh-host-webserver` 0.3.0-rc.1、`@deepseek-ai/schemastery` 3.20.0、`@earendil-works/pi-ai` 1.9.0、`react` 19.3.1、`@types/react` 19.3.3。React 19 类型适配只落在测试：`tests/model-entry.test.ts` 为 `React.ReactElement` 默认 `P = unknown` 增加结构类型注解（`ActionChild` / `HeaderChild` / `ContentChild` / `DialogChild`）。类型检查、216 个单测、`tsdown` 构建与 `npm pack` 清单在 0.3.0-rc.1 依赖下通过。
- `1.0.1` 变更：输入框模型选择器前新增 DuMate+ 积分徽标。client 入口 `src/client.ts` 在既有四条注册之后追加 `conversation.input.right`（`id: CORDIS_ROW_ID`、`order: 40`，session 作用域 list cell 需必填 `id` 定址，`order` 只决定排序），注册项 `inject` 工厂按位置收到宿主下发的 `sessionId`，再软读 `ctx.get("modelDirectories").directoryFor(sessionId).store`（`SnapshotStore<ModelDirectoryState>`）判定 `current.provider === DUMATE_PROVIDER`，服务缺失或形状不符时传 `model: null`；新增 `src/chip-state.ts`（会话选中判定、STATUS/CONNECT 回执→账号池投影、active 账号兜底、余额与到期文案、账号行排序，纯逻辑无 React/DOM/网络）与 `src/points-chip.tsx`（徽标、账号池小窗、齿轮）；徽标挂载即只读 `GET STATUS_ROUTE`，点开小窗先读 STATUS 再 `POST CONNECT_ROUTE`（`{refreshPoints:true}`），挂载读取与点击刷新共用同一递增 ticket 让过时轮次失效，隐藏分支零请求；`CONNECT_ROUTE` 回执只按账号投影合并，不整轮刷新（避免清空设置页草稿）。小窗右上角齿轮的落地：宿主只把 `openSettings` 作为 `settings.launcher` / `settings.notice` 的 props 下发，`ctx.shortcuts` 不暴露 `registry.invoke`，第三方插件没有「打开 DSH 设置」的客户端 API，因此齿轮先关小窗、再打开本插件自己的设置弹窗（复用 `DumateModelCard`，`openRevision` 递增触发一次积分重查）。composer 工具栏不挂载设置页样式表，徽标根元素自带 `<style>{modelStyle}</style>`，`src/model-style.ts` 追加 `.dm-chip-*` 一组规则，徽标按宿主 `ModelSelect.module.css` 的 `.trigger` 对齐（28px 高、`--dsw-radius-sm` 圆角、13/20 常规字重、透明底与 hover 填充；品牌「DuMate」与分隔符「·」用 caption 色、余额用 secondary 色 + `tabular-nums`；徽标文案是「DuMate · 128」，品牌名里的加号改成 `·` 分隔符，不再读成 Plus 型号），小窗用 `--dsw-radius-md` / `--dsw-alias-border-l1` / `--dsw-elevation-prominent`。账号池小窗用 `popover="manual"`（auto 的 UA light dismiss 会在 pointerdown 收起、紧接着徽标 click 又打开，按钮就不成其为开关）+ `.dm-chip-dialog[popover]{position:fixed;inset:auto;margin:0}`，打开时按徽标 `getBoundingClientRect()` 定位到正上方 8px、左对齐并夹在视口内，面板按内容收缩（`width: max-content`、最宽 320px、最高 320px/60dvh、内边距 10px 12px），内容只留标题、齿轮与账号行；关闭走「面板内点击不关」「点面板外空白」「点徽标自身（吃掉随后那次 click，避免关了又开）」「Esc」，监听只在打开期间挂 document 捕获阶段并在卸载时摘除。新增测试 `tests/chip-state.test.ts`（7）与 `tests/points-chip.test.ts`（14：含挂载即取数、挂载不发写请求、隐藏分支零请求、贴徽标上方且不越出视口、精简结构且只开一次、点空白/Esc 关闭与面板内不关、点徽标开关一次），`tests/client.test.ts` 断言改为四条注册；类型检查、238 个单测与 `tsdown` 构建在 0.3.0-rc.1 依赖下通过，小窗定位与关闭另在复刻页（真实 `.dm-chip-*` CSS +宿主 token、Chromium）实测过，尚未在真实宿主目视复测。
- `1.0.2` 变更：多模态自动模型启用 `L0`–`L2` 三档。`src/contract.ts` 的 `autoLevelsOf("mm")` 由只返回 `["L0"]` 改为返回 `AUTO_MODEL_LEVELS`（`L0` / `L1` / `L2`），`autoLevelName` 删除 mm 的「默认」特例、与文本同口径输出 `Standard` / `Turbo` / `Ultra`（后两档追加「（会员）」）；`src/provider.ts` 的 `resolveModel` 删除 `if (levels.length < 2) return info;` 单档短路，两个通道都公布 `efforts`，宿主因此在模型选择器与设置卡片渲染推理等级行；`src/model-card.tsx` 删除「该通道只有一个档位」的死分支，两通道都画三档按钮；`src/locale.ts` 中英 `autoHint` 改为「两个通道都可选 Standard / Turbo / Ultra，默认 L0」，并删除不再使用的 `autoFixedLevel`（中英各 116 键）。默认值仍是 `L0`，`autoLevels.mm` 的旧值（此前恒为 `L0`）在读取时依旧合法，无需迁移；`stream()` 的 `dm-auto-model/mm.{L0|L1|L2}` 映射与 `src/session-ledger.ts` 的 `ratePlanOf` 按后缀选档都无需改动，mm 的 `L0` / `L1` / `L2` 分别落 `default` / `L1` / `L2` 费率。测试同步更新：`tests/provider.test.ts` 断言 mm 公布三档、默认 `L0`、选 `L2` 时请求 `dm-auto-model/mm.L2`；`tests/catalog.test.ts` 断言 mm 折叠条目 `reasoningTiers: ["L0","L1","L2"]`、`reasoning: true`；`tests/model-card.test.ts` 断言两通道各三个档位按钮；`tests/card-state.test.ts` 与 `tests/settings-store.test.ts` 删除「mm 档位收敛到 L0」的旧断言，改为只拒绝非法档位值。离线验证：`tsc -p tsconfig.json` 通过、`vitest run` 20 个测试文件 / 238 个用例全通过、`tsdown` 构建产出 `lib/index.js` / `lib/index.d.ts` / `lib/client.js`；真实宿主的推理等级行渲染与逐档实际请求尚未冒烟。
- 变更记录写入 `CHANGELOG.md`，由 `.github/workflows/release.yml` 在推送 `v<version>` tag 时自动生成（调用 `scripts/update-changelog.mjs`），并自动提交回 `main`；不得手工编辑已发布版本的条目。 `1.0.2` 的发版提交前先用同一脚本在本地生成条目并随 `main` 推送（脚本按 `feat:` / `fix:` / `docs:` 前缀分组），workflow 检测到条目已存在即跳过提交；`CHANGELOG.md` 不在 `files` 白名单，不进发布物。
- 确认无未提交改动：`git status --porcelain` 为空（发版提交后）。

## 3. 构建与测试（本地已通过；发版时重跑）

- 仓库由 pnpm 管理，`pnpm-lock.yaml` 与 `pnpm-workspace.yaml` 已跟踪：`pnpm install --frozen-lockfile` → `npm run typecheck` → `npm test` → `npm run build`。`pnpm-workspace.yaml` 批准 `protobufjs` 构建（`allowBuilds`），并列出 0.3.0-rc.1 系列的 `minimumReleaseAgeExclude`（本地 pnpm 供应链策略要求，否则 `pnpm install` 报版本发布时间过近）。
- 实测基线：`tsc -p tsconfig.json` 通过；`vitest run` 20 个测试文件 / 238 个用例全通过（`vitest.config.ts` 固定 `env: { TZ: "Asia/Shanghai" }`，断言本地时间格式的用例在 UTC 的 CI runner 上同样通过——不加会在 GitHub Actions 上失败）（含账号池增删改与调度、Cookie 校验去重、设置文件闭合白名单与 0600、浏览器登录流程、积分余额/流水/签到/抽奖、provider 云端协议——SDK `BlockAssembler` 组装的思考/输出分离、tools 往返、分片 tool_calls、usage/finish/abort、上游错误载荷透传，以及真实 `LlmRuntime` 接缝、404/503 退避状态机、客户端运行时 inject、缓存目录首刻可见、探针静态契约、自动模型折叠与两通道三档）；`tsdown` 产出 `lib/index.js`、`lib/index.d.ts`、`lib/client.js`。
- 4 个只读探针的静态契约由 `tests/probes.test.ts` 复核：只发 GET、不打印 token、不刷新凭据、不写盘、输出脱敏。
- 确认构建产物 `lib/` 被 `.gitignore` 忽略但被 `files` 白名单收录。

## 4. 随包清单复核（发版时实测）

- `npm pack --dry-run --json` 列出全部文件；`entryCount` 以当次输出为准（`size` / `unpackedSize` 每次发版都变化）。
- 条目至少含：`LICENSE`、`README.md`、`README.en.md`、`RELEASING.md`、`THIRD_PARTY_NOTICES.md`、`cordis.patch.yml`、`docs/README.md`、`docs/README.en.md`、`docs/DESIGN.md`、`docs/images/install-plugin-zh.png`、`docs/images/install-plugin-en.png`、`lib/client.js`、`lib/index.d.ts`、`lib/index.js`、`package.json`。
- 复核 tarball 内的 `LICENSE` 与 `THIRD_PARTY_NOTICES.md` 内容与仓库一致；不得包含凭据、`.env`、日志、探针输出或本地实测原始数据。
- 产物：`npm pack` 生成工程目录内的 `dsh-connect-dumate-<version>.tgz`（手动安装用），**不写入宿主 / profile 目录**；npm 发布后用户也可在 DSH 内直装 `dsh-connect-dumate@<version>`（见 README「插件使用说明」方式一）。

## 5. 打标签与发布（已由 GitHub Actions 自动化）

- `git tag -a v<version> -m "v<version>"`；确认 tag 指向已通过第 1 节核对的提交；`package.json` 的 `version` 必须与 tag 一致（workflow 会校验，不一致直接失败）。
- `git push origin v<version>` 触发 `.github/workflows/release.yml`：校验版本 → `pnpm install --frozen-lockfile` → build → check → 随包清单核对 → `npm publish` → 更新 `CHANGELOG.md` 并推回 `main`。
- 前置条件：在 npm 包设置 **Settings → Trusted publishing** 登记一条 GitHub Actions 连接，字段固定为 Organization or user = `danniod`、Repository = `dsh-connect-dumate`、Workflow filename = `release.yml`，并在 **Allowed actions** 勾选 `npm publish`（默认只允许 `npm stage publish`）。不需要 `NPM_TOKEN` secret，也不需要绕过 2FA 的长期令牌。
- 新建的 trusted publisher 连接状态为 **Pending validation**：必须在创建后 **2 天内完成一次成功发布**才会绑定并生效，否则连接过期作废，须删除重建。首次发布前不要删除连接，也不要指望它能长期挂着。该连接已由 `v0.3.3` 的首次发布验证通过（run 48017819920，provenance 已写入 transparency log）。
- workflow 的 `permissions` 必须含 `id-token: write`；npm CLI 检测到 OIDC 环境后自动换取短时发布令牌。Node 版本不低于 22.14（当前用 24，自带 npm 11），因为 Trusted Publishing 要求 npm CLI ≥ 11.5.1。
- Trusted Publishing 会自动附带 provenance，不需要 `--provenance`；但 `package.json` 的 `repository` 必须与发布来源仓库一致（大小写敏感）。
- 发布说明附第 1 节核对结论；workflow 的 Summary 记录发布结果。

## 6. 发布后复核（`1.0.0` 已由用户实测通过；后续版本按本清单逐项执行）

- 下载/安装实际产物，确认四份合规文档随包可读。
- 在真实 DSH 宿主的模型选择器与模型管理卡片上做一次冒烟检查：模型页出现 DuMate，点击「更多设置」打开账号池弹窗；点「添加账号」能在浏览器弹窗完成百度账号登录并自动入池、仅显示昵称；选择手动/自动调度与活跃账号并保存；模型选择器出现 DuMate 分组与已启用模型；用一次带工具的会话确认思考与正文分开、工具调用可完成；触发一次 token 失效/上游错误确认以错误提示而非助手对话呈现。`1.0.0` 已由用户在真实 DSH 宿主按同一清单实测通过，上述各项均跑通；每次发版仍须重跑该冒烟，不得用真实凭据产生非必要请求，冒烟只做一次最小流式调用。
- 若发现溯源遗漏，先补 `THIRD_PARTY_NOTICES.md` 与双语 README，再发修订版，不静默修补已发布的包。

## 7. 探针与凭据安全（每次发布都适用）

- 探针仅用于取证，不进入运行时依赖，也不进入 tarball；发布物中若包含 `scripts/`，复核其仍为只读。
- 不提交任何 `uin`、昵称、token、Cookie、`X-Dumate-Inapp-Key` 或凭据文件；`.gitignore` 的忽略规则保持有效。
- `node_modules` 忽略规则不带尾部斜杠，以便同时覆盖目录与临时符号链接。
