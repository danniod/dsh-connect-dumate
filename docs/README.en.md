# Version & implementation notes

> This file carries the two parts moved out of the root [`README.md`](../README.md): **version-related** facts (compatibility, release history, verification coverage and boundaries) and the **design notes** (implementation overview, how it works, read-only probes, desensitised measurements, directory layout).
> Internal design facts, the per-file three-field attribution table and the risk boundaries stay in [`DESIGN.md`](./DESIGN.md); this file does not repeat that table.

## 1. Compatibility

Current version `1.0.0`.

| Item | Value |
| --- | --- |
| Node | `^22.19.0 \|\| >=24.0.0` (tested locally on v26.13.0) |
| DSH | `engines.dsh` = `^0.3.0-rc.1`; peers for `@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-llm-pi-ai` / `@deepseek-ai/dsh-host-webserver` = `>=0.3.0-rc.1 <0.4.0-0` (tested locally on 0.3.0-rc.1) |
| React | peer `^19.0.0` (dev 19.3.1) |
| Cordis | peer `>=4.0.1-rc.1 <5.0.0 \|\| >=4.0.2 <5.0.0` (dev 4.2.0) |
| Schemastery | peer `>=3.18.1-rc.1 <4.0.0 \|\| >=3.18.2 <4.0.0` (dev 3.20.0) |
| Client injection | `dsh.client.inject` = `@deepseek-ai/dsh-client-ui-settings` / `@deepseek-ai/dsh-client-ui-slots` / `@deepseek-ai/dsh-client-locale`, `platform: web` |

Host-side peers come from DSH; `@deepseek-ai/dsh-host-webserver` is an optional peer.

## 2. Release history

| Version | Change | Real-host re-test |
| --- | --- | --- |
| `0.1.0` | Installed into a local DSH Desktop host and HMR-activated | Re-tested (the only time) |
| `0.1.1`–`0.2.5` | Local-desktop auto-sync / Web direct / standalone gateway era; all removed when `0.3.0` moved to the cloud single mode | Not re-tested |
| `0.3.0` | Cloud account-pool single mode: browser login captures cookies, cookies persisted in plain text with mode 0600, per-account token exchange, manual/auto scheduling; catalogue moved to the cloud gateway, desktop / gateway / web-token branches deleted | Not re-tested |
| `0.3.1` | Per-account points balance and 30-day history, per-account opt-in automatic check-in, draw deduplication | Not re-tested |
| `0.3.2` | Only the `package.json` `repository` field was added (for the market probe-npm ownership check); no functional change | Nothing to test |
| `0.3.3` | Persisted points/expiry cache (`src/points-cache.ts`), ledger split into "credit"/"spend" tabs with search paging, check-in moved to the console domain and now carries a CSRF token | Not re-tested |
| `0.3.4` | Non-chat catalogue filtering with an exception for `dm-auto-model/*`; the six real models folded into `dm-auto-model/text` / `dm-auto-model/mm`; reasoning tiers published per channel; the multimodal entry declares `image` input | Not re-tested |
| `0.3.5` | Per-account opt-in daily automatic draw (`autoDraw`, its own `startDailyDraw` scheduler); check-in and draw fully decoupled into separate flows, persistence directories, routes and buttons | Not re-tested |
| `0.3.6` | Catalogue sourced only from the cloud gateway (`src/desktop-catalog.ts` deleted); token exchange distinguishes `session-expired` / `unavailable` and offers re-login; points rounded to whole points and re-queried when the settings page opens; **Refresh catalog** renamed to **Refresh from DuMate** | Not re-tested |
| `1.0.0` | Adapted to DSH 0.3.0: peers narrowed to `>=0.3.0-rc.1 <0.4.0-0`, React 19, the `@deepseek-ai/dsh-client-ui-settings-plugins` injection removed in DSH 0.3.0 is dropped | Verified on a real host |
| `1.0.1` | A DuMate+ points chip in front of the composer model selector: when a `dumate` model is selected it shows the active account's available points, opens a popover listing the account pool with each balance, and its gear opens this plugin's settings dialog | Not re-tested |
| `1.0.2` | The multimodal auto model now publishes `L0`–`L2`: `dm-auto-model/mm` offers Standard / Turbo / Ultra exactly like the text channel (the latter two are membership tiers, default `L0`), the host renders the reasoning row and the tier can be switched per session; the unused `autoFixedLevel` copy key is gone (116 keys per language) | Not re-tested |

The per-version details (fields and files touched) live in [`RELEASING.md`](../RELEASING.md) §2; release records live in `CHANGELOG.md`.

## 3. Verification coverage and boundaries

**What is implemented**

- **Cloud account pool**: browser login (`playwright-core` reuses the system browser — Edge / Chrome / `DUMATE_BROWSER_PATH`), cookies persisted with mode 0600 and deduplicated by the last 6 characters of the BDUSS tail (≤50 entries), per-account token exchange (refresh 5 minutes early, shared inflight, cache cleared on 401, two-domain failover), manual pick / auto rotation.
- **Cloud model catalogue**: single source `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` (58 entries measured on this machine); ids such as `embedding` / `rerank` / `ocr` / `routing` / `image` are dropped (with `dm-auto-model/*` exempt); the six `dm-auto-model/{text|mm}.{L0|L1|L2}` entries fold into two channel entries that both publish `L0` / `L1` / `L2` (Standard / Turbo / Ultra, the latter two membership tiers, default `L0`), so the host renders the reasoning row for either channel.
- **Points and check-in/draw**: per-account official balance and 30-day history, per-account opt-in automatic check-in and automatic draw (each at most once per Beijing calendar day), independent flows / routes / buttons / deduplication.
- **Provider protocol**: `reasoning_content` / `reasoning` / `reasoning_text` → `reasoning` block, `content` → `text` block; `tools`, `assistant.tool_calls` and `tool.tool_call_id` round-trip; fragmented `delta.tool_calls` merged into SDK `tool-call` blocks; `finish_reason` mapped to `stop` / `tool-calls` / `max-tokens` / `aborted` / `error`, usage emitted before the terminal finish; missing accounts / expired tokens / upstream HTTP errors surface as a standard `finish {kind:"error"|"aborted", failure}` instead of disguised assistant text.
- **Host routes**: seven loopback routes `CATALOG_ROUTE` / `POINTS_ROUTE` / `STATUS_ROUTE` / `SAVE_ROUTE` / `CONNECT_ROUTE` / `DRAW_ROUTE` / `LOGIN_ROUTE` (the login route answers GET polling and POST start); writes require a loopback Host/Origin plus the `x-dsh-dumate-write` header.

**How it is verified (`1.0.2`)**

- `tsc -p tsconfig.json` passes under the DSH 0.3.0-rc.1 dependencies.
- `vitest run` passes 20 test files / 238 cases (`vitest.config.ts` pins `env: { TZ: "Asia/Shanghai" }`). Coverage: points snapshot cache reads/writes, corrupt-entry dropping and legacy fractional-entry normalisation, account-pool CRUD and scheduling, cookie validation/deduplication, settings whitelist and 0600, browser login flow, cloud provider protocol (reasoning/output separation, tools round-trip, fragmented tool_calls, usage/finish/abort, upstream error passthrough), seven host routes and guards, points balance/history/check-in/draw branches (including rounding and the on-open re-query), independent check-in/draw deduplication and daily scheduling, login race not polluting the token cache, cached catalogue visible at boot, client runtime inject, static probe contracts, auto-model folding and the three tiers on both channels (`1.0.2` switched the multimodal channel from a single published tier to `L0`/`L1`/`L2`, with the default still `L0`).
- `tsdown` produces `lib/index.js`, `lib/index.d.ts`, `lib/client.js`; `npm pack --dry-run --json` checks the shipped manifest.
- The contract of the 4 read-only probes is checked statically by `tests/probes.test.ts`: GET only, never prints tokens, never refreshes credentials, never writes files, all output redacted.

**Verification record**

- `1.0.0` was installed on a real DSH host and exercised end to end: real-host assembly, the browser login popup, real token exchange and real sessions all pass, following **Plugin usage** in the root README. The earlier versions (`0.1.1`–`0.3.6`) keep their "not re-tested" marks as a historical record.

**Planned / not implemented**

- Auto-continue, DSML and CLI. The image-input declaration of `dm-auto-model/mm` comes from the cloud catalogue's `modalities` field; the entry ships with `1.0.0` and is selectable, but no multimodal session was constructed separately to verify it. Unimplemented capabilities are never claimed as present.

## 4. Implementation overview

- **Connection core**: `src/provider.ts` subclasses `LlmAdapter` from `@deepseek-ai/dsh-llm`, POSTs system/user/assistant/tool-result messages plus a `tools` declaration to `<CLOUD_GATEWAY_BASE_URL>/chat/completions` and parses SSE; requests always carry `Authorization: Bearer <token>`, `X-Dumate-Client-Type: web` and `X-Dumate-Account-Id: global`. `src/index.ts` registers via `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery`, and the catalogue comes from the cloud gateway. The earlier `createProvider(...) + openAICompletionsApi()` plan was abandoned.
- **Account pool**: `src/web-session.ts` keeps per-account token runtimes (refresh 5 minutes early, shared inflight, 401 cache clear, two-domain failover, user-info reads); `src/index.ts` owns the account list and scheduling (manual = fixed active account, auto = rotation), `cloudTicket()` picks an account and hands the token to the adapter, and 401s call `invalidateAccount()` for that account only.
- **Login flow**: `src/login-service.ts` reuses the system browser through `playwright-core` (Edge / Chrome / env `DUMATE_BROWSER_PATH`), uses a fresh temporary profile per login, opens the Baidu sign-in page and captures `BDUSS` + `bce-long-term-sessionid` after sign-in. A headless host returns `no-display`.
- **Credentials & privacy**: cookies exist only between the account-pool settings file (mode 0600) and process memory; no public response echoes them. The status page projects only `uid` / `nickname` / status / active flag. Tokens are memory-only, never persisted.
- **Save & connect**: the settings file uses a closed whitelist (`enabledModelIds` / `contextBudgets` / `autoLevels` / `accountRefreshSeconds` / `accounts` / `scheduleMode` / `activeAccountId`); `SAVE_ROUTE` and `CONNECT_ROUTE` both merge-write. Account add/remove/enable/disable, active selection and scheduling go through `CONNECT_ROUTE`; writes require a loopback Host/Origin and the `x-dsh-dumate-write` header. The host entry `settingsNs` is pinned to the independent `CORDIS_ROW_ID = dsh-connect-dumate`.
- **Tabbed settings page**: the card is organised as four `role=tab` panels — Accounts / Models / Capabilities / Diagnostics. Accounts = pool table + Add account + cookie fallback + scheduling; Models = cloud catalogue entries plus the local context budget; Capabilities = account refresh interval; Diagnostics = read-only cloud connection, base URL, model count, model source and detection state.
- **Model card**: the catalogue comes from the cloud gateway, and the two auto entries are listed first; `src/context-budget.ts` keeps its rule — native maximum ≤ 200K always uses that maximum; above 200K defaults to 200K with an option for the model maximum; unknown maximum hides the budget control. The auto-tier panel splits by channel and a single-tier channel shows a "one tier only" hint instead of dead buttons.
- **Provenance in the package**: `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.en.md`, `RELEASING.md`, `docs/README.md`, `docs/README.en.md` and `docs/DESIGN.md` are all in the `package.json` `files` whitelist; `npm pack --dry-run --json` verifies the entries.

## 5. How it works

`src/index.ts` (host registration, seven loopback routes, account-pool assembly, login flow, scheduling, `cloudTicket` selection, pinned `settingsNs`) → `src/provider.ts` (`LlmAdapter` subclass, reasoning/output separation, tool calls and SSE, per-account 401 invalidation) → `src/web-session.ts` (per-account token exchange / user info / public projection, two-domain failover) → `src/login-service.ts` (playwright-core popup login, captures BDUSS + session cookies) → `src/settings-store.ts` (seven-field closed whitelist + atomic 0600 write + account dedup) → `src/catalog.ts` (cloud catalogue field parsing + budget conversion) → `src/context-budget.ts` (200K rule) → `src/connection.ts` (loopback guard); browser side `src/model-entry.tsx` (model-page slot and settings dialog) → `src/client.ts` (`inject = ["slots", "locale"]`, locale / keyed slots / settings.models.footer wiring) → `src/model-card.tsx` (Accounts/Models/Capabilities/Diagnostics tabs, 404/503 backoff retry) → `src/card-state.ts` (draft/budget/explicit-save state machine); `src/points-api.ts` (upstream points/history/check-in/draw calls) → `src/points-service.ts` (separate check-in and draw flows) → `src/points-cache.ts` (persisted points snapshot cache). `src/credentials.ts` and `src/native-modality.ts` handle redaction and the "to verify" stance respectively. All source files carry the three-field headers required by `DESIGN.md` §5.3.

## 6. Read-only probes (implemented)

| Script | Evidence collected |
| --- | --- |
| `scripts/probe-models.mjs` | Historical upstream catalogue shape: 28 models / 16 `cli`, credit multipliers, reasoning tiers, multimodal flags, context/output limits |
| `scripts/probe-credits.mjs` | Redacted aggregate shape of points balance and multipliers; no historical values fixed |
| `scripts/probe-account.mjs` | Local-credential reachability check (`uin` / nickname shown as `<uin>` / `<nickname>`); no point values recorded |
| `scripts/probe-local-endpoint.mjs` | Read-only reachability of the local DuMate loopback endpoint / version shape (item 4 of the user evidence still pending, see [`DESIGN.md`](./DESIGN.md) §4) |

Common contract: **GET only**, **never prints tokens or credentials**, **never calls credential-refresh endpoints**, **never writes files**, **all output redacted**. Node's built-in `fetch` only; the base URL comes from an environment variable, and the probe exits without doing anything when it is unset. `tests/probes.test.ts` checks this contract statically.

## 7. Measured data (desensitised)

- A historical upstream `/v3/config` payload returned **200 with 28 models**, of which **16 were `cli` models**, with credit multipliers, context/output limits, reasoning tiers and multimodal flags. **Those numbers are historical evidence**; it is not the current catalogue size.
- The live cloud catalogue `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` with `Authorization: Bearer <token>` returned **200 with 58 entries** (measured on this machine, 2026-12-12), each with `limit{input,output}`, `modalities{input,output,tool_result}` and `thinking{mode,levels?,default_effort?}`; 35 entries remain after non-chat filtering.
- DuMate sign-in uses the Baidu account system (`login.bce.baidu.com` SMS / account / QR + sub-users), with identity held by `BDUSS` plus `console.bce.baidu.com` session cookies; the user-info endpoint `GET /api/dumate/user/info` returns `{uid,nickname}`.
- When signed out, both `dumate.baidu.com/api/dumate/app/token/get` and `/api/dumate/user/info` return 401 `{"code":10001,"message":"登录已经过期"}` (Chrome evidence, re-verified 2026-12-13); the legacy `www.dumate.cn` now 301-redirects here.

The full desensitised record and how each item was obtained live in [`DESIGN.md`](./DESIGN.md) §4; this file keeps only the auditable aggregate numbers and field shapes.

## 8. Directory layout

```text
.
├── LICENSE
├── README.md
├── README.en.md
├── THIRD_PARTY_NOTICES.md
├── RELEASING.md
├── docs/
│   ├── README.md           this file: release history, compatibility, implementation and measurements
│   ├── README.en.md        English version
│   └── DESIGN.md           design facts, desensitised measurements, §5.3 attribution
├── package.json
├── tsconfig.json
├── tsdown.config.ts
├── vitest.config.ts
├── cordis.patch.yml
├── src/                    20 implementation files
│   ├── index.ts            provider.ts        catalog.ts
│   ├── web-session.ts      login-service.ts   settings-store.ts
│   ├── card-state.ts       contract.ts        context-budget.ts
│   ├── locale.ts           client.ts          connection.ts
│   ├── model-card.tsx      model-entry.tsx    model-style.ts
│   ├── credentials.ts      native-modality.ts points-api.ts
│   ├── points-cache.ts     points-service.ts
├── tests/                  20 *.test.ts files (238 cases)
├── scripts/                probe-models.mjs / probe-credits.mjs
│                           probe-account.mjs / probe-local-endpoint.mjs
├── lib/                    build output (git-ignored, shipped by files)
└── .gitignore
```