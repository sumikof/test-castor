# Improvement cycle 1 — independent evaluation and plan

- Evaluated commit: `e03d77f` (main working tree, clean). Evaluator: independent reviewer (did not write the code).
- Gates as reported by the lead and not re-run here except where noted: `npm run check` (285 tests), `npm run build`,
  API regression 183/183, UI regression 47/47, security probe 26/26, Docker build healthy.
- Re-measured here: `npx vitest run` 285/285 in **10.1 s** wall; `npm run build` **1.2 s**.
- Method: static tools (knip, jscpd, greps), a production build served by `vite preview` with a temporary
  `VOID_PERSIST_TO` and a seeded dataset (900 test cases, 23 committed sync sessions), per-request D1/DO call counts from
  the local observability API (`/cdn-cgi/local/explorer/api/local/observability`), Playwright screenshots (1280 and 390 px)
  and axe-core 4 (wcag2a, wcag2aa, best-practice) injected into 13 pages. All temporary state (server, `.env`,
  `.void/local-d1.json`, `.void/preview-*`) was removed afterwards; `git status` is clean.

## 1. Scores

| # | Dimension | Score (1-5) | Justification |
|---|---|---|---|
| 1 | Architecture & Void utilization | **4** | Uses Void's standard features where they fit: file-based pages with `*.server.ts` loaders and named actions, root layout, `defineHead` + `head.titleTemplate`, `routing.headers`, `typedRoutes` (`Href`), `defineEnv`, `defineScheduled`, `defineDurableObject`, `_error`/`_not-found` pages, `void/db` with `setSession('first-primary')`. Routes and actions are thin and share one service layer (`src/server/*`); domain code (`src/domain/*`) has no framework imports. Custom middleware covers only what Void does not offer (CSP/HSTS in prod only, API error envelope, API origin check, body limits, session, setup redirect) and each is justified in an ADR. Deductions: role rules have two sources of truth (C1-07), 45 files reach `src/` through 4–7 `../` levels (C1-09). |
| 2 | Dead code / unused deps / duplication | **4** | knip (with Void entry points configured): **0 unused files, 0 unused dependencies**, 19 unused exports + 20 unused exported types (mostly re-exports and helpers only used in-module). jscpd `--min-lines 8`: **4 clones, 38 lines (0.35%)**. No legacy code left (no htmx, Hono JSX, libsql, `start:node`, `HX-Request`; X-CSRF-Token only in the dual-target regression helpers, on purpose). No TODO/FIXME. 5 dead CSS rule groups (C1-11). |
| 3 | Code quality & maintainability | **4** | Zero `any`, zero `@ts-ignore`/lint disables, six `as X` casts in total, strict + `noUncheckedIndexedAccess`. Consistent error model (`ApiError` → envelope; `HTTPException` → error pages; `ValidationError` → field errors). Thorough doc comments that cite requirement IDs. Tests are meaningful (761 `expect`s, only 2 `toBeTruthy/toBeDefined`; real Miniflare D1, OCC races, parallel rate-limit bursts). Largest files are acceptable (`src/server/testcases.ts` 724, `testcase-detail.tsx` 564, `testcase-list.tsx` 515 lines). Gaps: no route/page-level tests inside `npm run check` (only the out-of-band regression suites), fixed `waitForTimeout(150)` in UI specs. |
| 4 | Performance | **4** | On `vite preview` every measured request is fast (table below; list page p95 19 ms, API list p95 13 ms, sync commit of 100 observations p50 25 ms). Worker bundle 761 kB JS raw / 204 kB gzip. Deductions: zod (19.2 kB gzip) ships to the browser on 6 pages through `src/schemas/limits.ts` (C1-03); the S-08 list reads **every** committed sync session of the project on each load and that table is never pruned (C1-04); 8 D1 queries per list page where 6 suffice (C1-05). |
| 5 | Security (residual) | **4** | SEC-01..07 fixed and probed; CSP holds in prod (it even blocked axe injection until `bypassCSP`). New residuals are Low: chunked bodies bypass the size cap on page actions (C1-12), SEC-08 (README) still open (C1-01). |
| 6 | UI/UX & accessibility | **3** | Accessibility is good: axe found only **2 violations on 13 pages** (1 color-contrast, 1 heading-order), skip link, landmarks, labelled fields with `aria-invalid`/`aria-describedby`, visible 2 px focus outline on every tab stop, server-side validation messages next to fields, empty and 404 states render. Usability defects: long unbroken text overflows the detail page horizontally on desktop and mobile (C1-06), breadcrumb separators lost in the migration (C1-08), no pending/disabled state on submit buttons (C1-10), "全選択" label wraps one character per line, mobile list needs a full screen of filters before the first row. |
| 7 | DX & documentation | **2** | Tooling is fast and simple (check 10 s, build 1.2 s, one `npm run check`). But the entry documentation is wrong: README describes the legacy stack and its insecure fallback key, and five more docs describe Hono JSX/HTMX/libSQL/better-sqlite3/double-submit CSRF as current (C1-01). The documented production check `npm run build && npm run preview` does not work as written: the preview has no tables and ignores shell env vars (C1-02). |
| 8 | Ops cost | **4** | Per-request D1 counts are small (table below), anonymous `/login` and `/api/v1/health` issue 0 queries (setup flag cached per isolate), DO is used only for rate limits (1 RPC per sync call, 4 per login) and self-deletes by alarm. Deductions: unbounded `sync_sessions` growth (C1-04), one UPDATE round trip per bearer request for `last_used_at` even when throttled (C1-13), hourly cron runs 11 full `COUNT(*)` scans (C1-14). |

## 2. Measurements

### 2.1 Latency on the production build (`vite preview`, local workerd + local D1, 50 requests after 5 warm-ups, sequential)

Dataset: 1 org, 1 project, 200 manual + 700 synced test cases, 23 committed sync sessions.

| Request | p50 | p95 | Body |
|---|---|---|---|
| GET `/projects/:pid/testcases` (SSR page, 20 rows) | 14.4 ms | 19.2 ms | 34 kB |
| GET `/projects/:pid/testcases?limit=100` | 17.6 ms | 25.0 ms | 137 kB |
| GET `/projects/:pid/testcases/:id` | 7.6 ms | 10.5 ms | 8.9 kB |
| GET `…/:id?tab=history` | 10.5 ms | 14.7 ms | 8.0 kB |
| GET `/projects` | 6.3 ms | 9.0 ms | 3.2 kB |
| GET `/login` (anonymous) | 3.4 ms | 4.4 ms | 2.2 kB |
| GET `/api/v1/projects/:pid/testcases` (cookie / bearer) | 9.0 / 10.1 ms | 13.2 / 13.0 ms | 11.7 kB |
| GET `/api/v1/projects/:pid/testcases/:id` | 7.1 ms | 12.6 ms | 1.0 kB |
| GET `/api/v1/projects/:pid/sync/status` | 11.2 ms | 15.8 ms | 175 B |
| sync start / chunk(100) / commit(100 known), n=20 | 10.2 / 17.3 / 24.8 ms | 15.4 / 25.9 / 77.4 ms | — |
| seed: chunk 500 new + commit (3 windowed steps) | 58 ms + 834 ms | — | — |
| login (PBKDF2 600k) | 111 ms | — | — |

Local D1 has near-zero round-trip time, so in production the **query count** (2.2) dominates; each extra sequential
primary query costs one Worker→D1-primary round trip.

### 2.2 D1 / Durable Object calls per request (observability spans, one request each)

| Request | D1 reads | D1 writes/batches | DO RPC |
|---|---|---|---|
| S-08 list page (also the client-navigation data request) | 8 | 0 | 0 |
| Detail page / `?tab=history` | 3 / 6 | 0 | 0 |
| `/projects` page / `/` (signed in) | 2 / 1 | 0 | 0 |
| `/login` anonymous, `/api/v1/health` | 0 | 0 | 0 |
| API list (cookie) / (bearer) | 4 / 4 | 0 / **1 run** | 0 |
| API get test case (bearer) | 3 | **1 run** | 0 |
| API sync status (bearer) | 6 | **1 run** | 0 |
| sync start / chunk(100) / commit | 2 / 5 / 7 | 1 run+1 batch / 1+1 / 3 runs+4 batches | 1 / 1 / 1 |
| API login | 1 | 2 runs | 4 |

The "1 run" on every bearer request is `touchTokenLastUsed` (`src/server/tokens.ts:72`): the throttle is in the `WHERE`
clause, so the UPDATE is always sent.

### 2.3 Bundles (`npm run build`)

- Worker: 761 kB JS raw / **204 kB gzip** (well inside Workers limits). `index.js` 323 kB, `schemas-*.js` 107 kB, `clock-*.js` (drizzle) 83 kB.
- Client JS on the S-08 list page ≈ **117 kB gzip**: `pages-client` 73.5 (React DOM + Void router) + `jsx-runtime` 18.7 +
  **`limits` 19.2 (zod)** + `testcase-list` 3.5 + `frame` 2.3. Detail page ≈ 118 kB (`testcase-detail` 4.7). CSS 3.4 kB gzip.
- The `limits-*.js` chunk is zod (contains `$ZodType`, `ZodError`); the manifest shows it imported by the testcase list,
  testcase form, testcase fields, `admin/users/new`, `admin/users/[id]/edit`, `profile`, `setup`, `projects/new`,
  `tokens/new` entries.

### 2.4 Static analysis

- `npx -y knip@latest --config <entries: pages/**, routes/**, middleware/*, crons/*, durable-objects/*, env.ts, tests/**>`:
  unused files 0, unused deps 0, unused exports 19 (e.g. `renderExamplesTable` gherkin.ts:110, `can` rbac.ts:33,
  `toValidationIssues` validation.ts:7, `clientMessage` fields.tsx:39, `organizationIdOf` guards.ts:101,
  `bearerTokenOf`/`presentsBearer` re-export guards.ts:66), unused exported types 20, duplicate export
  `RateLimiter|default` (durable-objects/rate-limiter.ts). Without the entry config knip reports all 100 Void entry files
  as unused, so knip needs a config before it can run in CI.
- `npx -y jscpd --min-lines 8 src pages routes middleware`: 4 clones / 38 lines / 0.35 %. At `--min-lines 5`: 24 small
  clones, mostly the 7-line guard prologue repeated across `routes/api/v1/**` (acceptable; see rejected R-03).
- Legacy greps (htmx, hono/jsx, better-sqlite3, libsql, start:node, wrangler.jsonc, csrf, HX-Request) in code: none
  outside comments, the Dockerfile comment about void's own better-sqlite3 dependency, and the regression helpers that
  must still drive the legacy target (`tests/regression/run-against-legacy.sh`).

### 2.5 UI audit (axe-core 4.x, desktop; screenshots desktop + mobile)

Pages: login, projects, testcases, testcases (empty filter), detail, detail-history, new, new with errors, edit,
tokens, admin users, profile, 404. Violations: `color-contrast` (serious, tokens page `.badge` #1e8e5a on #e8f6ef =
3.71:1 < 4.5:1), `heading-order` (moderate, detail page `h3` directly after `h1`). Horizontal overflow: detail page on both
viewports. Console: only the expected 404 of the not-found page.

## 3. Findings

| ID | Sev | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| C1-01 | **High** | Entry docs describe the legacy system as current, including the removed insecure fallback key (SEC-08 still Open). A new developer following README runs non-existent scripts and believes a dev fallback key exists. | `README.md:4-5` (Hono JSX + HTMX, on-prem better-sqlite3), `:28-35` (`postinstall` htmx, `wrangler dev`, `test:unit`, `start:node`), `:57`, `:89`, `:99` (fallback `dev-insecure-key`), `:115` (`maintenance:node`, `TMS_DB_PATH`); `docs/HANDOVER.md:15,30,34,36,39,59,67,73` (815 tests, `src/storage/*`, node22); `docs/architecture.md:49,61,70,82,94,110,119`; `docs/operations.md:28,43,46,88,153,201-202`; `docs/auth-security.md:75-85,244` (double-submit CSRF, `hx-headers`); `docs/data-model.md:93,557`; `docs/data-migration.md` is correctly historical. Grep hit counts: README 19, HANDOVER 13, architecture 8, operations 6. `security-assessment.md:381` SEC-08 Open. | Rewrite README around the Void stack (setup, scripts as in package.json, env from env.ts, `void secret put`, deploy, links to development.md/ADRs). Update architecture/operations/auth-security/data-model sections or mark them superseded with a pointer to `docs/migration/target-architecture.md` and the ADRs. Turn HANDOVER into the current state. Close SEC-08. |
| C1-02 | Medium | The documented production-like check does not work: `vite preview` starts with an empty local D1 (every query fails `no such table`) and ignores `SESSION_SIGNING_KEYS` from the shell (`ConfigError: SESSION_SIGNING_KEYS is not set`); it also rewrites `.void/local-d1.json` and leaves `.void/preview-*`. | `docs/development.md:65` says only `npm run build && npm run preview`. Reproduced: setup → 500 (no tables) until `npx void db migrate`; login → 500 until a `.env` file was created. | Document (or script, e.g. `scripts/preview.sh`) the working sequence: temp `VOID_PERSIST_TO`, `void db migrate`, keys in `.env`, restore `.void/local-d1.json`. Ideally reuse the temp-dir logic of `tests/regression/run.sh`. |
| C1-03 | Medium | zod (19.2 kB gzip, ~16 % of the page's JS) is shipped to the browser only because client components import the `LIMITS` constants from a module that also builds zod schemas. | `src/schemas/limits.ts:1` `import { z } from 'zod'`; imported by `src/ui/components/testcase-fields.tsx:9`, `src/ui/testcase-form.ts:7`, `src/ui/testcase-list.ts:4`, `pages/profile.tsx:2`, `pages/setup.tsx:1`; build chunk `limits-CDT7oUNs.js` 66 kB / 19.2 kB gz. | Move the plain constants to a zod-free module (e.g. `src/schemas/limit-values.ts`) re-exported by `limits.ts`; client code imports only that. Verify with the build manifest that no client entry imports zod. |
| C1-04 | Medium | `sync_sessions` rows are never deleted, and the S-08 list page and `GET /sync/status` load **all** committed sessions of the project to pick the latest per origin in JS. Cost grows linearly forever (e.g. 3 origins syncing hourly ≈ 26 k rows/year read on every list view). | `src/server/sync/status.ts:30-44` (select all committed, dedupe in a Map); `src/server/maintenance.ts:98-100` only flips `active→expired`; no `delete(syncSessions)` anywhere (`grep`). | Select the latest row per origin in SQL (`GROUP BY origin` with `MAX(committed_at)` or a window function, using `ix_sync_project_committed`), and add a retention sweep for committed/expired sessions older than N days (keep the latest per origin) to the maintenance cron. |
| C1-05 | Low | S-08 list page issues 8 D1 queries; three are separate `COUNT(*)` over the same project rows. | `src/server/sync/status.ts:45-51` (unreviewed / drift / stale counts) + list count + rows + session + project + sync sessions; span count = 8. | Fold the three counts into one `SELECT SUM(CASE …)` (8 → 6 queries). |
| C1-06 | Medium | Long unbroken text (URLs, identifiers, stack traces pasted in Given/When/Then) overflows the detail page horizontally on desktop and mobile. | Playwright: `document.documentElement.scrollWidth > innerWidth` on detail (1280 and 390 px); screenshot shows the Given/When paragraphs running past the card. `src/ui/app.css` has `overflow-wrap:anywhere` only for selected classes (lines 845, 924-947, 997), not the detail field values. | Add `overflow-wrap: anywhere` (and `white-space: pre-wrap` where newlines matter) to the detail field value container. |
| C1-07 | Medium | Authorization rules have two sources of truth: the API uses `CAPABILITY_MIN_ROLE` (rbac.ts calls itself "the single place"), but 23 page guards pass literal roles and the UI's `useRole` hardcodes them; `can()` is unused. A future capability change can silently diverge between API and UI. | `src/server/auth/rbac.ts:1-3,22-35`; `grep requirePage*(c, '<role>')` → 23 hits in `pages/**`, `src/ui/server/*`; `src/ui/components/frame.tsx:141-150`; knip: `can` unused. | Make page guards take a capability (`requirePageUser(c, 'testcase.write')`) resolved through `CAPABILITY_MIN_ROLE`, and derive `useRole` flags from it. Mechanical change, covered by the regression suites. |
| C1-08 | Low | Breadcrumb separators were lost in the migration: items render run together ("プロジェクトPerf Projectテストケース TC 199"). | Legacy `src/http/ui/layout.tsx:187` rendered `<span class="breadcrumb-sep">></span>`; new `src/ui/components/frame.tsx:97-115` does not; `.breadcrumb-sep` CSS (`app.css:184`) is now dead. Screenshots desktop-detail / desktop-new-errors. | Add the separator via CSS `.breadcrumb-entry + .breadcrumb-entry::before { content: '>' }` (keeps the DOM/test ids unchanged) and drop the dead rule. |
| C1-09 | Low | Deep relative imports: 45 files import `src/` with 4 to 7 `../` (e.g. `'../../../../../../../src/server/rate-limit'`). Hard to read and to move files. | `grep -c '../../../../' pages routes` → 45 files; `@schema` alias proves aliases work with Void. | Add one alias (e.g. `~/` → `src/`) in `tsconfig.json` paths + `vite.config.ts`/`vitest.config.ts` `resolve.alias`; codemod imports. |
| C1-10 | Low | No pending feedback on form submits: buttons stay enabled, so slow submits can be repeated (e.g. duplicate test case on double click). The `.btn.is-loading` style exists but is never applied. | `grep useFormStatus\|is-loading` in `src/ui`, `pages` → only CSS `app.css:325-329`. | Small client hook that adds `is-loading`/`disabled` after the first submit event (progressive enhancement; keep forms working without JS). |
| C1-11 | Low | Dead code: 19 unused exports, 20 unused exported types, unused CSS (`.alert-success`, `.breadcrumb-sep`, `.btn.is-loading`, `.param-table`, `.badge-human`, `.badge-machine`). Stale header comment in `app.css:2` (task-17-brief). | knip output (2.4); CSS class scan against TSX. | Delete or un-export; keep a knip config in the repo (dev-only via `npx`) so the check is repeatable. |
| C1-12 | Low | Page actions only check a declared `Content-Length`; a chunked body to an unauthenticated page action is read and parsed in full. A 21 MB chunked POST to `/login?login` returned 200 after 238 ms (a 2 MB body with Content-Length gets 413 as designed). Bounded by Cloudflare's request-size limit and isolate memory. | `middleware/03.body-limit.ts:62-67`; curl reproduction on preview. | Apply `hono/body-limit` with `BODY_LIMITS.default` to non-API POSTs too (it counts streamed bytes), or reject `Transfer-Encoding: chunked` without length on page actions. |
| C1-13 | Low | Every bearer request sends an UPDATE for `last_used_at` (one extra primary round trip per sync start/chunk/commit and per API read), even though the value changes at most once a minute. | `src/server/tokens.ts:72-88`; spans: `d1_run` +1 on every bearer request (2.2). | Keep an in-isolate `Map<tokenId, lastTouched>` and skip the UPDATE inside the throttle window (the DB `WHERE` guard stays for cross-isolate correctness). |
| C1-14 | Low | Hourly cron runs `COUNT(*)` on 11 tables only to log them; on D1 this reads every row of `test_case_observations`/`test_case_history` each hour (billed rows read; slows the cron as data grows). | `src/server/maintenance.ts:121-141,181`. | Log counts once a day (or only of the tables the cron touched), or drop them in favor of the D1 dashboard. |
| C1-15 | Low | Contrast and heading order: `.badge` success colors 3.71:1 (WCAG AA needs 4.5:1); detail page jumps `h1` → `h3`. Plus "全選択" label wraps one character per line and on mobile the filter panel fills the first screen. | axe results (2.5); screenshots desktop/mobile-testcases. | Darken `--color-success` text for badges; use `h2` for the detail field headings; `white-space: nowrap` on the select-all label; optionally collapse filters in a `<details>` on narrow screens. |
| C1-16 | Low | Test-suite gaps: routes, page loaders/actions and middleware ordering are exercised only by the out-of-band regression suites (need a dev server, separate `npm install` with its own vitest 3.2), not by `npm run check`; UI specs use fixed `waitForTimeout(150)`; no coverage measurement. | `vitest.config.ts` (unit + db projects only); `tests/regression/ui/10-journey.spec.ts:19`, `30-admin-users-profile.spec.ts:10`; `tests/regression/package.json`. | Run the API regression suite in CI (it is the real contract test); replace fixed sleeps with web-first assertions. A coverage report is optional. |
| C1-17 | Info | Per-request HMAC `importKey` for session verification, PBKDF2 600k on login (111 ms locally; CPU-billed on Workers). Both are correct and small; caching the `CryptoKey` per isolate would save a fraction of a millisecond. | `src/server/auth/session-cookie.ts:27-33`. | No action in cycle 1 (see R-05). |

What is good and should be kept: the thin route/action → service layering, shared validation schemas, the D1 batch +
guarded-write patterns with tests on a real Miniflare D1, per-isolate caching of signing keys and the setup flag,
self-cleaning DO rate limiter, prod-only CSP/HSTS, ADR trail for every deviation from Void defaults.

## 4. Prioritized improvement plan

Importance: H/M/L. Cost: S (< 0.5 day), M (0.5–2 days), L (> 2 days).

| Prio | Item | Findings | Importance | Expected effect (measurable) | Cost | Risk | Cycle |
|---|---|---|---|---|---|---|---|
| 1 | Rewrite README; update or supersede architecture, operations, auth-security, data-model, HANDOVER; close SEC-08 | C1-01 | H | Legacy-term grep (`htmx|hono/jsx|libsql|better-sqlite3|start:node|x-csrf|wrangler`) in README + current docs: 50+ hits → 0 outside clearly marked history; every command in README exists in package.json | M | Low | **1** |
| 2 | Working preview recipe (doc + small script that restores `.void/local-d1.json`) | C1-02 | M | `npm run build` + preview script → setup/login return 201/200 on a clean checkout; `git status` clean afterwards | S | Low | **1** |
| 3 | Zod-free `LIMITS` module for client code | C1-03 | M | Client JS on list/detail/form pages −19 kB gzip (≈ 117 → 98 kB, −16 %); no client manifest entry imports the zod chunk | S | Low | **1** |
| 4 | Latest-per-origin in SQL + retention sweep for old sync sessions | C1-04 | M | List page and `/sync/status` read ≤ (origins) sync rows instead of all; `sync_sessions` row count bounded; new DB test for the sweep | M | Medium (touches cron + status contract; regression suite covers status shape) | **1** |
| 5 | Detail-page text wrapping; breadcrumb separator via CSS; select-all label; badge contrast; heading level | C1-06, C1-08, C1-15 | M | Playwright: no horizontal overflow on 13 pages × 2 viewports; axe violations 2 → 0; breadcrumb shows `>` | S | Low (CSS + one tag change; test ids unchanged) | **1** |
| 6 | Page guards and `useRole` driven by `CAPABILITY_MIN_ROLE` | C1-07 | M | Literal role arguments in pages: 23 → 0; one table decides API and UI | S–M | Low–Medium (authz code; regression suites cover role matrix) | **1** |
| 7 | Remove dead exports/CSS, commit a knip config, add `npx knip` to the check docs | C1-11 | L | knip: 19 + 20 → 0 unused exports/types; dead CSS selectors 6 → 0 | S | Low | **1** |
| 8 | Merge the 3 status counts into one query | C1-05 | L | S-08 list page 8 → 6 D1 queries | S | Low | **1** (with item 4) |
| 9 | In-isolate throttle for `last_used_at` | C1-13 | L | Bearer requests within the throttle window: −1 D1 write query each (sync commit 3 runs → 2) | S | Low | **1** |
| 10 | Stream-counting body limit for page actions | C1-12 | L | 21 MB chunked POST to `/login?login` → 413 instead of 200 | S | Low | **1** |
| 11 | Submit pending state (`is-loading` + disabled after first submit) | C1-10 | L | Double click on "作成" creates one test case (new UI spec) | S | Low–Medium (must not break no-JS submit or regression specs) | Deferred (cycle 2) |
| 12 | Path alias for `src/` and codemod | C1-09 | L | Max relative depth 7 → 0 in pages/routes; no behavior change | M (touches ~100 files) | Low but noisy diff that conflicts with every in-flight branch | Deferred (do when no parallel work is open) |
| 13 | Daily instead of hourly table counts in the cron | C1-14 | L | Full-table rows read by the cron −96 % | S | Low | Deferred (cheap; bundle with any cron change) |
| 14 | API regression suite in CI; replace fixed sleeps in UI specs | C1-16 | M | Contract suite runs on every PR; 0 `waitForTimeout` in specs | M | Low | Deferred (needs CI decision; no CI config exists yet) |

Rejected as over-engineering (no measurable benefit at this size):

- **R-01** Nested `pages/projects/[pid]/layout.tsx` for the project header: the project still has to be loaded by each
  loader (layouts have no loaders; data would go through `shared`), so it moves code without removing queries.
- **R-02** Switching forms to Void `useForm`/`<Form>`: breaks the no-JS requirement (ADR-0002 verified `<Form>` needs JS).
- **R-03** Abstracting the 7-line guard prologue of API routes into a route factory: duplication is 0.35 %, the explicit
  prologue is what makes each route's auth reviewable at a glance (security assessment §3.2 relies on it).
- **R-04** Islands mode or replacing React to shrink client JS: 98 kB gzip after item 3 is acceptable for an internal
  tool; islands would lose client navigation (ADR-0002).
- **R-05** Caching the HMAC `CryptoKey` / lowering PBKDF2 iterations: sub-millisecond gain, or weaker password storage.
- **R-06** Replacing custom session auth with Void auth: ADR-0005 (cookie byte-compatibility with migrated sessions);
  no defect found.
- **R-07** Read replicas for page reads: `first-primary` on credentialed requests is a deliberate correctness choice
  (revoked sessions/tokens), and per-request query counts are already low.
