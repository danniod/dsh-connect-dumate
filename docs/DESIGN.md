# 设计说明（DESIGN）

> 本文记录 「谁的工作被参考、各自的许可证义务、这些事实如何随包分发」 的设计依据，以及本机实测数据。
> **当前仓库处于文档与合规基线阶段：插件实现规划中／未实现。** 下文的设计是待落地的方案，不是既有代码事实。
> 实测数据已就 `uin` 与昵称做脱敏处理（`<uin>` / `<nickname>`）；不含任何 token、凭据原文或 `X-Dumate-Inapp-Key` 值。

## 1. 目标与边界

- 目标：DSH 通过本机已登录的 DuMate（百度搭子）桌面端使用其模型；模型管理卡片如实展示上游返回的完整字段。
- 边界：不自建登录流程、不刷新凭据、不写回凭据文件、不把上游源码打进本包、不宣称未实现的能力已可用。
- 合规基线：MIT（`Copyright (c) 2026 dannio`）+ `THIRD_PARTY_NOTICES.md`（5 项，含唯一 Apache-2.0 项）+ 双语致谢 + 发布前强制核对。

## 2. 溯源链与两类参考

```text
dsh-codex-connect (Apache-2.0) ──► dsh-dumate-connect (MIT, Corrine Hu) ──┐
dumate2api (MIT)             ──► dsh-dumate-connect                     ├──► 本项目
dsh-subagent-default-model(MIT)──► dsh-connect-trae (MIT, LaoDing)      ──┘
```

| 类别 | 项目 | 借鉴范围 |
| --- | --- | --- |
| 连接内核的参照 | `dsh-dumate-connect`、`dumate2api` | 本机回环代理、凭据只读取证、provider 注册、上游模型目录字段 |
| 插件外观与结构的基准 | `dsh-connect-trae`、`dsh-subagent-default-model` | 目录骨架、模型管理卡片、双语文档、发布规程 |
| 上游转引（单独履行） | `dsh-codex-connect`（Apache-2.0） | 经 `dsh-dumate-connect` 转引的 DSH 插件结构 / provider 注册思路；声明未修改，见 `THIRD_PARTY_NOTICES.md` §3 |

仓库链接、版权与许可证逐项列于 `THIRD_PARTY_NOTICES.md` §2；`dsh-dumate-connect` 的仓库未公开／链接未核实（实测 404），本文不给出未核实 URL。

## 3. 连接内核（规划中／未实现）

### 3.1 本地回环代理

- 桌面端在本机提供 OpenAI 兼容代理，形态为 `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`；端口随实例变化，**不硬编码**。
- 先前取证中观察到多个候选端口（49267 / 49268 / 39673 / 52371 / 52125 / 52666 / 19228）与 `X-Dumate-Inapp-Key` 头；这些是本机进程事实，不是可移植契约。
- 实现方向：以 `createProvider(...)` + `openAICompletionsApi()` 注册 provider，通过回环 shim 连接；凭据只读复用桌面端已有会话，不新增登录、不刷新、不落盘。

### 3.2 上游模型目录（数据基础已实测）

- 上游配置接口（`/v3/config` 形态）返回 **200、28 个模型**，其中 **16 个 `cli` 模型**。
- 逐模型字段包含：**credits 倍率**、上下文/输出上限、**reasoning 档位**、**多模态标记**。
- 参照实现除 `id / name / tokens` 外**全部丢弃** —— 这是模型管理卡片必须重建字段映射的直接原因。
- 设计决定：卡片按完整字段逐项勾选启用；**刷新是草稿操作，需显式保存**；模型身份一律以 `provider + model id` 为连接键，显示名（含 ` · x<倍率>` 后缀）不参与映射；多模态未核实显示「待核实」而不猜。

### 3.3 凭据与隐私

- 凭据只做只读可达性核对；探针/实现均不打印 token、不调用刷新凭据接口、不写任何文件。
- `uin`、昵称、账号标识在日志、文档、探针输出中统一替换为 `<uin>` / `<nickname>`。
- `.gitignore` 忽略 `.env*`、`*.key`、`credentials*.json`、日志与 `probe-output/`。

## 4. 本机实测记录（脱敏）

| # | 项目 | 结果 | 取证方式 |
| --- | --- | --- | --- |
| 1 | 上游模型目录 | 28 个模型（16 个 `cli`），带 credits 倍率、reasoning 档位、多模态标记、上下文/输出上限；参照实现仅保留 `id/name/tokens` | 只读 GET 探针 `scripts/probe-models.mjs` |
| 2 | 积分 | 本机 DuMate 凭据**均可用**，积分 **7150**；倍率随模型不同 | 只读 GET 探针 `scripts/probe-credits.mjs` |
| 3 | 凭据可达性 | 本机凭据状态均可用；`uin=<uin>`、昵称=`<nickname>`（已脱敏） | 只读 GET 探针 `scripts/probe-account.mjs` |
| 4 | 本机回环端点 | **待补充实证** —— 用户说明在「并证实」处被截断，未给出第 4 项结论；本文不推断补齐 | 只读 GET 探针 `scripts/probe-local-endpoint.mjs` 预留 |

> 脱敏口径：只保留可复核的聚合数字与字段形态；不记录原始 `uin`、昵称、token、请求头值、凭据文件路径内容或完整响应体。
> 数字口径：28 / 16 / 7150 均按用户提供的实测值原样记录，未做换算，也未把 7150 误写成可用额度上限。
> 说明：以上记录来自用户提供的实证与只读探针设计；本仓库当前不含原始响应存档，探针复跑结果以本机当前状态为准。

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

### 5.3 逐文件归属表

> 当前仓库只有文档与探针，**尚无插件源文件**。下表中「规划中／未实现」的行是实现落地时必须补齐的归属，
> 不得在文件真正存在前把标注写成已完成；「已落地」的行对应本次提交中实际存在的文件。

| 文件 | 参考了谁 | 参考了什么 | 改动了什么 | 状态 |
| --- | --- | --- | --- | --- |
| `src/index.ts` | `dsh-connect-trae`（MIT, LaoDing）；间接 `dsh-codex-connect`（Apache-2.0）→ `dsh-dumate-connect` | DSH 插件入口、`ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery` 的注册形态 | 改为 DuMate 专用 provider 与只读凭据解析，不复制上游源码 | 规划中／未实现 |
| `src/provider.ts` | `dsh-dumate-connect`（MIT, Corrine Hu）；`dumate2api`（MIT） | 本机回环代理 `/api/qianfanproxy/v1`、`createProvider(...) + openAICompletionsApi()` 的组合 | 端口改为只读取证、凭据不写回、模型目录完整字段不下发丢弃 | 规划中／未实现 |
| `src/credentials.ts` | `dsh-dumate-connect`（MIT, Corrine Hu） | 本机已登录会话的发现方式 | 收紧为只读核对：无刷新、无写盘、无 token 输出，uin/昵称脱敏 | 规划中／未实现 |
| `src/model-card.tsx` | `dsh-connect-trae`（MIT, LaoDing）；`dsh-subagent-default-model`（MIT, LaoDing） | 模型管理卡片、默认模型与元数据呈现 | 接入 28/16 完整字段：credits 倍率、reasoning 档位、多模态「待核实」口径、草稿刷新 + 显式保存 | 规划中／未实现 |
| `src/native-modality.ts` | 无第三方参考实现 | 无 | 精确 id 核验表，未核实显示「待核实」而不做前缀/族匹配 | 规划中／未实现 |
| `scripts/probe-models.mjs` | `dumate2api`（MIT）间接地证；`dsh-dumate-connect`（MIT, Corrine Hu） | 上游模型目录接口形态（字段名） | 只发 GET、不打印凭据、不写盘、输出聚合且脱敏 | 已落地 |
| `scripts/probe-credits.mjs` | 无第三方参考实现 | 无 | 只读积分 GET、脱敏聚合输出 | 已落地 |
| `scripts/probe-account.mjs` | `dsh-dumate-connect`（MIT, Corrine Hu） | 本机凭据可达性核对思路 | 不打印任何值、不刷新、`uin`/昵称占位脱敏 | 已落地 |
| `scripts/probe-local-endpoint.mjs` | `dumate2api`（MIT） | 回环代理端点形态 | 只做 GET 可达性/版本形态核对，不写状态、不固化端口 | 已落地 |
| `LICENSE` / `THIRD_PARTY_NOTICES.md` / `README.md` / `README.en.md` / `RELEASING.md` / `docs/DESIGN.md` | 版式与章节组织参照 `THIRD_PARTY_NOTICES.md` / `README.md:719-750` / `README.en.md:633-664` / `CHANGELOG.md:6416-6423` of `dsh-connect-workbuddy`（MIT, LaoDing） | 五节式声明、两类致谢、Apache-2.0 §4 四项、发布核对条目、§5.3 三字段 | 内容全部按本项目 5 项参考链与实测数据重写；版权改为 `Copyright (c) 2026 dannio`；姊妹项目仅作版式示范，不计入 5 项清单 | 已落地 |

> 归属口径：`dsh-connect-workbuddy` 是本机安装的版式参考（同为 MIT），**不是**用户指定的 5 项参考项目之一，
> 因此不进入 `THIRD_PARTY_NOTICES.md` 的清单；此处只登记文档版式的借鉴，以免 §5.3 表漏记。

## 6. 风险与边界

1. **未核实链接**：`dsh-dumate-connect` 仓库 404，任何文档不得给出猜测 URL；如日后公开，先在 `THIRD_PARTY_NOTICES.md` 补链接。
2. **截断的实证**：第 4 项结论缺失，标「待补充实证」，不靠推断补齐。
3. **字段不等于能力**：上游多模态标记只是上游字段；未核实的新型号显示「待核实」，不做前缀/族匹配。
4. **端口是本机事实**：候选端口不可移植，实现必须只读取证。
5. **隐私**：任何日志/文档/探针输出都不得出现原始 `uin`、昵称、token 或请求头值。
6. **未实现不写成现状**：README 双语中的「规划中／未实现 / PLANNED / NOT IMPLEMENTED」标注在代码落地前不得删除。
7. **Apache-2.0 边界**：本项目不复制、不修改 `dsh-codex-connect` 源码；若将来引入，先更新 `THIRD_PARTY_NOTICES.md` §3 的 NOTICE 与改动声明。
