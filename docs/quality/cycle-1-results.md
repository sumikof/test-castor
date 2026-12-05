# Improvement cycle 1: measured results (plan items 2–10 and 11)

Scope: plan items 2–10 of `docs/quality/cycle-1-evaluation.md` §4, plus item 11 (submit pending state),
which was pulled forward because it took little effort. Item 1 (docs) was handled separately (commit 43c1864).
Baseline is `b383a21`, the evaluated code `e03d77f` plus the evaluation doc. Measured on 2026-12-05 with Node 24.22,
Void 1.13.1, local workerd and local D1.

## Method

- **Production build with data**: `PREVIEW_PORT=4199 SESSION_SIGNING_KEYS=… npm run preview:local -- --fresh`
  (item 2). This is the same build, migration and `vite preview` sequence for "before" and "after". The
  "before" run used the old migrations; `--fresh` re-applies all of them.
- **Dataset** (seeded through the public API, then direct inserts): 1 org, 1 project, 200 manual test cases,
  700 synced test cases from origin `ci-a`, and one committed session each for `ci-a`/`ci-b`/`ci-c`. Then
  **2,000 old sync sessions** were inserted straight into the preview's D1 SQLite file: 3 origins, 400 to
  317 days old, 1,800 committed and 200 expired. The evaluation's dataset had 23 committed sessions.
- **D1 calls per request**: clear `POST /cdn-cgi/local/explorer/api/local/observability/clear`, send one
  request (after one warm-up), then query the trace store at `…/observability/query`. The query reads
  the `spans` rows with `kind='d1'`, grouped by `name` (`d1_all` = query, `d1_run` = write,
  `d1_batch`), and sums `cloudflare.d1.response.rows_read`.
- **Latency**: 50 sequential requests after 5 warm-ups, p50/p95 in ms (local D1 has almost no round-trip
  time, so query counts matter more than these timings).
- **Client JS**: `npm run build`, then for every page entry in
  `.cloudflare/output/v1/workers/default/assets/.vite/manifest.json`, the gzip sizes of the page's static
  import closure plus `virtual:void-pages-client` and `pages/layout.tsx` are added up. The zod chunk is the
  one that contains `ZodError`.
- **UI audit**: Playwright Chromium 158 runs axe-core 4 (installed in a temporary directory outside the
  repo), injected with `bypassCSP`, tags `wcag2a, wcag2aa, best-practice`. It covers 13 pages (login,
  projects, testcases, testcases empty filter, detail, detail history, new, new with errors, edit, tokens,
  admin users, profile, 404) at 1280 px. Horizontal overflow (`scrollWidth > innerWidth`) is checked at
  1280 and 390 px. The detail page shows a test case with a 420-character URL, a 311-character trace, a
  300-character target, a 500-character parameter value and a 63-character tag.

## Results per item

| # | Finding | Before | After | Evidence |
|---|---|---|---|---|
| 2 | C1-02 preview recipe | bare `vite preview` with the key in the shell: `POST /api/v1/setup` → **500** (`no such table: organizations`) | `npm run preview:local -- --fresh` → setup **201**, API login **200**, `GET /login` **200**. After Ctrl-C, `git status` is clean, `.env` is gone, no `.void/local-d1.json`, no `.void/preview-*` | `scripts/preview-local.sh`. Void's preview binds only the variables named in `.env` (`withLocalPreviewBindings`) and takes their values from the shell first (`@cloudflare/vite-plugin` `loadEnv`). The script therefore adds `NAME=` lines without values while the server runs and restores `.env` on exit, so no secret is written to disk. Without `SESSION_SIGNING_KEYS` an ephemeral key is generated. The bare `npm run preview` script was removed (cd4dc9f). |
| 3 | C1-03 zod in the browser | zod chunk `limits-*.js` 19.2 kB gz on 13 page entries; list **114.9**, detail **116.9**, edit **121.7**, setup **113.5** kB gz | no zod chunk in the client manifest; list **96.8**, detail **99.0**, edit **103.8**, setup **95.6** kB gz | `src/schemas/limit-values.ts`. That is −18.1 kB (−16 %) per affected page. The final numbers include +0.5 kB for items 6 and 11. |
| 4 | C1-04 sync sessions growth | list page reads **1,803** sync_sessions rows (of 4,015 rows in total); `/sync/status` reads 1,803 (of 2,709); table never pruned | both read **15** sync_sessions rows (index seeks, 5 per origin), the same with 2,003 or 3 rows in the table. One cron run deleted **2,000** sessions in 5 batches (46 ms), leaving **3** (the latest per origin) | Recursive-CTE loose index scan on the new `ix_sync_project_origin_committed` index, plus `purgeSyncSessionBatch` in the cron. It keeps the latest committed session per (project, origin), any session an observation refers to, and any session with work data left. DB tests in `tests/db/sync.test.ts` (status contract) and `tests/db/maintenance.test.ts` (sweep). API output unchanged (API regression 183/183, same body size). |
| 4 | latency (same dataset) | list page p50/p95 **21.6/29.7 ms**; `/sync/status` **19.1/24.6 ms** | list **14.1/20.1 ms**; `/sync/status` **7.7/12.4 ms** | measured before the sweep, so the table still had 2,003 rows |
| 8 | C1-05 query count | S-08 list page **8** D1 queries; `/sync/status` **6** + 1 write | list **6**; `/sync/status` **4** | the three counters are one `SUM(...)` query |
| 9 | C1-13 `last_used_at` | every bearer request **+1 `d1_run`** (API list, get, sync status); sync start/chunk/commit: 1+1 / 1+1 / 3 runs+4 batches (evaluation) | bearer requests inside the 60 s window: **0** writes; sync start `d1_batch` 1, chunk `d1_batch` 1, commit window `d1_run` 1 + `d1_batch` 1 | per-isolate memo in `touchTokenLastUsed`. The SQL guard is kept for other isolates. The new DB test fails on the old code. |
| 10 | C1-12 chunked page-action body | 21 MB chunked `POST /login?login` → **200** (parsed, 0.32 s) | 2 MiB chunked → **413** (probe `C1-12 …`, `tests/unit/middleware.test.ts`) | `hono/body-limit` now also covers non-/api paths. A body that declares Content-Length still gets 413 as before. |
| 5 | C1-06/C1-15/C1-08 UI | axe **2** violations (tokens `.badge` color-contrast 3.72:1; detail `heading-order` h1→h3); horizontal overflow on **detail at 1280 and 390** (scrollWidth 3,888 / 3,780) | axe **0** violations on 13 pages; overflow on **0** of 13 pages × 2 viewports; breadcrumb shows `プロジェクト > Perf Project > テストケース > 新規作成` | `overflow-wrap: anywhere` on `.multiline`, `.diff-row` and `.badge`; `--color-success` `#187a4c` (4.8:1 on `#e8f6ef`); field headings are `h2`; separators come from `.breadcrumb-entry + .breadcrumb-entry::before`; the select-all label is `nowrap`. New spec `tests/regression/ui/60-long-text-and-submit.spec.ts`. |
| 6 | C1-07 two sources of role rules | **23** literal role arguments in page guards; **4** role-name comparisons in `src/ui` (`frame.tsx`) | `grep -rnE "role (===\|!==) '\|'(admin\|editor\|viewer)'\)" pages src/ui` → **0** | `src/domain/rbac.ts` (moved from `src/server/auth`). `requirePageUser`, `requirePageProjectContext` and `requirePageTestCase` take a capability, and `useCapabilities().allows(capability)` replaces `useRole`. UI regression role matrix 50/50. |
| 7 | C1-11 dead code | knip with entry config: **18** unused exports + **19** unused exported types + **1** duplicate export; **6** dead CSS rule groups (+ the stale header comment) | `npm run lint:unused` (knip 6.51.1, `knip.json`) → **0** findings, and it runs inside `npm run check`; dead CSS selectors **0** (class scan of `app.css` against `src`/`pages`) | 4 declarations deleted, the rest un-exported. The rate limiter DO is imported through its default export, and the binding is still in the build (`RATE_LIMITER` in `worker.config.json`). `SharedData` stays exported (`@public`) because it is augmented by `src/ui/shared.ts`. |
| 11 | C1-10 double submit (pulled forward, S) | a second click 200 ms into a slow (1 s) create request → **2** test cases | **1** test case; the button gets `is-loading` and `aria-busy` | `src/ui/components/submit-guard.ts` (root layout). Only POST forms are handled, and submits a component already cancelled are skipped. The button is not `disabled`, so its name/value stays in the form data. Forms work unchanged without JS (`40-nojs.spec.ts` passes). The spec fails with the guard removed (2 rows). |

The evaluation's rows read for the detail page, API list and API get are unchanged (4/1,310/4). The 1-row
difference is the `last_used_at` UPDATE that is no longer sent.

## Gates (final tree, 6306128 + this file)

| Gate | Result |
|---|---|
| `npm run check` (oxlint, knip, tsc, vitest) | exit 0; **289/289** tests (baseline 285; +4: status contract, retention sweep, memo, chunked page body) |
| `npm run build` | exit 0 |
| `tests/regression/run.sh api` | exit 0; **183/183** |
| `tests/regression/run.sh ui` | exit 0; **50/50** (baseline 47; +3 in `60-long-text-and-submit.spec.ts`) |
| `bash tests/security/probe.sh` | exit 0; **27/27** (baseline 26; +1 `C1-12`). In 1 of 3 runs the existing probe `SEC-03 20 MB chunked body` got 500 instead of 413 from the dev server's proxy. That is the same Node/undici proxy error seen on `vite preview` when a 21 MB body is cut off by an early response. The next 2 runs passed 27/27. |

Not changed: plan items 12–14 (path alias, daily cron table counts, CI) remain deferred as planned.
