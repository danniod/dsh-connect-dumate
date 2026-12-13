# dsh-connect-dumate

> Connect DeepSeek Harness (DSH) to **DuMate (Baidu Dazi)** cloud models. Since `0.3.0` this is a **cloud account-pool single mode**: no local DuMate desktop app and no standalone gateway configuration. From `1.0.0` it targets **DSH 0.3.0** (`engines.dsh ^0.3.0-rc.1`, peer `>=0.3.0-rc.1 <0.4.0-0`, React 19).

## Cloud account pool

The plugin manages DuMate login credentials (cookies) in an account pool, exchanges them for short-lived model tokens on demand, and streams completions directly from the DuMate cloud gateway `https://dumate-svc.baidu.com/gateway/apis/v1`.

- **Add account**: click **Add account** on the Accounts tab. The plugin launches your system browser via `playwright-core`, opens the Baidu sign-in page (`login.bce.baidu.com`), waits for sign-in (SMS / account / QR / sub-user), then captures the `BDUSS` and session cookies into the pool. Browser sign-in requires a graphical session.
- **Credential storage**: cookies are written in plain text to `~/.dsh/dsh-connect-dumate.settings.json` (mode 0600), matching dumate2api's `data/web-accounts.json` approach. Cookie values are never echoed in public responses, logs or the status page; the UI shows only the nickname.
- **Token management**: each account exchanges cookies for a model token at `www.dumate.cn/api/dumate/app/token/get` (refresh 5 minutes early, concurrent refresh deduplicated, cache cleared on 401), with two-domain failover (`www.dumate.cn` and `console.bce.baidu.com`).
- **Scheduling**: configure **Manual pick / Auto rotate** on the settings page. Manual mode fixes the active account; auto mode rotates starting from the active account.
- **Model catalogue**: sourced only from the cloud gateway `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` (authenticated with a token exchanged from the account pool; 58 entries measured on this machine). The plugin no longer inspects the local DuMate desktop app or reads its `opencode.json`. The host fetches it at startup and on every model re-discovery; the **Refresh from DuMate** button on the Models tab (POST `CATALOG_ROUTE` with the `x-dsh-dumate-write` header) forces a re-fetch. Parsing drops non-chat ids such as `embedding` / `rerank` / `ocr` / `routing` / `image` (`dm-auto-model/*` is exempt because the folded entries are built from it) and keeps text-output models only. On failure the previous catalogue is kept, `model-text` is used as the fallback, and the card names the reason (no usable account / session expired / upstream unavailable). Listing does not guarantee cloud access.
- **Auto models**: the six real cloud `dm-auto-model/{text|mm}.{L0|L1|L2}` entries fold into two selectable entries — `dm-auto-model/text` (auto · text) and `dm-auto-model/mm` (auto · multimodal). The channel is chosen at the model level, and the reasoning row only offers tiers that channel actually has: text publishes Standard / Turbo / Ultra (Turbo and Ultra are membership tiers), while the three multimodal tiers are identical in the cloud catalog, so only one is published and the host hides the reasoning row. Each entry stores its own tier.

Cloud transport is independently implemented with reference to [dumate2api web-pool.js / login-browser.js / accounts.js / dumate-web.js (MIT)](https://github.com/wearetheone777/dumate2api/blob/db5c43483334618139464cc467bd28cf7a678004/); cookie management and the account pool live in the plugin's own settings file and share no data with dumate2api.

### Points and daily check-in

Open the account panel to request the official balance and recent history (30 days, first page of up to 50 credits and 50 debits). An unknown balance is distinct from zero; balance changes are not converted into ledger entries. Daily check-in is opt-in per account and runs only while the host is running and the account is enabled.

The points balance and the expiring balance are always rounded to whole points for display (the official API returns fractions, and the persisted snapshot only stores integers). Every time the settings page opens, the card asks the host to re-query: the host concurrently fetches the latest balance and nearest expiry for the current account pool and returns the refreshed public projection. If the upstream call fails, the previous persisted snapshot stays on screen — not "unknown", and no error is shown.

Check-in and drawing are now fully decoupled: each account has separate **Check in now** and **Draw now** buttons that hit separate backend routes and maintain separate deduplication records; automatic check-in and automatic draw run on independent schedules and never call each other, both off by default and enabled per account. Each account shows the latest points won (including zero), or indicates a skipped draw, a non-points prize, or an unconfirmed result. The plugin draws at most once per account per Beijing calendar day and does not claim physical prizes for you.

- The draw requires a login: no draw was made. Sign in again via **Add account**, then select **Draw now**.
- Remaining draws could not be checked: no draw was made. Select **Draw now** to retry later.
- Unconfirmed result (including older records): it is unclear whether a draw chance was used. The plugin will not retry automatically that day. Check your remaining draws on the official page.

## Positioning and current state

A DSH connector plugin that exposes DuMate cloud models to the DSH model picker, with an account-pool page and a per-model local context budget.

- **IMPLEMENTED**: 20 files under `src/`, 18 test files (216 cases), a `tsdown` build producing `lib/`, a verified `npm pack --dry-run` manifest, and 4 read-only probes. `0.3.0` ships the cloud account pool (browser login, cookie persistence, per-account token exchange, manual/auto scheduling); `0.3.1` adds per-account points balance/history queries, opt-in daily check-in; `0.3.3` adds a persisted points/expiry cache, tabbed ledger search and a check-in CSRF fix; `0.3.4` adds non-chat catalogue filtering and two-channel auto-model folding (per-channel tiers, three text tiers of which two are membership); `0.3.5` adds a per-account opt-in daily automatic draw independent from check-in; `0.3.6` rounds the balance and expiring balance to whole points, re-queries them whenever the settings page opens, and renames **Refresh catalog** to **Refresh from DuMate** (now reading the live cloud catalogue); `1.0.0` adapts to DSH 0.3.0 — peers narrowed to `>=0.3.0-rc.1 <0.4.0-0`, React 19, and the `@deepseek-ai/dsh-client-ui-settings-plugins` injection removed in DSH 0.3.0 is dropped.
- **Real-host verification boundary**: `0.1.0` was installed into a local DSH Desktop host and HMR-activated; `0.1.1`–`0.2.5` were local-desktop / Web / gateway era releases and **none was re-tested on a real host**. `0.3.0`, the `0.3.1`–`0.3.3` points/check-in work, the `0.3.4` auto-model folding, the `0.3.5` automatic draw and the `0.3.6` rounding/on-open refresh are covered by typecheck, 216 offline unit tests and the tsdown build; the DSH 0.3.0 compatibility of `1.0.0` is covered by typecheck under 0.3.0-rc.1 dependencies, 216 offline unit tests, the tsdown build and the `npm pack` manifest. Real host assembly is still unverified — verify with the Usage section after installing.
- **IMPLEMENTED (protocol)**: `src/provider.ts` maps `reasoning_content` / `reasoning` / `reasoning_text` to a separate `reasoning` block and `content` to a `text` block, forwards `tools`, `assistant.tool_calls` and `tool.tool_call_id`, merges fragmented `delta.tool_calls` into SDK `tool-call` blocks, maps `finish_reason` to `stop` / `tool-calls` / `max-tokens` / `aborted` / `error`, and emits usage before the terminal finish. Missing accounts, expired tokens and upstream HTTP errors are reported as a standard `finish {kind:"error"|"aborted", failure}` instead of disguised assistant text.
- **PLANNED / NOT IMPLEMENTED**: real-host verification of multimodal behaviour, auto-continue, DSML and CLI. The multi-model catalogue and per-channel auto models are implemented (offline unit tests plus the build); the image-input declaration for `dm-auto-model/mm` comes from the desktop `modalities` field and, like every other model, is not yet re-tested on a real host. Unverified capabilities are never claimed as verified.

| File | Purpose |
| --- | --- |
| `LICENSE` | Full MIT text for this project (`Copyright (c) 2026 dannio`) |
| `THIRD_PARTY_NOTICES.md` | 8 reference projects (5 conceptual provenance items + 3 implementation references), licences, and separate Apache-2.0 §4 compliance |
| `README.md` / `README.en.md` | Bilingual project docs and the two acknowledgement categories (equally complete) |
| `RELEASING.md` | Release process with "verify provenance & acknowledgements" as a blocking step |
| `docs/DESIGN.md` | Design facts, desensitised measurements, §5.3 source-header standard and per-file ownership |
| `package.json` / `tsconfig.json` / `tsdown.config.ts` / `vitest.config.ts` | Dependency, typecheck, build and test configuration |
| `cordis.patch.yml` | Minimal host-bundle `insert` |
| `src/` | Host entry, provider, account-pool token exchange, browser login, catalogue, context budget, settings store, client wiring, model card, copy, points queries and check-in/draw |
| `tests/` | 216 cases: points snapshot cache reads/writes, corrupt-entry dropping and legacy fractional-entry normalisation, account-pool CRUD and scheduling, cookie validation/deduplication, settings whitelist and 0600, browser login flow, cloud provider protocol (reasoning/output separation, tools round-trip, fragmented tool_calls, usage/finish/abort, upstream error passthrough), seven host routes and guards, points balance/history/check-in/draw branches (including rounding and the on-open re-query), independent check-in/draw deduplication and daily scheduling (including a separate automatic draw scheduler), login race not polluting token cache, cached catalogue visible at boot, runtime client inject, static probe contracts |
| `scripts/probe-*.mjs` | 4 read-only probes (no token output, no credential refresh, no writes) |
| `.gitignore` | Ignores `node_modules`, `lib/`, credentials and logs |

## Implementation overview

- **Connection core**: `src/provider.ts` subclasses `LlmAdapter` from `@deepseek-ai/dsh-llm`, POSTs system/user/assistant/tool-result messages plus a `tools` declaration to `<CLOUD_GATEWAY_BASE_URL>/chat/completions` and parses SSE. Requests always carry `Authorization: Bearer <token>`, `X-Dumate-Client-Type: web` and `X-Dumate-Account-Id: global`. `src/index.ts` registers via `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery`; the catalogue comes from the desktop configuration. The earlier `createProvider(...) + openAICompletionsApi()` plan was abandoned.
- **Account pool**: `src/web-session.ts` keeps per-account token runtimes (refresh 5 minutes early, shared inflight, 401 cache clear, two-domain failover, user-info reads); `src/index.ts` owns the account list and scheduling (manual = fixed active account, auto = rotation), `cloudTicket()` picks an account and hands the token to the adapter, and 401s call `invalidateAccount()` for that account only.
- **Login flow**: `src/login-service.ts` reuses the system browser through `playwright-core` (Edge / Chrome / env `DUMATE_BROWSER_PATH`), uses a fresh temporary profile per login, opens the Baidu sign-in page and captures `BDUSS` + `bce-long-term-sessionid` after sign-in. A headless host returns `no-display`.
- **Credentials & privacy**: cookies exist only between the account-pool settings file (mode 0600) and process memory; no public response echoes them. The status page projects only `uid` / `nickname` / status / active flag. Tokens are memory-only, never persisted.
- **Save & connect**: the settings file uses a closed whitelist (`enabledModelIds` / `contextBudgets` / `autoLevels` / `accountRefreshSeconds` / `accounts` / `scheduleMode` / `activeAccountId`); `SAVE_ROUTE` and `CONNECT_ROUTE` both merge-write. Account add/remove/enable/disable, active selection and scheduling go through `CONNECT_ROUTE`; writes require a loopback Host/Origin and the `x-dsh-dumate-write` header. The host entry `settingsNs` is pinned to the independent `CORDIS_ROW_ID = dsh-connect-dumate`.
- **Tabbed settings page**: the card is organised as four `role=tab` panels — Accounts / Models / Capabilities / Diagnostics. Accounts = pool table + Add account + scheduling controls; Models = desktop catalogue entries plus the local context budget; Capabilities = account refresh interval; Diagnostics = read-only cloud connection, base URL, model count and detection state.
- **Model card**: the catalogue comes from the desktop configuration; `src/context-budget.ts` keeps its rule — native maximum ≤ 200K always uses that maximum; above 200K defaults to 200K with an option for the model maximum; unknown maximum hides the budget control.
- **Provenance in the package**: `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.en.md`, `RELEASING.md` and `docs/DESIGN.md` are all in the `package.json` `files` whitelist; `npm pack --dry-run --json` verifies the entries.

## Install & build

- Environment: Node `^22.19.0 || >=24.0.0` (tested locally on v26.13.0); **DSH `^0.3.0-rc.1`** (`engines.dsh`, peer `>=0.3.0-rc.1 <0.4.0-0`, tested locally on 0.3.0-rc.1); host-side peers come from DSH.
- Local development: `pnpm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`. The repo is managed with pnpm (`pnpm-lock.yaml` is tracked); install dependencies with `pnpm install --frozen-lockfile`.
- `npm run build` produces `lib/index.js`, `lib/index.d.ts`, `lib/client.js`; `lib/` is git-ignored but included by `files`.
- As requested, the plugin is **packaged only in the project directory** and installed by the user; it never writes to host / profile directories. The DSH 0.3.0 compatibility of `1.0.0` is covered by typecheck under 0.3.0-rc.1 dependencies, 216 unit tests and the build; real host assembly is still pending — verify with the Usage section after installing.

## Configuration

| Key | Meaning | Status |
| --- | --- | --- |
| `accounts` | Cloud account-pool array (`id` / `cookie` / `enabled` / `uid` / `nickname` / `lastUsedAt` / `lastError` / `createdAt`); cookies written in plain text to `~/.dsh/dsh-connect-dumate.settings.json` (mode 0600, ≤50 entries, ≤65536 chars each, deduplicated by last-6 BDUSS tail); public responses carry a redacted projection only | IMPLEMENTED (0.3.0) |
| `scheduleMode` | Scheduling: `manual` (fixed active account) / `auto` (rotate from the active account); a settings-page option | IMPLEMENTED (0.3.0) |
| `activeAccountId` | Active account id for manual mode; defaults to the first usable account | IMPLEMENTED (0.3.0) |
| `enabledModelIds` | Enabled-model list, saved explicitly by the card; only saved selections are offered; absent or empty means no selectable models (the catalogue comes from the desktop configuration) | IMPLEMENTED |
| `contextBudgets` | Per-model local DSH context budget; only the "model maximum" tier is stored, the default or 200K tier is omitted | IMPLEMENTED |
| `autoLevels` | Per-channel default tier for the auto entries, shaped `{ text: "L0"\|"L1"\|"L2", mm: same }`; defaults to `{text:"L0",mm:"L0"}`; the legacy `autoModel: {track,level}` shape and `autoModel` key are still readable, but writes always use the new key | IMPLEMENTED |
| `accountRefreshSeconds` | Account status refresh interval (seconds); tiers `0` (off) / `15` / `30` / `60` / `300`, default `60`; with `0` the Accounts tab still refreshes manually | IMPLEMENTED |
| `DUMATE_BROWSER_PATH` | Browser executable for built-in login; falls back to Edge / Chrome detection, then the `playwright-core` Chromium | IMPLEMENTED (0.3.0) |
| `connection` / `source` / `accounts` / `login` | Public snapshot fields of `STATUS` / `CATALOG`: `connection` = `{mode:"cloud",baseUrl,configured,accountCount,activeAccountId}`, `accounts` = public account projection array, `login` = login-flow state (idle/running/success/failed) | IMPLEMENTED (0.3.0) |
| `autoCheckIn` | Per-account option: enable daily automatic check-in (check-in only, no draw) for that account, off by default; runs only while the host is running and the account is enabled, at most once per Beijing calendar day | IMPLEMENTED (0.3.1) |
| `autoDraw` | Per-account option: enable daily automatic draw, off by default; runs on an independent scheduler from automatic check-in, only while the host is running and the account is enabled, at most once per Beijing calendar day, reusing the draw flow's daily deduplication | IMPLEMENTED (0.3.5) |
| `lastDraw` / points route | `lastDraw` in the public account projection is the most recent draw result (points / non-points prize / skipped / unconfirmed / login required / status unavailable); `POINTS_ROUTE` queries the official balance and 30-day history per account (first page of up to 50 credits and 50 debits); `DRAW_ROUTE` triggers draws independently of the `checkInNow` action on `CONNECT_ROUTE` | IMPLEMENTED (0.3.1) |
| Reasoning/output separation and tool calls | `reasoning_content` → `reasoning`, `content` → `text`, forwards `tools` and `tool_calls` round-trips, merges fragments into SDK `tool-call`, maps `finish_reason` | IMPLEMENTED (not real-host verified) |
| Errors are not disguised as chat text | Missing accounts / expired tokens / upstream HTTP errors (incl. 401/429 message/code/Retry-After) are reported as a standard `finish error` / `aborted` | IMPLEMENTED (not real-host verified) |

## Usage

Install the plugin → open **Settings → Models → DuMate → More settings** → Accounts tab → **Add account** → complete Baidu sign-in in the browser popup → the plugin captures the cookie, adds the account and shows the nickname → choose **Manual pick / Auto rotate** and the active account → Save. The DSH model picker shows a DuMate group; pick an enabled model to chat. The first inference verifies the token against the cloud. Accounts can be disabled / removed; the auto-refresh interval is adjusted on the Capabilities tab (default 60s; off/15/30/60/300). The Diagnostics tab shows read-only cloud connection state. **`1.0.0` has not been re-tested on a real host**: the account pool, token exchange and cloud streaming are covered by offline unit tests; the real login popup and real chat sessions still need verification after install. No host directories are written and no real chat completion is initiated.

## Read-only probes (implemented)

| Script | Evidence collected |
| --- | --- |
| `scripts/probe-models.mjs` | Historical upstream catalogue shape: 28 models / 16 `cli`, credit multipliers, reasoning tiers, multimodal flags, context/output limits |
| `scripts/probe-credits.mjs` | Redacted aggregate shape of points balance and multipliers; no historical values fixed |
| `scripts/probe-account.mjs` | Local-credential reachability check (`uin` / nickname shown as `<uin>` / `<nickname>`); no point values recorded |
| `scripts/probe-local-endpoint.mjs` | Read-only reachability of the local DuMate loopback endpoint / version shape (item 4 of the user evidence still pending, see `docs/DESIGN.md` §4) |

Common contract: **GET only**, **never prints tokens or credentials**, **never calls credential-refresh endpoints**, **never writes files**, **all output redacted**. Node's built-in `fetch` only; the base URL comes from an environment variable, and the probe exits without doing anything when it is unset. `tests/probes.test.ts` checks this contract statically.

## Measured data (desensitised)

- A historical upstream `/v3/config` payload returned **200 with 28 models**, of which **16 were `cli` models**, with credit multipliers, context/output limits, reasoning tiers and multimodal flags. **Those numbers are historical evidence**; it is not the current catalogue size.
- DuMate sign-in uses the Baidu account system (`login.bce.baidu.com` SMS / account / QR + sub-users), with identity held by `BDUSS` plus `console.bce.baidu.com` session cookies; the user-info endpoint `GET /api/dumate/user/info` returns `{uid,nickname}`.
- When signed out, both `www.dumate.cn/api/dumate/app/token/get` and `/api/dumate/user/info` return 401 `{"code":10001,"message":"登录已经过期"}` (Chrome evidence). Full record in `docs/DESIGN.md` §4.

## How it works

`src/index.ts` (host registration, six loopback routes, account-pool assembly, login flow, scheduling, `cloudTicket` selection, pinned `settingsNs`) → `src/provider.ts` (`LlmAdapter` subclass, reasoning/output separation, tool calls and SSE, per-account 401 invalidation) → `src/web-session.ts` (per-account token exchange / user info / public projection, two-domain failover) → `src/login-service.ts` (playwright-core popup login, captures BDUSS + session cookies) → `src/settings-store.ts` (seven-field closed whitelist + atomic 0600 write + account dedup) → `src/catalog.ts` (upstream field parsing + budget conversion) → `src/context-budget.ts` (200K rule) → `src/connection.ts` (loopback guard); browser side `src/client.ts` (`inject = ["slots", "locale"]`, locale / keyed slots / settings.models.footer wiring) → `src/model-card.tsx` (Accounts/Models/Capabilities/Diagnostics tabs, 404/503 backoff retry) → `src/card-state.ts` (draft/budget/explicit-save state machine). `src/credentials.ts` and `src/native-modality.ts` handle redaction and the "to verify" stance respectively. All source files carry the three-field headers required by `docs/DESIGN.md` §5.3.

## Directory layout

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
├── tests/                  18 *.test.ts files
├── scripts/                probe-models.mjs / probe-credits.mjs
│                           probe-account.mjs / probe-local-endpoint.mjs
├── lib/                    build output (git-ignored)
└── .gitignore
```

## Acknowledgements

This project builds on the following open-source work, split into two categories plus the implementation references; the full list and licence obligations live in `THIRD_PARTY_NOTICES.md`. The Chinese README is equally complete.

### Reference for the connection core

- **`dsh-dumate-connect`** (MIT, Copyright (c) Corrine Hu) — connection core for bringing the DuMate desktop app into DSH, local credentials and provider registration. The repository is not public / the link is unverified (404 in practice), so no unverified URL is cited.
- **`dumate2api`** (MIT, Copyright (c) 2026 dumate2api contributors) — https://github.com/wearetheone777/dumate2api : endpoint shape of the DuMate-to-OpenAI/Anthropic/Google gateway; `0.3.0` references its `src/web-pool.js`, `src/login-browser.js` and `src/accounts.js` (`db5c434`) for cloud token exchange, browser-login cookie capture and account-cookie persistence respectively; `0.3.1` references its `src/dumate-web.js` (`db5c434`) for the points balance/history/check-in interface paths.
- **`corrinehu/dsh-workbuddy-connect`** (MIT, Copyright (c) 2026 Corrine Hu) — user-specified implementation reference for the connection core; the repository is not public / the link is unverified (404 in practice), so no URL is fabricated.
- Together these define the connection-core evidence scope: cloud inference gateway, token-exchange protocol, browser login and read-only credentials.

### Baseline for the plugin appearance and structure

- **`dsh-connect-trae`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-trae : plugin directory skeleton, host registration flow, model management card, bilingual README and release-doc organisation.
- **`dsh-subagent-default-model`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-subagent-default-model : reference for subagent default model settings and model metadata presentation.
- **`dingminhua/dsh-connect-workbuddy`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-workbuddy : user-specified appearance baseline; per-model `contextBudgets`, `Math.min` clamping in `effectiveContextBudget`, 404/503 backoff retry and the `fieldset` radio layout are also referenced from its installed version; its `THIRD_PARTY_NOTICES.md` lists `dsh-connect-trae` as its appearance baseline, so the "trae look" is aligned through that chain.
- **`dsh-connect-doubao`** (MIT, Copyright (c) 2026 Wahwayhale) — https://github.com/Wahwayhale/dsh-connect-doubao : corroborating source for the loopback route guard and the plugin-owned settings-file writes cited by `src/index.ts` / `src/settings-store.ts`; registered because those source headers cite it.
- Together these four define how the plugin looks and is laid out: client wiring, card fields and local budget controls, configuration layering, documentation skeleton.

### Notes

- **`dsh-codex-connect`** (Apache License 2.0) — https://github.com/franksong2702/dsh-codex-connect : **indirectly referenced** via `dsh-dumate-connect` for DSH plugin structure and provider registration; the only non-MIT reference. This project does not copy or modify its source, and still complies with Apache-2.0 §4 separately in `THIRD_PARTY_NOTICES.md` section 3: retained notices, NOTICE statement, no-modification statement, no patent/trademark dilution.
- Acknowledgements are provenance facts, not endorsements; this project packages none of the above projects' source or binaries.

## Third-party open-source dependencies

- Runtime: `playwright-core` (built-in login in `src/login-service.ts`, installed with the npm package), `@deepseek-ai/dsh-llm`, `@deepseek-ai/schemastery` (imported by `src/index.ts` / `src/provider.ts`), `react` 19 (`src/model-card.tsx`); plus host peers `@deepseek-ai/cordis`, `@deepseek-ai/dsh-host-webserver` (optional), `@deepseek-ai/dsh-llm-pi-ai`, `@earendil-works/pi-ai`.
- Development/build: `typescript` 5.9.3, `tsdown` 0.22.2, `vitest` 4.1.8, `@types/node` 22.20.0, `@types/react` 19.3.3; typecheck/test use versions matching DSH 0.3.0 — `@deepseek-ai/dsh-llm` / `@deepseek-ai/dsh-llm-pi-ai` / `@deepseek-ai/dsh-host-webserver` 0.3.0-rc.1, `@deepseek-ai/cordis` 4.2.0, `@deepseek-ai/schemastery` 3.20.0, `@earendil-works/pi-ai` 1.9.0, `react` 19.3.1.
- The 4 probes use only Node built-ins. Each dependency carries its own licence through its npm package; references and licences are consolidated in `THIRD_PARTY_NOTICES.md`.

## Licence

This project is released under the **MIT License**, `Copyright (c) 2026 dannio`; full text in `LICENSE`.
Third-party licence obligations and the Apache-2.0 §4 statement are in `THIRD_PARTY_NOTICES.md`; both ship with the package.
