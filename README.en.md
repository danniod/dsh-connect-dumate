# dsh-connect-dumate

> Connect DeepSeek Harness (DSH) to the models of a locally installed **DuMate (Baidu Dazi)** desktop app.

## Positioning and current state

This is a DSH connector plugin: it reuses the credentials of an already signed-in local DuMate desktop app and its loopback proxy and exposes its models to the DSH model picker under a local DSH context budget. The model-management card shows a compact row: name / id, credit multiplier, maximum context and the per-model local budget.

- **IMPLEMENTED**: 14 files under `src/`, 13 test files (89 cases), a `tsdown` build producing `lib/`, a verified `npm pack --dry-run` manifest, and 4 read-only probes.
- **Real-host verification and boundary**: `0.1.0` was installed into the local DSH Desktop profile, HMR-activated, and `/api/dsh-connect-dumate/status` returned 200. That smoke test exposed two defects: the client module declared `inject` with four npm package names while the host fiber gate checks runtime service names (`slots` / `locale`), so the module stayed pending and no settings page appeared; and there was no GUI connection entry, so the empty catalogue was dropped by the host `buildModelCatalog` and the model picker had no DuMate group. `0.1.1` fixes both (runtime service names, connection form, public catalogue cache and `llm/adapters-updated` publication); `0.2.0` goes further and automatically reads the signed-in local DuMate account state, live points, current Inapp Key and runtime model catalogue at startup, with no manual entry. As requested, **each repair is packaged only in the project directory for the user to install; none of 0.1.1, 0.2.0, 0.2.1, 0.2.2 or 0.2.3 has been re-tested on a real host**. The auto-sync chain is covered by offline unit tests, read-only local evidence and same-scenario isolated rendering.
- **IMPLEMENTED (0.2.1 protocol completion)**: `src/provider.ts` maps `reasoning_content` / `reasoning` / `reasoning_text` to a separate `reasoning` block and `content` to a `text` block, forwards `tools`, `assistant.tool_calls` and `tool.tool_call_id`, and merges streamed `delta.tool_calls` fragments into an SDK `tool-call` block; `finish_reason` maps to `stop` / `tool-calls` / `max-tokens` / `aborted` / `error`, with usage emitted before the terminal finish; missing configuration, transport failures and upstream HTTP errors (e.g. 429) are reported as a standard `finish {kind:"error"|"aborted", failure}` instead of being disguised as assistant text.
- **PLANNED / NOT IMPLEMENTED**: multimodal capability verification, image input, auto-continue, account pools, DSML and CLI support. None of these is claimed as available. Local auto discovery targets macOS with a signed-in desktop app; other platforms or a stopped app keep the manual fallback.

| File | Purpose |
| --- | --- |
| `LICENSE` | Full MIT text for this project (`Copyright (c) 2026 dannio`) |
| `THIRD_PARTY_NOTICES.md` | 8 reference projects (5 conceptual provenance items + 3 implementation references), licences, and separate Apache-2.0 §4 compliance |
| `README.md` / `README.en.md` | Bilingual project docs and the two acknowledgement categories (equally complete) |
| `RELEASING.md` | Release process with "verify provenance & acknowledgements" as a blocking step |
| `docs/DESIGN.md` | Design facts, desensitised measurements, §5.3 source-header standard and per-file ownership |
| `package.json` / `tsconfig.json` / `tsdown.config.ts` / `vitest.config.ts` | Dependency, typecheck, build and test configuration |
| `cordis.patch.yml` | Minimal host-bundle `insert` |
| `src/` | Host entry, provider, catalogue parsing, credential redaction, state machine, context budget, settings store, client wiring, model card, copy |
| `tests/` | 89 cases: catalogue fields, context-budget rules, 404/503 retry state machine, read-only credentials, provider protocol (including SDK `BlockAssembler` assembly of reasoning/output separation, tools round-trip, fragmented tool_calls, usage/finish/abort), four host routes and guards, connection-form credential isolation, cached catalogue visible at boot and last-good, independent row id and budget persistence, runtime client inject, static probe contracts, a real `LlmRuntime` seam (tools reach the adapter, SDK message constructors, `BlockAssembler` assembly), plus local discovery (whole rotated-log scan, per-key loopback validation, public account projection, live points, catalogue filtering and `/provider` fallback) |
| `scripts/probe-*.mjs` | 4 read-only probes (no token output, no credential refresh, no writes) |
| `.gitignore` | Ignores `node_modules`, `lib/`, credentials and logs |

## Implementation overview

- **Connection core**: `src/provider.ts` subclasses `LlmAdapter` from `@deepseek-ai/dsh-llm`, POSTs system/user/assistant/tool-result messages plus a `tools` declaration to `<DUMATE_BASE_URL>/chat/completions` and parses SSE. On the response side it splits `reasoning_content` from `content` into `reasoning` / `text` blocks, assembles fragmented `delta.tool_calls` into `tool-call` blocks, and emits the finish reason and usage according to `finish_reason`. `src/index.ts` registers via `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery`, owns `CONNECT_ROUTE`, the cached catalogue and a serial startup sync of the local DuMate state, and republishes `llm/adapters-updated` through the adapter handle's `replace`; every provider request merges `attributionHeaders()`. The earlier `createProvider(...) + openAICompletionsApi()` plan was abandoned.
- **Model-management card (field shape from historical local evidence)**: a historical upstream call returned **28 models (16 `cli` models)** with **credit multipliers, reasoning tiers, multimodal flags and context/output limits**; the reference implementation discards everything except `id/name/tokens`. `src/catalog.ts` keeps the full field set, while `src/model-card.tsx` shows only 4 columns (Enable / Model / Maximum context / Local DSH budget): name, id, multiplier and CLI marker share one cell, and the reasoning, multimodal and output-limit columns are gone. **Refresh is a draft operation and requires an explicit save**; identity is always `provider + model id`, and the display name (including the ` · x<multiplier>` suffix) never participates in mapping. `src/context-budget.ts` fixes the rule: a native maximum of 200K or less always uses that maximum; above 200K the default is 200K and the only alternative is the model maximum; an unknown maximum hides the budget control and omits `contextWindow` from discovery. Budgets persist per model and feed the `contextWindow` reported by `registerModelDiscovery`; no 500K tier was added. The radios are laid out in a `fieldset` with `flex-wrap` so narrow rows wrap cleanly. In 0.2.0 auto mode the catalogue comes from the local runtime `opencode.json` (43 entries filtered and de-duplicated to 16 unique chat model ids); missing fields are never guessed.
- **Credentials and privacy**: no login flow, no credential refresh, no writes to credential files, no token or header values printed; `uin` and nicknames are replaced with `<uin>` / `<nickname>`. Catalogue GETs use a read-only path gate, attribution headers, a timeout, `redirect: "error"` and `cache: "no-store"`; failures return a categorised message only. Auto discovery reads only the env dump in `electron.log`, the public login state in `auth.json` and the runtime config; it never reads cookies, `.cookie-key` or any database.
- **Save and connect**: the plugin-owned settings file uses a five-field closed allowlist (`enabledModelIds` / `contextBudgets` / `baseUrl` / `cachedModels` / `cachedAt`). `SAVE_ROUTE` and `CONNECT_ROUTE` both merge a patch, so saving selections never erases the connection config or the cached catalogue; writes require a loopback Host/Origin and the `x-dsh-dumate-write` header. It does not depend on unverified `settingsScope.set` semantics. The host entry pins `settingsNs` to the independent `CORDIS_ROW_ID = dsh-connect-dumate` instead of deriving it from the Loader entry id.
- **Connection form and catalogue cache** (new in 0.1.1): the settings page accepts a loopback base URL and Inapp Key → `CONNECT_ROUTE` writes both into the current `process.env` (the key is **memory only**: never persisted, printed or echoed; re-enter it after a host restart) → an upstream `/v3/config` GET follows. On success the **public** base URL and model metadata are cached to the settings file; at boot `adapter.setCatalog(cachedModels)` runs *before* `registerAdapter`, so the host `listModels` is non-empty from the first moment. A changed catalogue republishes `llm/adapters-updated` through the adapter handle's `replace`, which is what makes the GUI picker drop its cached catalogue; a failed or unconfigured refresh keeps the last-good cache and returns a categorised error only. The local runtime config is now the authoritative catalogue source; the manual form remains the fallback when auto discovery is unavailable, and no static catalogue is hard-coded.
- **Local auto sync** (new in 0.2.0): on macOS, startup runs `src/local-discovery.ts`, which scans at most 3 rotated `electron.log` files newest-first (up to 8 MiB of full text each), extracts Inapp Key candidates and loopback ports in 52000..52999, and validates each over a GET `/health` (200 + JSON + `controlPlane` / `opencode`). It then reads the runtime XDG `opencode.json` for the catalogue, `auth.json` for the public login state, and `/api/dumate/points/quota_overview` + `/remaining` for live points. The Key is **written only into process memory**, never persisted, printed or echoed; account identity is always the `<uin>` / `<nickname>` placeholders; points and account live only in memory, never in the settings file. `STATUS` / `CATALOG` add the public `account` / `credits` / `connection` / `source` snapshots; the card shows login state, available points and an "Auto-sync local DuMate" button (`{auto:true}` restores auto mode from a manual fallback). Concurrent syncs are serialised; failures keep the last-good cache and a categorised error, and a Key rotation after a DuMate restart is recovered by the next sync.
- **Provenance ships with the package**: `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.en.md`, `RELEASING.md` and `docs/DESIGN.md` are in the `package.json` `files` allowlist; `npm pack --dry-run --json` measured 11 shipped entries.

## Installation and build

- Runtime: Node `^22.19.0 || >=24.0.0` (measured v26.13.0 locally); the DSH host supplies the peer dependencies.
- Local development: `npm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`. This repository has **no lockfile**, so do not use `--frozen-lockfile`.
- `npm run build` emits `lib/index.js`, `lib/index.d.ts` and `lib/client.js`; `lib/` is gitignored but included in `files`.
- `0.1.0` was installed into the local DSH Desktop profile via `plugin_manager install_bundle` and HMR-activated: `list_plugins` reported `enabled: true / fiberPhase: active`, and the host `/api/dsh-connect-dumate/status` returned 200. That release exposed the missing settings page and empty model list, so `0.1.1` is the repair and `0.2.0` removes manual entry in favour of automatic sync. As requested, this round **only packages a tarball in the project directory** (`dsh-connect-dumate-0.2.3.tgz`); no host / profile directory is written and the user installs it. A real-host re-test of `0.1.1` / `0.2.0` / `0.2.1` / `0.2.2` / `0.2.3` is still outstanding; see Usage for the post-install checks.

## Configuration

| Setting | Meaning | Status |
| --- | --- | --- |
| `DUMATE_BASE_URL` | Local DuMate loopback base, e.g. `http://127.0.0.1:<port>/api/qianfanproxy/v1`; the port varies, never hard-coded | IMPLEMENTED (auto mode derives it from the local runtime config, manual mode overrides it; when unset `stream` returns a Chinese diagnostic and the cache is served) |
| `DUMATE_INAPP_KEY` | Local `X-Dumate-Inapp-Key` header value; auto mode takes the current env-dump value from `electron.log`, validates it over loopback and writes it into the process environment, memory only, never printed, persisted or echoed | IMPLEMENTED (* see below) |
| `DUMATE_CONFIG_PATH` | Upstream catalogue path, default `/v3/config` | IMPLEMENTED |
| `DUMATE_CONFIG_TIMEOUT_MS` | Catalogue GET timeout, default `8000` | IMPLEMENTED |
| `enabledModelIds` | Enabled model list, explicitly saved by the card to `~/.dsh/dsh-connect-dumate.settings.json`; empty/absent serves the whole catalogue | IMPLEMENTED |
| `contextBudgets` | Per-model local DSH context budget; only the model-maximum tier is stored, the default/200K tier has no entry | IMPLEMENTED |
| `DUMATE_PROBE_BASE_URL` | Base URL for the 4 read-only probes; when unset they exit without a request | IMPLEMENTED (probes) |
| Settings "Connect local DuMate" | No entry needed in auto mode; the manual fallback accepts only loopback http(s) bases and a Key, persisting the public base URL and cached catalogue | IMPLEMENTED (added in 0.1.1, demoted to fallback in 0.2.0) |
| `cachedModels` / `cachedAt` | Public model metadata from the last successful sync; visible at boot from the first moment, per-entry validation, max 200 entries | IMPLEMENTED (added in 0.1.1, reused by 0.2.0 auto sync) |
| Automatic port discovery / Inapp Key validation / local account and points sync | Derived read-only from the running desktop app; disabled on non-macOS or when the app is not running | IMPLEMENTED (0.2.0, not re-tested on a real host) |
| `account` / `credits` / `connection` / `source` | Public snapshot fields of `STATUS` / `CATALOG`; the account carries only login state and placeholder identity, points are a live number, all memory-only | IMPLEMENTED (0.2.0) |
| Reasoning / output separation and tool calls | `reasoning_content` → `reasoning`, `content` → `text`, `tools` and `tool_calls` round-trip, fragments merged into an SDK `tool-call`, terminal reason mapped from `finish_reason` | IMPLEMENTED (0.2.1, not re-tested on a real host) |
| Errors not shown as conversation (added 0.2.2) | Missing config / transport failures / upstream HTTP errors (incl. 429 message/code/Retry-After) are reported as standard `finish error` / `aborted`, no assistant text block | IMPLEMENTED (0.2.2, not re-tested on a real host) |
| Long reasoning not cut off by an 8s timeout (added 0.2.3) | Cancelling a chat stream is driven only by the caller `signal`; the plugin-internal overall timeout timer is removed. `DUMATE_CONFIG_TIMEOUT_MS` still applies only to catalogue discovery GETs | IMPLEMENTED (0.2.3, not re-tested on a real host) |

* `X-Dumate-Inapp-Key` comes from the env dump the desktop app injects into its child processes on each launch (it rotates on restart). This project reads the current value from the log and validates it over loopback; it never decrypts cookies, reads `.cookie-key` or refreshes credentials. Manual entry remains available when auto discovery fails.

## Usage

Install the plugin → open the "DuMate" settings section → by default startup already auto-synced the signed-in local DuMate: the card shows login state and live available points, and the DSH picker has a DuMate group → refresh, tick models and pick 200K or the model maximum in the card → click save, then route by `provider + model id`. If auto discovery is unavailable (non-macOS / app not running / Key unavailable), enter the loopback base URL and Inapp Key in "Connect local DuMate", or click "Auto-sync local DuMate" to retry. `DUMATE_BASE_URL` and `DUMATE_INAPP_KEY` can also be supplied directly in the process environment.
After the first sync the public catalogue is cached locally, so the picker is populated from the first moment after a host restart; the next auto sync re-reads the Key, so no re-entry is needed for a real conversation. If the host routes have not mounted at startup (404/503), the card retries with backoff instead of showing a permanent load failure. **`0.2.1` / `0.2.2` / `0.2.3` have not been re-tested on a real host**: local evidence, rotated-log scanning and Key validation are covered by offline unit tests, and the account / points / catalogue block by same-scenario isolated rendering. No host directory is written and no real chat completion is issued.

## Read-only probes (IMPLEMENTED)

| Script | Evidence collected |
| --- | --- |
| `scripts/probe-models.mjs` | Historical upstream catalogue shape: 28 models / 16 `cli`, credit multipliers, reasoning tiers, multimodal flags, context/output limits (the live local `/v3/config` returned 404 in 0.2.0) |
| `scripts/probe-credits.mjs` | Desensitised aggregate shape of point balance and multipliers; no historical number is hard-coded, live quota is read by `src/local-discovery.ts` |
| `scripts/probe-account.mjs` | Reachability of local credentials (`uin` / nickname replaced by `<uin>` / `<nickname>`); records no point value |
| `scripts/probe-local-endpoint.mjs` | Read-only reachability / version shape of the local DuMate loopback endpoint (the user-supplied 4th finding is still pending; see `docs/DESIGN.md` §4) |

Shared contract: **GET only**, **no token or credential output**, **no credential-refresh calls**, **no file writes**, **uniformly desensitised output**. Node's built-in `fetch` only; the base URL comes from the environment and an unset value exits without contacting anything. `tests/probes.test.ts` checks these contracts statically.

## Measured data (desensitised)

- The user-supplied upstream `/v3/config`-shaped call returned **200 with 28 models**, including **16 `cli` models**; fields include credit multipliers, context/output limits, reasoning tiers and multimodal flags. The reference implementation keeps only `id/name/tokens` and discards the rest. **These numbers are historical evidence**: in 0.2.0 the live local `/v3/config` and `/v1/models` both returned 404, so the catalogue is read from the runtime config instead.
- The local DuMate app is signed in: the public projection of `auth.json` keeps only `loginType` / `lastLogin` / `lastSuccessfulLoginAt` / `isActive`, with identity always `<uin>` / `<nickname>`. The historic **7150 points** is stale; a 0.2.0 live `quota_overview` snapshot read `totalPoints=10150`, `usedPoints=0`, available **10150** (re-read at runtime, never hard-coded).
- Local loopback shape: `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1` (the port varies per desktop instance and is never hard-coded). Local read-only evidence found loopback ports 52188 / 52493 / 52894, with the Key validated over `/health`; the runtime XDG `opencode.json` has 43 model keys, filtered to non-chat uses and de-duplicated by id into **16 unique chat model ids**.
- Note: the supplied evidence note was cut off at "并证实" ("and confirmed"); the 4th finding therefore remains **evidence pending** and is not inferred. 0.2.0 local read-only evidence does not fill that historic gap. Full record: `docs/DESIGN.md` §4.

## How it works

`src/index.ts` (host registration, four loopback routes, serial auto sync and catalogue cache, `settingsNs` pinned to the independent row id) → `src/provider.ts` (`LlmAdapter` subclass, reasoning/output separation, tool calls + SSE) → `src/local-discovery.ts` (read-only local account / points / Key / port discovery) → `src/catalog.ts` (full-field catalogue, local runtime config parsing and budget mapping) → `src/context-budget.ts` (200K rule) → `src/settings-store.ts` (five-field closed allowlist + atomic write + patch merge) → `src/connection.ts` (loopback base URL normalisation). In the browser: `src/client.ts` (`inject = ["slots", "locale"]`, locale / keyed slots / settings.section wiring) → `src/model-card.tsx` (account / points block, auto-sync button, connection-form fallback, 4-column compact rows, budget radios, 404/503 backoff retry) → `src/card-state.ts` (draft / budget / explicit-save state machine). `src/credentials.ts` and `src/native-modality.ts` handle redaction and the "Pending verification" rule. Every source file carries the three-field header defined in `docs/DESIGN.md` §5.3.

## Repository layout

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
│   ├── local-discovery.ts  credentials.ts    native-modality.ts
│   ├── card-state.ts       settings-store.ts contract.ts
│   ├── locale.ts           context-budget.ts client.ts
│   ├── model-card.tsx      connection.ts     (loopback base URL normalisation)
├── tests/                  12 *.test.ts files
├── scripts/                probe-models.mjs / probe-credits.mjs
│                           probe-account.mjs / probe-local-endpoint.mjs
├── lib/                    build output (gitignored)
└── .gitignore
```

## Acknowledgements

This project stands on the open-source work below, grouped by the nature of what was borrowed, plus the implementation references added in this round. The complete inventory and licence obligations live in `THIRD_PARTY_NOTICES.md`; this section is equally complete in both languages.

### Reference for the connection core

- **`dsh-dumate-connect`** (MIT, Copyright (c) Corrine Hu) — the connection core for bringing the DuMate desktop app into DSH: local credential handling and provider registration. The repository is not public / its link is unverified (measured 404), so no unverified URL is cited.
- **`dumate2api`** (MIT, Copyright (c) 2026 dumate2api contributors) — https://github.com/wearetheone777/dumate2api : the shape of a DuMate backend gateway exposing OpenAI / Anthropic / Google protocols and starting the backend without a GUI.
- **`corrinehu/dsh-workbuddy-connect`** (MIT, Copyright (c) 2026 Corrine Hu) — the user-designated implementation reference for the connection core; repository not public / link unverified (measured 404), no URL invented.
- Together they define the evidence boundary of the "connection core": local loopback proxy, upstream model catalogue, read-only credentials.

### Baseline for the plugin appearance and structure

- **`dsh-connect-trae`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-trae : plugin directory skeleton, host registration flow, model-management card, bilingual READMEs and release-document organisation.
- **`dsh-subagent-default-model`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-subagent-default-model : reference for subagent default-model settings and model metadata presentation.
- **`dingminhua/dsh-connect-workbuddy`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-workbuddy : the user-designated appearance baseline; per-model `contextBudgets`, the `Math.min` clamp in `effectiveContextBudget`, 404/503 backoff retry and the `fieldset` radio layout also follow its installed version. Its own `THIRD_PARTY_NOTICES.md` lists `dsh-connect-trae` as the appearance baseline, so the "trae presentation" aligns through that chain.
- **`dsh-connect-doubao`** (MIT, Copyright (c) 2026 Wahwayhale) — https://github.com/Wahwayhale/dsh-connect-doubao : corroborating source for the loopback route guards and plugin-owned settings-file pattern cited by `src/index.ts` / `src/settings-store.ts`; registered here because the source headers cite it.
- Together they define how the plugin looks and is laid out: client wiring, card fields and local budget controls, configuration layering, documentation skeleton.

### Note

- **`dsh-codex-connect`** (Apache License 2.0) — https://github.com/franksong2702/dsh-codex-connect : its DSH plugin structure and provider-registration ideas reach this project **indirectly**, via `dsh-dumate-connect`. It is the only non-MIT reference. No source was copied or modified; Apache-2.0 §4 is nevertheless discharged separately in `THIRD_PARTY_NOTICES.md` §3: notices retained, NOTICE explained, changes declared (none), patents and trademarks not diminished.
- These acknowledgements record provenance, not endorsement. This project bundles no source or binary from any of them.

## Third-party open-source dependencies

- Runtime peers: `@deepseek-ai/dsh-llm` and `@deepseek-ai/schemastery` (actually imported by `src/index.ts` / `src/provider.ts`), `react` (`src/model-card.tsx`); plus declared host peers `@deepseek-ai/cordis`, `@deepseek-ai/dsh-host-webserver` (optional), `@deepseek-ai/dsh-llm-pi-ai`, `@earendil-works/pi-ai`.
- Development/build: `typescript` 5.9.3, `tsdown` 0.22.2, `vitest` 4.1.8, `@types/node` 22.20.0, `@types/react` 18.3.31, and pinned local versions of the peers above for typecheck/test.
- The 4 probes use only Node built-ins and have no third-party dependencies. Each dependency ships its own licence in its npm package; reference projects and licences are recorded in `THIRD_PARTY_NOTICES.md`.

## License

This project is released under the **MIT License**, `Copyright (c) 2026 dannio`; full text in `LICENSE`.
Third-party licences and the Apache-2.0 §4 obligations are in `THIRD_PARTY_NOTICES.md`; both ship with the package.
