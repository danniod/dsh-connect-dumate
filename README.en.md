# dsh-connect-dumate

> Connect DeepSeek Harness (DSH) to the models of a locally installed **DuMate (Baidu Dazi)** desktop app.
>
> **Current state: documentation and compliance baseline only; the plugin implementation is PLANNED / NOT IMPLEMENTED.** This repository has no `package.json`, no build output, and no installable package. Every section marked "PLANNED / NOT IMPLEMENTED" describes intent, not existing behaviour.

## Positioning and current state

This is a DSH connector plugin: it reuses the credentials of an already signed-in local DuMate desktop app and its loopback proxy, exposes DuMate models in the DSH model picker, and shows the credit multipliers, reasoning tiers and multimodal flags that the upstream catalogue actually returns.

This commit fixes three things only: **whose work was referenced, each project's licence obligations, and how those facts ship with the package**. Files in this commit:

| File | Purpose |
| --- | --- |
| `LICENSE` | Full MIT text for this project (`Copyright (c) 2026 dannio`) |
| `THIRD_PARTY_NOTICES.md` | 5 reference projects, their licences, and separate Apache-2.0 §4 compliance |
| `README.md` / `README.en.md` | Bilingual project docs and the two acknowledgement categories |
| `RELEASING.md` | Release process with "verify provenance & acknowledgements" as a blocking step |
| `docs/DESIGN.md` | Design facts, desensitised measurements, §5.3 source-header standard and per-file ownership |
| `scripts/probe-*.mjs` | 4 read-only probes (no token output, no credential refresh, no writes) |
| `.gitignore` | Ignores `node_modules/`, `lib/`, credentials and logs |

## Design goals (PLANNED / NOT IMPLEMENTED)

- **Connection core**: register a provider with `createProvider(...)` + `openAICompletionsApi()` against the local loopback proxy (of the form `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1`), reusing the signed-in local session rather than building a login flow.
- **Model-management card (data basis measured)**: one upstream call returns **28 models (16 `cli` models)** with **credit multipliers, reasoning tiers and multimodal flags**; the reference implementation discards everything except `id/name/tokens`. This card will enable models individually from the full field set; refresh is a draft operation and requires an explicit save.
- **Credential handling**: read-only discovery and read-only validation; never print tokens, never refresh credentials, never write credential files; `uin` and nicknames are always desensitised.
- **Provenance ships with the package**: `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.en.md` must appear in the `package.json` `files` allowlist (PLANNED / NOT IMPLEMENTED; see `RELEASING.md`).

## Installation (PLANNED / NOT IMPLEMENTED)

Once implemented, this section will state Node / DSH version requirements, `pnpm install`, `pnpm build`, the plugin directory or npm package location, and how to enable it. There is currently **no build script and no installable artefact — do not follow placeholder instructions**.

## Configuration (PLANNED / NOT IMPLEMENTED)

| Setting | Intended meaning | Status |
| --- | --- | --- |
| Local DuMate loopback port | Read-only discovery from the running desktop app; never hard-coded | PLANNED / NOT IMPLEMENTED |
| Enabled model list | Explicitly saved from the model-management card; never guess modality | PLANNED / NOT IMPLEMENTED |
| Credential source | Read-only reuse of the existing desktop session; no creation, refresh or writes | PLANNED / NOT IMPLEMENTED |
| Probe base URL | `DUMATE_PROBE_BASE_URL` environment variable, used only by the 4 read-only probes | IMPLEMENTED (probes) |

## Usage (PLANNED / NOT IMPLEMENTED)

Intended flow after implementation: enable the plugin → see DuMate models in the DSH picker (display names include credit multipliers) → refresh the catalogue in the model-management card and tick models → save, then route by `provider + model id`. This flow **cannot be executed today**.

## Read-only probes (IMPLEMENTED)

| Script | Evidence collected |
| --- | --- |
| `scripts/probe-models.mjs` | Upstream catalogue: 28 models / 16 `cli`, credit multipliers, reasoning tiers, multimodal flags, context/output limits |
| `scripts/probe-credits.mjs` | Credit balance and multipliers (desensitised output; measured 7150) |
| `scripts/probe-account.mjs` | Reachability of local credentials (`uin` / nickname replaced by `<uin>` / `<nickname>`; all usable) |
| `scripts/probe-local-endpoint.mjs` | Read-only reachability / version shape of the local DuMate loopback endpoint (the 4th finding still needs evidence; see `docs/DESIGN.md` §4) |

Shared contract for all four: **GET only**, **no token or credential output**, **no credential-refresh calls**, **no file writes**, **uniformly desensitised output**. They have no third-party dependencies and use only Node's built-in `fetch`. The base URL comes from the environment; when it is unset they exit without contacting anything, and they never guess or mutate local state.

## Measured data (desensitised)

- The upstream `/v3/config`-shaped call returns **200 with 28 models**, including **16 `cli` models**; fields include credit multipliers, context/output limits, reasoning tiers and multimodal flags. The reference implementation keeps only `id/name/tokens` and discards the rest — which is why the model-management card needs fresh evidence.
- Local DuMate credentials are **all usable**, with **7150 points**. Every `uin` and nickname is replaced with `<uin>` / `<nickname>`; probe output contains no raw values.
- Local loopback shape: `http://127.0.0.1:<desk-main-port>/api/qianfanproxy/v1` (the port varies per desktop instance and is never hard-coded).
- Note: the supplied evidence note was cut off at "并证实" ("and confirmed"); the 4th finding is therefore marked **evidence pending** and is not inferred. Full record: `docs/DESIGN.md` §4.

## How it works (PLANNED / NOT IMPLEMENTED)

Intended layers: `src/index.ts` (registration) → `src/provider.ts` (loopback shim + provider) → `src/credentials.ts` (read-only evidence) → `src/model-card.tsx` (full-field card). Every borrowed point carries the three-field header defined in `docs/DESIGN.md` §5.3. None of these source files **exists yet**.

## Repository layout

```text
.
├── LICENSE
├── README.md
├── README.en.md
├── THIRD_PARTY_NOTICES.md
├── RELEASING.md
├── docs/DESIGN.md
├── scripts/probe-models.mjs
├── scripts/probe-credits.mjs
├── scripts/probe-account.mjs
├── scripts/probe-local-endpoint.mjs
└── .gitignore
```

## Acknowledgements

This project stands on the open-source work below, grouped by the nature of what was borrowed. The complete inventory and licence obligations live in `THIRD_PARTY_NOTICES.md`; this section is equally complete in both languages.

### Reference for the connection core

- **`dsh-dumate-connect`** (MIT, Copyright (c) Corrine Hu) — the connection core for bringing the DuMate desktop app into DSH: local credential handling and provider registration. The repository is not public / its link is unverified (measured 404), so no unverified URL is cited.
- **`dumate2api`** (MIT, Copyright (c) 2026 dumate2api contributors) — https://github.com/wearetheone777/dumate2api : the shape of a DuMate backend gateway exposing OpenAI / Anthropic / Google protocols and starting the backend without a GUI.
- Together they define the evidence boundary of the "connection core": local loopback proxy, upstream model catalogue, read-only credentials.

### Baseline for the plugin appearance and structure

- **`dsh-connect-trae`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-trae : plugin directory skeleton, host registration flow, model-management card, bilingual READMEs and release-document organisation.
- **`dsh-subagent-default-model`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-subagent-default-model : reference for subagent default-model settings and model metadata presentation.
- Together they define how the plugin looks and is laid out: card fields, configuration layering, documentation skeleton.

### Note

- **`dsh-codex-connect`** (Apache License 2.0) — https://github.com/franksong2702/dsh-codex-connect : its DSH plugin structure and provider-registration ideas reach this project **indirectly**, via `dsh-dumate-connect`. It is the only non-MIT reference. No source was copied or modified; Apache-2.0 §4 is nevertheless discharged separately in `THIRD_PARTY_NOTICES.md` §3: notices retained, NOTICE explained, changes declared (none), patents and trademarks not diminished.
- These acknowledgements record provenance, not endorsement. This project bundles no source or binary from any of them.

## Third-party open-source dependencies

Once implemented, this section will list runtime dependencies (expected: `@deepseek-ai/dsh-llm`, `@earendil-works/pi-ai`, etc., per the actual `package.json`). There are currently **no third-party dependencies**; the 4 probes use only Node built-ins. Reference projects and their licences are recorded in `THIRD_PARTY_NOTICES.md`.

## License

This project is released under the **MIT License**, `Copyright (c) 2026 dannio`; full text in `LICENSE`.
Third-party licences and the Apache-2.0 §4 obligations are in `THIRD_PARTY_NOTICES.md`; both ship with the package.
