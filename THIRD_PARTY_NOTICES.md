# 第三方声明与致谢（THIRD PARTY NOTICES）

本文件随包分发，记录本项目的参考来源、各自的许可证义务，以及这些事实如何随包保留。
本项目 `dsh-connect-dumate` 以 MIT License 发布，版权见 `LICENSE`。

## 一、项目缘起与两类参考

| 类别 | 参考来源 | 本项目借鉴的内容 |
| --- | --- | --- |
| 连接内核的参照 | `dsh-dumate-connect`（MIT, Corrine Hu）及其上游 `dumate2api`（MIT） | 面向本机 DuMate 桌面端的连接思路、本地代理端点与凭据/网关形态的取证方法 |
| 插件外观与结构的基准 | `dsh-connect-trae`（MIT, LaoDing）及其参照 `dsh-subagent-default-model`（MIT） | DSH 插件的目录结构、provider 注册方式、模型管理卡片与文档组织方式 |

上游还有一条 **Apache-2.0** 的间接参考：`dsh-codex-connect` → `dsh-dumate-connect` → 本项目。
它虽非直接依赖，仍是本清单中唯一非 MIT 项，其义务按第三节单独履行。

## 二、参考项目清单（5 项）

### 直接相关的连接内核

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `dsh-dumate-connect` | 仓库未公开／链接未核实（实测 GitHub 上 `corrinehu/dsh-dumate-connect` 返回 404，故不引用未核实 URL） | DuMate 桌面端接入 DSH 的连接内核、provider 注册与本机凭据思路；经此项目转引 `dsh-codex-connect` 的结构 | MIT，Copyright (c) Corrine Hu |
| `dumate2api` | https://github.com/wearetheone777/dumate2api | DuMate 后端到 OpenAI / Anthropic / Google 三协议网关的端点形态、无 GUI 拉起后端、自带网页管理端 | MIT，Copyright (c) 2026 dumate2api contributors |

### 插件外观与结构

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `dsh-connect-trae` | https://github.com/dingminhua/dsh-connect-trae | 插件目录骨架、宿主注册流程、模型选择/列表卡片、双语 README 与发布文档的组织方式 | MIT，Copyright (c) 2026 LaoDing |
| `dsh-subagent-default-model` | https://github.com/dingminhua/dsh-subagent-default-model | 子代理默认模型设置与模型元数据呈现的参照 | MIT，Copyright (c) 2026 LaoDing |

### 上游转引（唯一非 MIT 项）

| 项目 | 仓库 | 参考内容 | 许可证 |
| --- | --- | --- | --- |
| `dsh-codex-connect` | https://github.com/franksong2702/dsh-codex-connect | 经 `dsh-dumate-connect` 转引的 DSH 插件结构与 provider 注册思路；本项目未直接复制其源代码 | Apache License 2.0 |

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
  原创文件也要显式写明「无第三方参考实现」。
- 任何新增参考项目、改动许可证、或把上游源码引入本仓库，都必须先更新本文件，再修改代码。

## 五、随包分发

- `LICENSE`：本项目 MIT 全文与 `Copyright (c) 2026 dannio`。
- `THIRD_PARTY_NOTICES.md`（本文件）：5 个参考项目、许可证、Apache-2.0 §4 说明与改动声明。
- `README.md` / `README.en.md`：按「连接内核的参照」「插件外观与结构的基准」两类如实标注，英文版同等完整。
- `RELEASING.md`：「核对溯源与致谢」是发布前的强制步骤，确保上面三项在每次发版时同步核对。
- `docs/DESIGN.md`：源文件头标注规范与逐文件归属表；为仓库内设计文档，实现落地后由发布清单确认是否随包。

后续 `package.json` 的 `files` 白名单必须包含 `LICENSE`、`THIRD_PARTY_NOTICES.md`、
`README.md`、`README.en.md`；漏列即视为发布阻断项。
