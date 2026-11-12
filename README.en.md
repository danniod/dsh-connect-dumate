# dsh-connect-dumate

> Connect DeepSeek Harness (DSH) to the models of a locally installed **DuMate (Baidu Dazi)** desktop app.

## Positioning and current state

This is a DSH connector plugin: it reuses the credentials of an already signed-in local DuMate desktop app and its loopback proxy and exposes its models to the DSH model picker under a local DSH context budget. The model-management card shows a compact row: name / id, credit multiplier, maximum context and the per-model local budget.

- **IMPLEMENTED**: 12 files under `src/`, 8 test files (48 cases), a `tsdown` build producing `lib/`, a verified `npm pack --dry-run` manifest, and 4 read-only probes.
- **NOT VERIFIED against a real host / SDK runtime**: this machine has no DSH host runtime to test against; `ctx.llm`, `webServer`, `settingsScope`, client slots and event names are modelled from installed declarations and the same-series local SDK types. The card now treats 404/503 while `webServer` is still mounting on Desktop as 'host route not ready' and retries with exponential backoff (unit-tested), but real host wiring and installation smoke testing remain **PLANNED / NOT IMPLEMENTED**.
- **PLANNED / NOT IMPLEMENTED**: automatic loopback-port discovery, automatic `X-Dumate-Inapp-Key` derivation, multimodal capability verification, tool calls, image input, auto-continue, account pools, DSML and CLI support. None of these is claimed as available.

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
| `tests/` | 48 cases: catalogue fields, context-budget rules, 404/503 retry state machine, read-only credentials, provider protocol, host routes and guards, independent row id and budget persistence, independent client row id, static probe contracts |
| `scripts/probe-*.mjs` | 4 read-only probes (no token output, no credential refresh, no writes) |
| `.gitignore` | Ignores `node_modules`, `lib/`, credentials and logs |

## Implementation overview

- **Connection core**: `src/provider.ts` subclasses `LlmAdapter` from `@deepseek-ai/dsh-llm`, POSTs plain-text/system messages to `<DUMATE_BASE_URL>/chat/completions` and parses SSE. `src/index.ts` registers via `ctx.llm.registerAdapter / registerConfigurableProviders / registerModelDiscovery`; every provider request merges `attributionHeaders()`. The earlier `createProvider(...) + openAICompletionsApi()` plan was abandoned.
- **Model-management card (data basis measured)**: one upstream call returns **28 models (16 `cli` models)** with **credit multipliers, reasoning tiers, multimodal flags and context/output limits**; the reference implementation discards everything except `id/name/tokens`. `src/catalog.ts` keeps the full field set, while `src/model-card.tsx` shows only 4 columns (Enable / Model / Maximum context / Local DSH budget): name, id, multiplier and CLI marker share one cell, and the reasoning, multimodal and output-limit columns are gone. **Refresh is a draft operation and requires an explicit save**; identity is always `provider + model id`, and the display name (including the ` · x<multiplier>` suffix) never participates in mapping. `src/context-budget.ts` fixes the rule: a native maximum of 200K or less always uses that maximum; above 200K the default is 200K and the only alternative is the model maximum; an unknown maximum hides the budget control and omits `contextWindow` from discovery. Budgets persist per model and feed the `contextWindow` reported by `registerModelDiscovery`; no 500K tier was added. The radios are laid out in a `fieldset` with `flex-wrap` so narrow rows wrap cleanly.
- **Credentials and privacy**: no login flow, no credential refresh, no writes to credential files, no token or header values printed; `uin` and nicknames are replaced with `<uin>` / `<nickname>`. Catalogue GETs use a read-only path gate, attribution headers, a timeout, `redirect: "error"` and `cache: "no-store"`; failures return a categorised message only.
- **Explicit save**: the plugin-owned `SAVE_ROUTE` is authoritative, writing `~/.dsh/dsh-connect-dumate.settings.json` with a temp file + atomic rename + read-back confirmation, a closed allowlist of `enabledModelIds` and `contextBudgets`, and a loopback Host/Origin check plus the `x-dsh-dumate-write` header. It does not depend on unverified `settingsScope.set` semantics. The host entry pins `settingsNs` to the independent `CORDIS_ROW_ID = dsh-connect-dumate` instead of deriving it from the Loader entry id.
- **Provenance ships with the package**: `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.en.md`, `RELEASING.md` and `docs/DESIGN.md` are in the `package.json` `files` allowlist; `npm pack --dry-run --json` measured 11 shipped entries.

## Installation and build

- Runtime: Node `^22.19.0 || >=24.0.0` (measured v26.13.0 locally); the DSH host supplies the peer dependencies.
- Local development: `npm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`. This repository has **no lockfile**, so do not use `--frozen-lockfile`.
- `npm run build` emits `lib/index.js`, `lib/index.d.ts` and `lib/client.js`; `lib/` is gitignored but included in `files`.
- Where to install the plugin in a DSH host, how to enable it, and a client-card smoke test: **not verified against a real host runtime, PLANNED / NOT IMPLEMENTED**. Do not treat this package as a host-validated release.

## Configuration

| Setting | Meaning | Status |
| --- | --- | --- |
| `DUMATE_BASE_URL` | Local DuMate loopback base, e.g. `http://127.0.0.1:<port>/api/qianfanproxy/v1`; the port varies, never hard-coded | IMPLEMENTED (required; when unset `stream` returns a Chinese diagnostic and the catalogue stays empty) |
| `DUMATE_INAPP_KEY` | Local `X-Dumate-Inapp-Key` header value, read only from the process environment, never printed or persisted | IMPLEMENTED (* see below) |
| `DUMATE_CONFIG_PATH` | Upstream catalogue path, default `/v3/config` | IMPLEMENTED |
| `DUMATE_CONFIG_TIMEOUT_MS` | Catalogue GET timeout, default `8000` | IMPLEMENTED |
| `enabledModelIds` | Enabled model list, explicitly saved by the card to `~/.dsh/dsh-connect-dumate.settings.json`; empty/absent serves the whole catalogue | IMPLEMENTED |
| `contextBudgets` | Per-model local DSH context budget; only the model-maximum tier is stored, the default/200K tier has no entry | IMPLEMENTED |
| `DUMATE_PROBE_BASE_URL` | Base URL for the 4 read-only probes; when unset they exit without a request | IMPLEMENTED (probes) |
| Automatic port discovery / Inapp Key derivation | Derived from the running desktop app | PLANNED / NOT IMPLEMENTED |

* The `X-Dumate-Inapp-Key` shape comes from local evidence; **how the credential is derived is unverified**, so it must be configurable. This project neither guesses nor refreshes it.

## Usage

Enable the plugin and supply `DUMATE_BASE_URL` and `DUMATE_INAPP_KEY` in the process environment → see DuMate models in the DSH picker (display names include credit multipliers) → refresh the catalogue, tick models and pick 200K or the model maximum in the card → click save, then route by `provider + model id`. If the host routes have not mounted yet at startup (404/503), the card retries with backoff instead of showing a permanent load failure.
The **host-side integration is unverified**; these steps describe intent and the locally verifiable parts only.

## Read-only probes (IMPLEMENTED)

| Script | Evidence collected |
| --- | --- |
| `scripts/probe-models.mjs` | Upstream catalogue: 28 models / 16 `cli`, credit multipliers, reasoning tiers, multimodal flags, context/output limits |
| `scripts/probe-credits.mjs` | Credit balance and multipliers (desensitised output; measured 7150) |
| `scripts/probe-account.mjs` | Reachability of local credentials (`uin` / nickname replaced by `<uin>` / `<nickname>`; all usable) |
| `scripts/probe-local-endpoint.mjs` | Read-only reachability / version shape of the local DuMate loopback endpoint (the 4th finding still needs evidence; see `docs/DESIGN.md` §4) |

Shared contract: **GET only**, **no token or credential output**, **no credential-refresh calls**, **no file writes**, **uniformly desensitised output**. Node's built-in `fetch` only; the base URL comes from the environment and an unset value exits without contacting anything. `tests/probes.test.ts` checks these contracts statically.

## Measured data (desensitised)

- The upstream `/v3/config`-shaped call returns **200 with 28 models**, including **16 `cli` models**; fields include credit multipliers, context/output limits, reasoning tiers and multimodal flags. The reference implementation keeps only `id/name/tokens` and discards the rest — which is why the model-management card needs fresh evidence.
- Local DuMate credentials are **all usable**, with **7150 points**. Every `uin` and nickname is replaced with `<uin>` / `<nickname>`; probe output contains no raw values.
- Local loopback shape: `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1` (the port varies per desktop instance and is never hard-coded).
- Note: the supplied evidence note was cut off at "并证实" ("and confirmed"); the 4th finding is therefore marked **evidence pending** and is not inferred. Full record: `docs/DESIGN.md` §4. This implementation round added no new local measurements.

## How it works

`src/index.ts` (host registration + three loopback routes, `settingsNs` pinned to the independent row id) → `src/provider.ts` (`LlmAdapter` subclass + SSE) → `src/catalog.ts` (full-field catalogue + local budget mapping) → `src/context-budget.ts` (200K rule) → `src/settings-store.ts` (two-field atomic write + read-back). In the browser: `src/client.ts` (locale / slots wiring with independent keyed slots) → `src/model-card.tsx` (4-column compact rows, budget radios, 404/503 backoff retry) → `src/card-state.ts` (draft / budget / explicit-save state machine). `src/credentials.ts` and `src/native-modality.ts` handle redaction and the "Pending verification" rule. Every source file carries the three-field header defined in `docs/DESIGN.md` §5.3.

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
│   ├── credentials.ts      native-modality.ts card-state.ts
│   ├── settings-store.ts   contract.ts        locale.ts
│   ├── context-budget.ts   client.ts          model-card.tsx
├── tests/                  8 *.test.ts files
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
