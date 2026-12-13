# dsh-connect-dumate

> Let DeepSeek Harness (DSH) use **DuMate (Baidu Dazi)** cloud models through a **managed account pool**. The plugin hosts DuMate login credentials, exchanges them for short-lived model tokens per account, and streams completions straight to the DuMate cloud inference gateway; no local DuMate desktop app and no standalone gateway configuration. Current version `1.0.0`, targeting DSH 0.3.0.

## Cloud account pool

The plugin keeps DuMate login credentials (cookies) in an account pool, exchanges them for short-lived model tokens on demand, and streams completions directly from the DuMate cloud gateway `https://dumate-svc.baidu.com/gateway/apis/v1`.

- **Add account**: click **Add account** on the Accounts tab. The plugin launches your system browser via `playwright-core`, opens the Baidu sign-in page (`login.bce.baidu.com`), waits for sign-in (SMS / account / QR / sub-user), then captures the `BDUSS` and session cookies into the pool. Browser sign-in requires a graphical session.
- **Credential storage**: cookies are written in plain text to `~/.dsh/dsh-connect-dumate.settings.json` (mode 0600), matching dumate2api's `data/web-accounts.json` approach. Cookie values are never echoed in public responses, logs or the status page; the UI shows only the nickname.
- **Token management**: each account exchanges cookies for a model token at `dumate.baidu.com/api/dumate/app/token/get` (refresh 5 minutes early, concurrent refresh deduplicated, cache cleared on 401), with two-domain failover (`dumate.baidu.com` and `console.bce.baidu.com`).
- **Points**: balances and ledgers retry across the same host order, `dumate.baidu.com` then `console.bce.baidu.com`; the legacy `www.dumate.cn` domain answers some points endpoints with an empty body and is no longer used.
- **Scheduling**: configure **Manual pick / Auto rotate** on the settings page. Manual mode fixes the active account; auto mode rotates starting from the active account.
- **Model catalogue**: sourced only from the cloud gateway `GET https://dumate-svc.baidu.com/gateway/apis/v1/models` (authenticated with a token exchanged from the account pool; 58 entries measured on this machine). The plugin no longer inspects the local DuMate desktop app or reads its `opencode.json`. The host fetches it at startup and on every model re-discovery; the **Refresh from DuMate** button on the Models tab (POST `CATALOG_ROUTE` with the `x-dsh-dumate-write` header) forces a re-fetch. Parsing drops non-chat ids such as `embedding` / `rerank` / `ocr` / `routing` / `image` (`dm-auto-model/*` is exempt because the folded entries are built from it) and keeps text-output models only. On failure the previous catalogue is kept, `model-text` is used as the fallback, and the card names the reason (no usable account / session expired / upstream unavailable). Listing does not guarantee cloud access.
- **Auto models**: the six real cloud `dm-auto-model/{text|mm}.{L0|L1|L2}` entries fold into two selectable entries — `dm-auto-model/text` (auto · text) and `dm-auto-model/mm` (auto · multimodal). The channel is chosen at the model level, and the reasoning row only offers tiers that channel actually has: text publishes Standard / Turbo / Ultra (Turbo and Ultra are membership tiers), while the three multimodal tiers are identical in the cloud catalog, so only one is published and the host hides the reasoning row. Each entry stores its own tier.

Cloud transport is independently implemented; cookie management and the account pool live in the plugin's own settings file and share no data with dumate2api. Sources are credited under **Acknowledgements**.

### Points and daily check-in

Open the account panel to request the official balance and recent history (30 days, first page of up to 50 credits and 50 debits). An unknown balance is distinct from zero; balance changes are not converted into ledger entries. Daily check-in and the draw are both off by default and enabled per account; they run only while the host is running and the account is enabled.

The points balance and the expiring balance are always rounded to whole points for display (the official API returns fractions, and the persisted snapshot only stores integers). Every time the settings page opens, the card asks the host to re-query: the host concurrently fetches the latest balance and nearest expiry for the current account pool and returns the refreshed public projection. If the upstream call fails, the previous persisted snapshot stays on screen — not "unknown", and no error is shown.

Check-in and drawing are now fully decoupled: each account has separate **Check in now** and **Draw now** buttons that hit separate backend routes and maintain separate deduplication records; automatic check-in and automatic draw run on independent schedules and never call each other, both off by default and enabled per account. Each account shows the latest points won (including zero), or indicates a skipped draw, a non-points prize, or an unconfirmed result. The plugin draws at most once per account per Beijing calendar day and does not claim physical prizes for you.

- The draw requires a login: no draw was made. Sign in again via **Add account**, then select **Draw now**.
- Remaining draws could not be checked: no draw was made. Select **Draw now** to retry later.
- Unconfirmed result (including older records): it is unclear whether a draw chance was used. The plugin will not retry automatically that day. Check your remaining draws on the official page.

## Positioning and current state

A DSH connector plugin that exposes DuMate cloud models to the DSH model picker, with an account-pool page and a per-model local context budget.

- **IMPLEMENTED**: cloud account pool (browser login, cookie persistence with mode 0600, per-account token exchange, manual/auto scheduling), per-account points balance/history with opt-in check-in and draw, cloud model catalogue with per-channel auto models, provider reasoning/output separation and tool calls, seven loopback routes with write-header guards; 20 files under `src/`, 18 test files (216 cases), a `tsdown` build, a verified `npm pack --dry-run` manifest, and 4 read-only probes.
- **MEASURED ON A REAL HOST**: `1.0.0` was installed on a real DSH host and exercised end to end: real-host assembly, the browser login popup, real token exchange and real sessions all pass following **Plugin usage** below; the implemented items are additionally covered by typecheck, 216 offline unit tests, the `tsdown` build and the `npm pack` manifest.
- **PLANNED / NOT IMPLEMENTED**: auto-continue, DSML and CLI. Unimplemented capabilities are never claimed as present.
- Release history, the compatibility matrix, verification coverage, implementation overview, how it works, desensitised measurements and the directory layout are in [`docs/README.en.md`](docs/README.en.md).

| File | Purpose |
| --- | --- |
| `LICENSE` | Full MIT text for this project (`Copyright (c) 2026 dannio`) |
| `THIRD_PARTY_NOTICES.md` | 8 reference projects (5 conceptual provenance items + 3 implementation references), licences, and separate Apache-2.0 §4 compliance |
| `README.md` / `README.en.md` | Bilingual install-and-use docs: features, configuration, plugin usage, contributing and acknowledgements (equally complete) |
| `docs/README.md` / `docs/README.en.md` | Release history, compatibility, verification boundaries, implementation overview, how it works, probes, measurements and directory layout |
| `docs/DESIGN.md` | Design facts, desensitised measurements, §5.3 source-header standard and per-file ownership |
| `RELEASING.md` | Release process with "verify provenance & acknowledgements" as a blocking step |
| `package.json` / `tsconfig.json` / `tsdown.config.ts` / `vitest.config.ts` | Dependency, typecheck, build and test configuration |
| `cordis.patch.yml` | Minimal host-bundle `insert` |
| `src/` | Host entry, provider, account-pool token exchange, browser login, catalogue, context budget, settings store, client wiring, model card, copy, points queries and check-in/draw |
| `tests/` | 216 cases across 18 files; coverage listed in [`docs/README.en.md`](docs/README.en.md) §3 |
| `scripts/probe-*.mjs` | 4 read-only probes (no token output, no credential refresh, no writes) |
| `.gitignore` | Ignores `node_modules`, `lib/`, credentials and logs |

## Install & build

- Environment: Node `^22.19.0 || >=24.0.0` (tested locally on v26.13.0); **DSH `^0.3.0-rc.1`** (`engines.dsh`, peer `>=0.3.0-rc.1 <0.4.0-0`, tested locally on 0.3.0-rc.1); host-side peers come from DSH. The full compatibility matrix is in [`docs/README.en.md`](docs/README.en.md) §1.
- Local development: `pnpm install` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`. The repo is managed with pnpm (`pnpm-lock.yaml` is tracked); install dependencies with `pnpm install --frozen-lockfile`.
- `npm run build` produces `lib/index.js`, `lib/index.d.ts`, `lib/client.js`; `lib/` is git-ignored but included by `files`.
- Release: `npm view dsh-connect-dumate version` shows the published version (currently `1.0.0`); the in-DSH route is **Option 1** under **Plugin usage**.
- Published on npm (`dsh-connect-dumate@1.0.0`); a local `npm pack` still writes **only into the project directory** and never into host / profile directories. Real host assembly was verified on a real host in `1.0.0` — see **Plugin usage**.

## Configuration

| Key | Meaning | Status |
| --- | --- | --- |
| `accounts` | Cloud account-pool array (`id` / `cookie` / `enabled` / `uid` / `nickname` / `lastUsedAt` / `lastError` / `createdAt`); cookies written in plain text to `~/.dsh/dsh-connect-dumate.settings.json` (mode 0600, ≤50 entries, ≤65536 chars each, deduplicated by last-6 BDUSS tail); public responses carry a redacted projection only | IMPLEMENTED |
| `scheduleMode` | Scheduling: `manual` (fixed active account) / `auto` (rotate from the active account); a settings-page option | IMPLEMENTED |
| `activeAccountId` | Active account id for manual mode; defaults to the first usable account | IMPLEMENTED |
| `enabledModelIds` | Enabled-model list, saved explicitly by the card; only saved selections are offered; absent or empty means no selectable models | IMPLEMENTED |
| `contextBudgets` | Per-model local DSH context budget; only the "model maximum" tier is stored, the default or 200K tier is omitted | IMPLEMENTED |
| `autoLevels` | Per-channel default tier for the auto entries, shaped `{ text: "L0"\|"L1"\|"L2", mm: same }`; defaults to `{text:"L0",mm:"L0"}`; the legacy `autoModel: {track,level}` shape and `autoModel` key are still readable, but writes always use the new key | IMPLEMENTED |
| `accountRefreshSeconds` | Account status refresh interval (seconds); tiers `0` (off) / `15` / `30` / `60` / `300`, default `60`; with `0` the Accounts tab still refreshes manually | IMPLEMENTED |
| `DUMATE_BROWSER_PATH` | Browser executable for built-in login; falls back to Edge / Chrome detection, then the `playwright-core` Chromium | IMPLEMENTED |
| `connection` / `source` / `accounts` / `login` | Public snapshot fields of `STATUS` / `CATALOG`: `connection` = `{mode:"cloud",baseUrl,configured,accountCount,activeAccountId}`, `accounts` = public account projection array, `login` = login-flow state (idle/running/success/failed) | IMPLEMENTED |
| `autoCheckIn` | Per-account option: enable daily automatic check-in (check-in only, no draw) for that account, off by default; runs only while the host is running and the account is enabled, at most once per Beijing calendar day | IMPLEMENTED |
| `autoDraw` | Per-account option: enable daily automatic draw, off by default; runs on an independent scheduler from automatic check-in, only while the host is running and the account is enabled, at most once per Beijing calendar day, reusing the draw flow's daily deduplication | IMPLEMENTED |
| `lastDraw` / points route | `lastDraw` in the public account projection is the most recent draw result (points / non-points prize / skipped / unconfirmed / login required / status unavailable); `POINTS_ROUTE` queries the official balance and 30-day history per account (first page of up to 50 credits and 50 debits); `DRAW_ROUTE` triggers draws independently of the `checkInNow` action on `CONNECT_ROUTE` | IMPLEMENTED |
| Reasoning/output separation and tool calls | `reasoning_content` → `reasoning`, `content` → `text`, forwards `tools` and `tool_calls` round-trips, merges fragments into SDK `tool-call`, maps `finish_reason` | IMPLEMENTED (verified on a real host) |
| Errors are not disguised as chat text | Missing accounts / expired tokens / upstream HTTP errors (incl. 401/429 message/code/Retry-After) are reported as a standard `finish error` / `aborted` | IMPLEMENTED (verified on a real host) |

## Plugin usage

This section is the full path from install to daily use; `1.0.0` was installed on a real DSH host and exercised end to end with these steps. Release history, compatibility and verification coverage live in [`docs/README.en.md`](docs/README.en.md).

### 1. Install

`dsh-connect-dumate` is published on npm; pick one of the three routes.

**Option 1 — install from inside DSH (recommended, no local build)**

![Install inside DSH](docs/images/install-plugin-en.png)

1. Add and install the npm package `dsh-connect-dumate` in the DSH plugin manager (this is `plugin_manager`'s `install_bundle` with the spec `dsh-connect-dumate`; pass `dsh-connect-dumate@1.0.0` to pin the version).
2. Enable the bundle and confirm `dsh-connect-dumate` appears in the profile.
3. After a host reload or restart, DuMate appears under **Settings → Models**.

**Option 2 — install from the dsh-market plugin market**

1. Open the dsh-market plugin market and search for `dsh-connect-dumate`.
2. Click install; once installed, enable the bundle and confirm `dsh-connect-dumate` appears in the profile.
3. After a host reload or restart, DuMate appears under **Settings → Models**.

**Option 3 — manual install (local directory or tgz)**

1. Build: `pnpm install --frozen-lockfile` → `npm run build` (produces `lib/index.js`, `lib/index.d.ts`, `lib/client.js`), or use the `dsh-connect-dumate-1.0.0.tgz` produced by `npm pack`.
2. Install that local directory or tgz through the DSH plugin manager (`install_bundle` with a local path), then enable it and confirm `dsh-connect-dumate` appears as a profile bundle.
3. After a host reload or restart, DuMate appears under **Settings → Models**.

All routes install the same code; the plugin writes only its own settings file `~/.dsh/dsh-connect-dumate.settings.json` (mode 0600) and never modifies host or profile directories.

### 2. First-time setup

1. Open **Settings → Models → DuMate → More settings** → Accounts tab.
2. Click **Add account** and complete Baidu sign-in in the browser popup; the plugin captures the cookie into the pool and shows the nickname (the cookie stays in the local settings file; public responses carry a redacted projection only).
3. Choose the scheduling mode: **Manual pick** pins the active account, **Auto rotate** cycles usable accounts starting from the active one (`scheduleMode` / `activeAccountId`).
4. On the Capabilities tab, tick the models to offer (`enabledModelIds`); optionally set a per-model local DSH context budget (`contextBudgets`) and the per-channel tier of the two auto entries (`autoLevels`).
5. Save. The DSH model picker shows a DuMate group; the first inference exchanges and verifies the token against the cloud.

### 3. Everyday use

- **Chat**: pick a DuMate model in the picker; reasoning and output are separated, and tool calls round-trip as standard SDK structures.
- **Auto models**: `dm-auto-model/text` and `dm-auto-model/mm` are synthesised from the cloud catalogue, with tiers published per channel.
- **Points and check-in**: the Accounts tab shows the per-account points balance and 30-day history; per-account opt-in daily check-in (`autoCheckIn`) and daily draw (`autoDraw`) are off by default and run at most once per Beijing calendar day.
- **Refresh**: refresh account status manually on the Accounts tab; **Refresh from DuMate** re-fetches the cloud catalogue on demand.
- **Diagnostics**: the Diagnostics tab shows read-only cloud connection state and never prints tokens.

### 4. Accounts and credentials

- Cookies are written in plain text to the local settings file (mode 0600), at most 50 entries of ≤65536 characters each, deduplicated by the last 6 characters of BDUSS.
- Accounts can be disabled or removed; when the session expires (`session-expired`) the account row prompts and offers one-click re-login.
- Logs, documentation and probes never print raw cookies, `uin`, nicknames or tokens.

### 5. Troubleshooting

| Symptom | What to check |
| --- | --- |
| No DuMate group in the model picker | Plugin enabled, bundle assembled, `enabledModelIds` non-empty |
| Nothing happens after **Add account** | `DUMATE_BROWSER_PATH` or a system Edge / Chrome; a headless environment returns `no-display` |
| A chat turn ends in `finish error` | Account usability, expired token (re-login), upstream throttling (401/429 with message and `Retry-After`) |
| No points / check-in data | Account enabled, already checked in or drawn today, cloud status "unavailable" |
| Catalogue empty or stale | **Refresh from DuMate**; confirm the cloud gateway is reachable |
| `dsh-connect-dumate` is missing or fails to install | Confirm the npm registry is reachable, `npm view dsh-connect-dumate version` answers, and `engines.dsh` matches the running DSH; otherwise use Option 3 |

### 6. Upgrade and removal

- Upgrade: reinstall the new version through Option 1 (`dsh-connect-dumate@<version>`) or Option 2, or rebuild and install through Option 3; the settings file is kept. Cross-version behaviour is in [`docs/README.en.md`](docs/README.en.md) §2.
- Removal: remove the bundle in the plugin manager and disable it; delete `~/.dsh/dsh-connect-dumate.settings.json` to clear credentials.

## Contributing

- Workflow: `pnpm install --frozen-lockfile` → `npm run typecheck` → `npm test` → `npm run build` → `npm pack --dry-run --json`; `npm run check` chains typecheck and tests. All four must pass before a commit.
- Header standard: every new implementation file carries the three-field header (what was referenced / what was taken / what was changed); original files state that they reference no third-party implementation. The ownership table must match the disk, see [`docs/DESIGN.md`](docs/DESIGN.md) §5.3.
- Tests: new behaviour needs cases under `tests/`; read-only capabilities stay inside the read-only boundary (GET only, no token output, no credential refresh, no writes).
- Docs stay in sync: a fact that touches `README.md`, `README.en.md`, `docs/README.md`, `docs/README.en.md`, `docs/DESIGN.md` or `RELEASING.md` must be updated everywhere, never in one language or one place only.
- Provenance and acknowledgement: a new dependency or reference implementation must be recorded in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and in **Acknowledgements** before the code lands; Apache-2.0 items carry their §4 obligations separately.
- Never write to host / profile directories; never commit credentials, logs or `lib/` artefacts.
- Commit and release steps are in [`RELEASING.md`](RELEASING.md).

## Acknowledgements

This project builds on the following open-source work: **5 conceptual provenance items** in two categories (one of them an indirect Apache-2.0 reference, see **Notes**) plus **3 implementation references**. The full list and licence obligations live in `THIRD_PARTY_NOTICES.md`; the Chinese README is equally complete.

### Reference for the connection core

- **`dsh-dumate-connect`** (MIT, Copyright (c) Corrine Hu) — connection core for bringing the DuMate desktop app into DSH, local credentials and provider registration. The repository is not public / the link is unverified (404 in practice), so no unverified URL is cited.
- **`dumate2api`** (MIT, Copyright (c) 2026 dumate2api contributors) — https://github.com/wearetheone777/dumate2api : endpoint shape of the DuMate-to-OpenAI/Anthropic/Google gateway; `0.3.0` cloud token exchange, browser-login cookie capture and account-cookie persistence reference its `src/web-pool.js`, `src/login-browser.js` and `src/accounts.js` (`db5c434`) respectively; `0.3.1` points balance/history/check-in interfaces reference its `src/dumate-web.js` (`db5c434`).
- Together these define the connection-core evidence scope: cloud inference gateway, token-exchange protocol, browser login and read-only credentials.

### Baseline for the plugin appearance and structure

- **`dsh-connect-trae`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-trae : plugin directory skeleton, host registration flow, model management card, bilingual README and release-doc organisation.
- **`dsh-subagent-default-model`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-subagent-default-model : reference for subagent default model settings and model metadata presentation.
- Together these define how the plugin looks and is laid out: client wiring, card fields and local budget controls, configuration layering, documentation skeleton.

### Implementation references (3)

- **`corrinehu/dsh-workbuddy-connect`** (MIT, Copyright (c) 2026 Corrine Hu) — user-specified implementation reference for the connection core; the repository is not public / the link is unverified (404 in practice), so no URL is fabricated.
- **`dingminhua/dsh-connect-workbuddy`** (MIT, Copyright (c) 2026 LaoDing) — https://github.com/dingminhua/dsh-connect-workbuddy : user-specified appearance baseline; client wiring, model-card interaction, `settingsScope` usage and the five-section notice layout are also referenced from its installed version; its `THIRD_PARTY_NOTICES.md` lists `dsh-connect-trae` as its appearance baseline, so the "trae look" is aligned through that chain.
- **`dsh-connect-doubao`** (MIT, Copyright (c) 2026 Wahwayhale) — https://github.com/Wahwayhale/dsh-connect-doubao : corroborating source for the loopback route guard and the plugin-owned settings-file writes cited by `src/index.ts` / `src/settings-store.ts`; registered because those source headers cite it.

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