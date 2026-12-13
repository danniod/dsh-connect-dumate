# 第三方声明与致谢（THIRD PARTY NOTICES）

本文件随包分发，记录本项目的参考来源、各自的许可证义务，以及这些事实如何随包保留。
本项目 `dsh-connect-dumate` 以 MIT License 发布，版权见 `LICENSE`。

## 一、项目缘起与两类参考

| 类别 | 参考来源 | 本项目借鉴的内容 |
| --- | --- | --- |
| 连接内核的参照 | `dsh-dumate-connect`（MIT, Corrine Hu）及其上游 `dumate2api`（MIT） | 面向本机 DuMate 桌面端的连接思路、本地代理端点与凭据/网关形态的取证方法 |
| 插件外观与结构的基准 | `dsh-connect-trae`（MIT, LaoDing）及其参照 `dsh-subagent-default-model`（MIT） | DSH 插件的目录结构、provider 注册方式、模型管理卡片、独立 Cordis 行 id 与文档组织方式 |

实现阶段另按用户指定增补了 **3 项实现参照**（`corrinehu/dsh-workbuddy-connect`、`dingminhua/dsh-connect-workbuddy`、`dsh-connect-doubao`），详见第二节；它们都是 MIT，不改变下文的 Apache-2.0 结论。

上游还有一条 **Apache-2.0** 的间接参考：`dsh-codex-connect` → `dsh-dumate-connect` → 本项目。
它虽非直接依赖，仍是本清单中唯一非 MIT 项，其义务按第三节单独履行。

## 二、参考项目清单（8 项：5 项概念溯源链 + 3 项实现参照）

### 直接相关的连接内核

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `dsh-dumate-connect` | 仓库未公开／链接未核实（实测 GitHub 上 `corrinehu/dsh-dumate-connect` 返回 404，故不引用未核实 URL） | DuMate 桌面端接入 DSH 的连接内核、provider 注册与本机凭据思路；经此项目转引 `dsh-codex-connect` 的结构 | MIT，Copyright (c) Corrine Hu |
| `dumate2api` | https://github.com/wearetheone777/dumate2api | DuMate 后端到三协议网关的端点形态；`db5c434` 的 `src/web-pool.js`（token/get 换票、提前 5 分钟刷新、401 清缓存、双域容灾）；`0.3.0` 新增借鉴 `src/login-browser.js`（浏览器登录弹窗抓 BDUSS+会话 Cookie）与 `src/accounts.js`（明文 Cookie 落盘 mode 0600、bduss_tail 去重、toPublic 抹 cookie）；`0.3.1` 新增借鉴 `src/dumate-web.js`（积分余额/流水/签到接口路径与请求头口径）；本项目独立实现，不打包其源码 | MIT，Copyright (c) 2026 dumate2api contributors |

### 插件外观与结构

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `dsh-connect-trae` | https://github.com/dingminhua/dsh-connect-trae | 插件目录骨架、宿主注册流程、模型选择/列表卡片、双语 README 与发布文档的组织方式 | MIT，Copyright (c) 2026 LaoDing |
| `dsh-subagent-default-model` | https://github.com/dingminhua/dsh-subagent-default-model | 子代理默认模型设置与模型元数据呈现的参照 | MIT，Copyright (c) 2026 LaoDing |

### 上游转引（唯一非 MIT 项）

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `dsh-codex-connect` | https://github.com/franksong2702/dsh-codex-connect | 经 `dsh-dumate-connect` 转引的 DSH 插件结构与 provider 注册思路；本项目未直接复制其源代码 | Apache License 2.0 |

### 实现参照（本轮落地时增补，均为 MIT）

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `corrinehu/dsh-workbuddy-connect` | 仓库未公开／链接未核实（实测 GitHub 返回 404；上游 `dsh-connect-workbuddy` 的 `THIRD_PARTY_NOTICES.md` §1 给出同名路径，本项目不据此断言其可访问） | 用户指定的「连接内核的参照」：本机回环代理与上游模型目录字段的取证口径 | MIT，Copyright (c) 2026 Corrine Hu |
| `dingminhua/dsh-connect-workbuddy` | https://github.com/dingminhua/dsh-connect-workbuddy （实测 200） | 用户指定的「插件外观」基准：client 四段装配、模型卡片交互、settingsScope 用法、五节式声明文档版式；本轮另参照其逐模型 `contextBudgets` 与 `effectiveContextBudget` 的 `Math.min` 夹取、把 404/503 解释为「宿主路由尚未挂载」的退避重试，以及 `fieldset` radio 布局 | MIT，Copyright (c) 2026 LaoDing |
| `dsh-connect-doubao` | https://github.com/Wahwayhale/dsh-connect-doubao （实测 200） | `src/index.ts` / `src/settings-store.ts` 引用的路由护栏（回环 Host/Origin、写专用头、闭合字段白名单）与插件自有设置文件原子写回读的旁证 | MIT，Copyright (c) 2026 Wahwayhale |

第三项实现参照并非用户具名，但两处源文件头已如实引用其写法，故在此登记以免归属表失真。
`dsh-connect-workbuddy` 的上游声明亦把 `dsh-connect-trae` 列为外观基准、并说明其外观派生自 `dsh-subagent-default-model`，与用户要求的「trae 表现形式」一致。

上述 MIT 项目的版权与许可声明以各仓库 `LICENSE` 为准；本文件保留其名称、作者与许可证标识，供随包核对。
本项目**不打包**以上任何项目的源码或二进制，仅以独立实现参考其公开的设计与接口形态。

## 三、Apache-2.0 第 4 条的单独履行（`dsh-codex-connect`）

`dsh-codex-connect` 采用 Apache License 2.0，其义务重于 MIT。本项目对它的参考是**间接的**：
经由 `dsh-dumate-connect` 转引其 DSH 插件结构与 provider 注册思路，没有复制、修改其源码，
也不将其作为依赖或随包再分发。即便如此，仍按 Apache-2.0 第 4 条逐项说明：

1. **保留声明**：在此保留 `dsh-codex-connect` 的项目名、来源链接与 Apache License 2.0 标识；
   其原始 LICENSE / NOTICE 文本继续由上游仓库承载，本项目不删改、不替换其中的版权、专利、商标与归属声明。
2. **NOTICE 说明**：上游仓库未提供随本项目再分发的 `NOTICE` 文件；本项目亦未复制其 `NOTICE` 内容，
   因此没有需要归并到本文件的 NOTICE 条目。若将来直接引入其带 `NOTICE` 的文件，必须在本节列出
   其中的归属声明，并同步更新 `package.json` 的随包文件清单。
3. **改动声明**：本项目**未修改** `dsh-codex-connect` 的任何文件；插件实现为独立编写，
   `docs/DESIGN.md` §5.3 的逐文件标注表记录了每个借鉴点「参考了谁 / 参考了什么 / 改动了什么」。
4. **专利与商标**：本节不构成对上游任何专利或商标的授权，不使用其商标作背书；
   Apache-2.0 第 3 条的专利终止条款按其原文保留在上游许可证中，本项目不另作解释或减损。

**兼容性说明**：在履行上述第 4 条声明义务的前提下，Apache-2.0 的归属/NOTICE 要求与 MIT 的
「保留版权与许可声明」要求可以同时满足；Apache-2.0 参考项不因此改变本项目整体的 MIT 许可。
本文件的存在即是两类义务在随包分发层面的共同落点。

## 四、本项目的使用方式

- 参考项目的设计事实只用于说明「为什么这样实现」，不构成运行时依赖、API 兼容承诺或背书。
- 源文件头按 `docs/DESIGN.md` §5.3 的三字段规范标注「参考了谁 / 参考了什么 / 改动了什么」；
   原创文件也要显式写明「无第三方参考实现」。当前的 20 个 `src/` 文件、18 个 `tests/` 文件、两个构建配置、
   `cordis.patch.yml` 与 4 个只读探针均已带三字段头；`0.3.0` 新增的 `src/login-service.ts`、`src/web-session.ts`、`0.3.3` 新增的 `src/points-cache.ts`
   以及本轮重写的 `tests/index.test.ts`、`tests/provider.test.ts`、`tests/provider-protocol.test.ts`、
   `tests/runtime-integration.test.ts`、`tests/model-card.test.ts`、`tests/settings-store.test.ts`、
   `tests/client.test.ts` 亦已在 `docs/DESIGN.md` §5.3 登记。
- 任何新增参考项目、改动许可证、或把上游源码引入本仓库，都必须先更新本文件，再修改代码。

## 五、随包分发

- `LICENSE`：本项目 MIT 全文与 `Copyright (c) 2026 dannio`。
- `THIRD_PARTY_NOTICES.md`（本文件）：8 个参考项目（5 项概念溯源链 + 3 项实现参照）、许可证、Apache-2.0 §4 说明与改动声明。
- `README.md` / `README.en.md`：按「连接内核的参照」「插件外观与结构的基准」两类如实标注，并同样列出 3 项实现参照；英文版同等完整；版本沿革与实现说明集中在 `docs/README.md` / `docs/README.en.md`。
- `docs/README.md` / `docs/README.en.md`：版本沿革与兼容性、验证覆盖与边界、实现概览、工作原理、只读探针、脱敏实测与目录结构。
- `RELEASING.md`：发布前强制步骤「核对溯源与致谢」，确保上面三项在每次发版时同步核对。
- `docs/DESIGN.md`：源文件头标注规范与逐文件归属表。
- `cordis.patch.yml` 与构建产物 `lib/`：随插件包分发；`lib/` 由 `npm run build` 生成且被 `.gitignore` 忽略。patch 只声明独立的 `dsh-connect-dumate` 行 id / name，不注入第三方条目。

当前 `package.json` 的 `files` 白名单包含 `lib`、`cordis.patch.yml`、`LICENSE`、
`THIRD_PARTY_NOTICES.md`、`README.md`、`README.en.md`、`RELEASING.md`、`docs/README.md`、`docs/README.en.md`、`docs/DESIGN.md`、`docs/images`（README 截图）；
`npm pack --dry-run --json` 实测条目随包（`entryCount` / `size` / `unpackedSize` 随每次发版变化，以当次输出为准）。漏列四份合规文档即视为发布阻断项。
