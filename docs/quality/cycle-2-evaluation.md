# Improvement cycle 2 — independent review of cycle 1 and re-evaluation

- Evaluated commit: `7628bda` (clean tree). Baseline of cycle 1: `b383a21`. Evaluator: independent reviewer (did not write the code).
- Date 2026-12-05, Node 24.22.3, Void 1.13.1, local workerd + local D1.
- Gates re-run by the reviewer: `npm run check` exit 0 (289/289 tests, knip 0, 13.1 s wall); `npm run build` exit 0 (1.2 s);
  `tests/regression/run.sh api` 183/183 (32 s); `tests/regression/run.sh ui` 50/50 (41 s); `tests/security/probe.sh` 27/27 in 3 of 3 runs;
  `npm run format:check` **fails** (2 files); `docker compose -p tmsreview … up --build` healthy after 10 s (build 41 s, cached base image).
- Temporary state (dev/preview servers in scratch dirs, docker project `tmsreview` with `down -v`, `.void/local-d1.json`,
  `.void/entry.ts` regenerated after the container overwrote it — see C2-05) was cleaned up; `git status` shows only this file.

## Part A — review of improvement cycle 1

### A.1 Verdict per plan item

| # | Item | Done? | Re-measured by the reviewer | Verdict |
|---|---|---|---|---|
| 1 | Docs rewrite, SEC-08 | Yes. README/CLAUDE/architecture/operations/auth-security/api-reference/screens describe the Void stack; HANDOVER removed (history pointer in architecture.md:328); SEC-08 Fixed (security-assessment.md:381). Relative-link check over README, CLAUDE.md, docs/*.md: 0 broken. | 21 claims sampled (A.3): 17 correct, 2 partly right, **2 wrong** (`npm run check` described as "lint → typecheck → test" in README.md (npm scripts table) and CLAUDE.md (commands table); knip (`lint:unused`) is missing and the `lint:unused` script is not listed). | **Needs fix** (2 lines) |
| 2 | `preview:local` | Yes (`scripts/preview-local.sh`). | `PREVIEW_PERSIST_TO=<tmp> npm run preview:local -- --fresh`: "Applied 4 migrations", served the build. After SIGINT: no `.env` left, no new `.void/preview-*`. The script restores `.void/local-d1.json` to what it was **when it started**. | **Accepted** |
| 3 | zod-free `LIMITS` | Yes (`src/schemas/limit-values.ts`). | The build manifest has no client chunk that contains `ZodError`/`$ZodType`/`zod`. Static import closure + pages-client + layout, gzip: list 99.1 kB, detail 101.4 kB, edit 106.3 kB, setup 97.9 kB. My sums run about 2 kB higher than the claimed 96.8/99.0 because I count the layout closure differently; the ~18 kB drop, matching the size of the old zod chunk, is confirmed. Nothing stops a regression (C2-04). | **Accepted** |
| 4 | Latest-per-origin SQL + retention sweep | Yes (`src/server/sync/status.ts:38`, `src/server/maintenance.ts:141`). | `EXPLAIN QUERY PLAN` on a copy of the local preview D1: every step is `SEARCH sync_sessions USING COVERING INDEX ix_sync_project_origin_committed` (`project_id=? AND status=?`, then `AND origin>?`, then `AND origin=?`), and the final row comes by `rowid`, with no table scan and no temp B-tree. So rows read grow with origins, not sessions. Purge plan: `SCAN s` (bounded table, LIMIT 500) plus covering-index seeks on `ix_obs_project_token`, `uq_seen`, `uq_staging`. DB tests cover the contract and the sweep. | **Accepted** (pre-existing leak it exposes: C2-01) |
| 4m | Migration `20261205050335_harsh_falcon.sql` | — | Applied 0000–0002, inserted 1,000 sessions, applied harsh_falcon: row count and checksum unchanged, `integrity_check ok`. Only `DROP INDEX ix_sync_project_committed` + `CREATE INDEX`, and no other query needs the dropped column order (grep `committed_at`: only status.ts/maintenance.ts/commit.ts write). `-- void:allow-destructive` is **justified** and the comment says why. The journal (`meta/_journal.json` idx 3) and snapshot are present. The naming jumps from `0002_` to a timestamp prefix (Void generator default), but it still sorts correctly. | **Accepted** |
| 5 | Wrap, breadcrumb, contrast, headings, nowrap | Yes. | `--color-success #187a4c` on `#e8f6ef` = **4.80:1** (computed). Detail headings are `h2` (`testcase-detail.tsx:249-271`). `.breadcrumb-entry + .breadcrumb-entry::before` (app.css:183). `overflow-wrap:anywhere` on the value containers. UI regression 50/50, including `60-long-text-and-submit.spec.ts`. axe was not re-run. | **Accepted** |
| 6 | Capability-driven guards / UI | Yes (`src/domain/rbac.ts`). | Grep for role literals in pages/src/ui/routes: only the rbac table, the "editor" default of the user-create form, the setup/last-admin SQL in `src/server`, and a doc comment. That is **0 authz decisions on literals**. Small remaining inconsistency: API routes pass `role: CAPABILITY_MIN_ROLE['x']` (22×) while pages pass the capability itself (C2-10). | **Accepted** |
| 7 | Dead code, knip | Yes. | `npx knip` → exit 0, no output; `lint:unused` is part of `npm run check`. | **Accepted** |
| 8 | 3 counts → 1 query | Yes (`currentCounts`, status.ts:59). | Code inspection: one `SUM(CASE…)` select; runs in parallel with the CTE (`Promise.all`). | **Accepted** |
| 9 | In-isolate `last_used_at` throttle | Yes (`src/server/tokens.ts:73-103`). | Memo capped at 1,000 entries; the SQL guard is kept; the DB test fails on the old code (per results). Small and not over-engineered. | **Accepted** |
| 10 | Stream-counting limit for page actions | Yes (`middleware/03.body-limit.ts:44-73`). | 2 MiB chunked `POST /login?login`: the **worker answered 413 every time** (workerd access log: 45/45 "413 Payload Too Large"; observability spans 45/45 outcome ok). The HTTP status seen by curl through the Node proxy was 413 in 16/20 runs (dev) and 13/15 (preview); the rest were proxy 500s (A.2). | **Accepted** |
| 11 | Submit pending state (pulled forward) | Yes (`src/ui/components/submit-guard.ts`). | Logic reviewed: POST forms only; skips `defaultPrevented`; does not set `disabled` (keeps the submitter's name/value); bfcache reset. `40-nojs` and the new double-submit spec pass. Gap: after a network error or a browser Stop the form stays locked until reload (C2-11). | **Accepted** |

No regressions were found: same gate results as claimed. Nothing qualifies for Revert: every item has a measured or
verified effect, and none adds a layer that was not needed.

### A.2 The SEC-03 / C1-12 "500 for a chunked oversize body" — root cause

**Not a server bug: it comes from the local Node→workerd proxy (Miniflare `dispatchFetch`, undici).** Evidence:

1. Dev server (temp state, port 5191), 20 loops × 3 requests: API 20 MB chunked → 413 20/20; API 20 MB with Content-Length → 413 20/20;
   page 2 MiB chunked → 413 16/20, **500 4/20**. Each 500 matches a vite log line `Internal server error: fetch failed` raised in
   `undici … processResponse` ← `miniflare … dispatchFetch` ← `@cloudflare/vite-plugin request-handler`, with no app log at all.
2. `vite preview` build (`preview:local`, port 4198), 15 loops: API 20 MB chunked → **500 in 11/15** (and one curl `100`), page chunked 2 MiB
   → 500 in 3/15, and even page 2 MiB *with Content-Length* → 500 in 5/15. In the same log, workerd printed `POST … 413 Payload Too Large (2–4 ms)`
   for **all 45** requests, each followed by Node's `TypeError: fetch failed`. Observability spans: 45/45 `outcome=ok`.
3. Minimal reproduction without the app (`new Miniflare` with a 3-line worker, 30 requests each):
   a worker that returns 413 **without reading** a 2 MiB streamed body → `EPIPE` in 23/30 calls; one that reads 1 MiB then returns 413
   (what `hono/body-limit` does) → 0/30 at 2 MiB but **17/30 at 20 MiB**; one that drains the body first → 0/30.
   So undici fails the whole fetch when the upstream answers early and closes while the request body is still uploading.

Consequence: the middleware behaves correctly. On Cloudflare the edge proxy handles early responses (not verifiable
here; nothing was deployed). The probe's chance of passing depends on timing; dev hits the failure less often than preview. Fix it
in the probe, not in the server: retry a 500 up to 3× and/or assert the 413 in the server log (C2-03). Do **not** drain bodies in
the middleware; that would bring back SEC-03.

### A.3 Documentation claims checked against the code

| # | Claim (location) | Result |
|---|---|---|
| 1 | `npm run check` = "lint → typecheck → test" (README npm-scripts and test tables) | **Wrong**: `package.json` runs lint → **lint:unused (knip)** → typecheck → test; `lint:unused` is not listed |
| 2 | Same in CLAUDE.md command table ("lint + typecheck + unit/db") | **Wrong** (same) |
| 3 | Env table: 12 variables and defaults (README) | Correct (matches `env.ts` 1:1, including the fallback rule) |
| 4 | Node 24.22+, `.node-version` (README) | Partly: the file exists but holds `24`; `engines` says `>=24.22` |
| 5 | Seed `admin@example.com` / `dev-admin-password`, `SEED_DEV_DATA=0`, `TMS_HOST_PORT` (README) | Correct (`db/seed/dev.sql:3`, `compose.yaml:14,19`); the seed login returned 200 in Docker |
| 6 | `preview:local` → 127.0.0.1:4173 (README) | Correct (`scripts/preview-local.sh` HOST/PORT defaults) |
| 7 | Chunk ≤ 500 observations, ≤ 10 MiB (README, operations §2.1) | Correct (`src/schemas/sync.ts:8`, `BODY_LIMITS.syncChunk`) |
| 8 | "dev server: port 5173 fixed" (README, CLAUDE gotchas) | Partly: `strictPort` yes, but `VITE_PORT` changes it (`vite.config.ts:12`; development.md documents this correctly) |
| 9 | Middleware order 01–05 and what each does (architecture §5) | Correct (all 6 files read; the `X-CSRF-Token`-ignored, health-sessionless and GET/HEAD-only setup-redirect details match) |
| 10 | Body limits 64 KiB / 10 MiB / 1 MiB / page 1 MiB plain-text 413 (architecture §5, auth-security §本文上限) | Correct (`middleware/03.body-limit.ts:15-19,44-47`) |
| 11 | Cookie `session=…; HttpOnly; Secure; SameSite=Lax; Path=/` (auth-security:49) | Correct (`session-cookie.ts:13,19`) |
| 12 | `last_used_at`: 1/min, no UPDATE inside 60 s in the same isolate (auth-security:95) | Correct (`tokens.ts:15,84`) |
| 13 | Error code table, 13 codes with statuses (api-reference:110-124) | Correct (`src/schemas/errors.ts:24-36`) |
| 14 | Route index: users `reset-password`, tokens `DELETE :id`, `?format=gherkin` (api-reference) | Correct (route files exist; `[id]/index.ts:19`) |
| 15 | 12 named actions and their redirects (screens.md:19-37) | Correct (all 12 action keys present; `setup_complete` 303, login 303 `/projects`) |
| 16 | Maintenance steps 1–6 in order, batch × iterations (operations §4.1) | Correct (`runMaintenance`, `DEFAULT_MAINTENANCE_LIMITS`) |
| 17 | Migration rules, `harsh_falcon` as the allow-destructive example (operations §6.1, CLAUDE) | Correct |
| 18 | Local cron trigger `POST /__void/scheduled` + `x-void-dev-trigger` (CLAUDE, operations) | Correct (void `index.mjs:1121`, `dev-inbox` header constant) |
| 19 | Paths `src/server/auth/bearer.ts`, `serializers.ts`, `tests/db/d1-patterns.test.ts`, `db-utils.ts` `chunk`/`maxRowsPerInsert`, `ui/40-nojs.spec.ts` (CLAUDE) | Correct (all exist, both functions exported) |
| 20 | "Anonymous pages and health do not read the DB" (operations §4.2) | Partly: `/`, `/login`, `/setup` read `organizations` until an org has been seen in this isolate (`05.setup-redirect.ts:13-20`) |
| 21 | `database_id` is a placeholder and also in `void.lock.json` (deployment §1) | Correct (`void.config.ts:28`) |

## Part B — cycle 2 re-evaluation

### B.1 Scores

| # | Dimension | C1 | C2 | Justification |
|---|---|---|---|---|
| 1 | Architecture & Void use | 4 | **4** | One capability table now drives API, page guards and UI (C1-07 fixed). Thin route/action → service layering unchanged; API routes and page actions share the services, validation schemas and serializers. The only duplicated logic is the localized form pre-validation (`src/ui/testcase-form.ts:120`) in front of the same zod schema, and that is by design (field-level Japanese messages, no-JS). Still open: deep relative imports in 45 files (C1-09, deferred); API/page guard signatures differ (C2-10). |
| 2 | Dead code / dup | 4 | **5** | knip 0 and enforced in `npm run check`; dead CSS 0; no TODO/FIXME; 0 `any`/ts-ignore/lint-disable. (jscpd could not be re-run here; the code changes since C1 add no visible clones.) |
| 3 | Code quality | 4 | **4** | Same strong baseline; new code is commented and tested against the real D1. Deductions: `format:check` fails and is not a gate (C2-06); the client/server import boundary is a convention only (C2-04); inconsistent log shape (C2-07). |
| 4 | Performance | 4 | **5** | Client JS −18 kB gz (−16 %) on 13 entries; S-08 list 8 → 6 D1 queries; sync rows read are bounded by origins (EXPLAIN verified); 0 extra writes per bearer request inside the window. Nothing measurable is left at this size. |
| 5 | Security (residual) | 4 | **4** | C1-12 fixed (verified at the worker). Residuals are Low: `/api/v1/health` stays green with a missing or invalid `SESSION_SIGNING_KEYS` (C2-08); `auth_failure` logs the raw email + IP (PII in logs, retention unstated); the probe can flake (C2-03). |
| 6 | UI/UX & a11y | 3 | **4** | axe 0 on 13 pages (per results; contrast re-computed 4.80:1), no overflow, breadcrumbs back, double submit prevented. Still open: the mobile filter panel fills the first screen (C1-15 remainder); a locked form after a network error (C2-11). |
| 7 | DX & docs | 2 | **4** | Docs now match the code (17/21 sampled claims exactly, 2 wrong, 2 imprecise; 0 broken links); `preview:local` works; Docker healthy in 10 s. Deductions: no CI (C2-02), format gate red (C2-06), the compose bind mount overwrites host `.void/` state as root (C2-05). |
| 8 | Ops cost | 4 | **4** | `sync_sessions` bounded; the `last_used_at` write is gone. Still open: observations of abandoned (expired) sync sessions are never purged and keep their sessions alive (C2-01); hourly 11× `COUNT(*)` (C1-14, deferred). |
| 9 | Test quality (new row; was part of #3) | — | **3** | 289 fast unit/DB tests on a real D1 plus strong black-box suites (API 183, UI 50 incl. no-JS/390 px, probe 27). But routes, pages and middleware ordering are verified only by suites outside `npm run check`, and with no CI they run only when someone remembers; 27 `waitForTimeout` remain in UI specs; probe timing flake (C2-03). The coverage itself is good; what is missing is automation. |

### B.2 New findings

| ID | Sev | Finding | Evidence | Recommendation |
|---|---|---|---|---|
| C2-01 | **Medium** | Observations sent to a sync session that never commits (CI cancelled, crash) are never deleted: the observation purge only touches committed sessions, and the new session sweep keeps any session an observation refers to. Every read uses the committed fence, so this data is dead, but it can be up to 500 × 256 KiB per abandoned chunk. | `src/server/maintenance.ts:89-90` (`s.status = 'committed'`), `:152-153` (`NOT EXISTS` observation keeps the session); no other `delete(testCaseObservations)` in `src/` (grep). | Add a batch step: delete observations whose session is `expired` and whose `expires_at` is before the cutoff (index `ix_obs_project_token` exists); then the sweep removes the session. DB test with an abandoned session. |
| C2-02 | Medium | No CI. Lint, knip, typecheck and tests only run when a developer runs them, and the contract suites (the only route/page tests) are never run automatically. | no `.github/`, no other CI config; plan item 14 deferred. | One workflow: `npm ci` → `npm run check` → `npm run format:check` → `npm run build` → `tests/regression/run.sh api` (32 s) → `tests/security/probe.sh`; UI suite with Playwright cache, on main/nightly if it is too slow. |
| C2-03 | Low | The security probe's oversize-body checks flake (proxy EPIPE, A.2): about 20 % per check on dev, 70 % for the 20 MB chunked API case on preview. A red gate that is "known flaky" trains people to ignore it. | `tests/security/probe.sh:128,132`; reproductions in A.2. | In `probe.sh`, retry a 500 up to 3× for the body-size checks only, and comment the cause. Keep the dev server as the target (lower failure rate). |
| C2-04 | Low | The rule "client code must not import zod / `void/db` / `src/server`" is documented (CLAUDE.md) but not enforced. One import puts the 18 kB back (or worse), and no gate notices. | `oxlint.config.ts` has no `no-restricted-imports`; the C1-03 regression check was manual. | Add an oxlint override for `pages/**/*.tsx` and `src/ui/**` (excluding `src/ui/server/**`) that bans `zod`, `void/db`, `void/env`, `**/src/server/**`, `**/schemas/limits`. |
| C2-05 | Low | `docker compose up` bind-mounts the checkout, so the container's `vite dev` rewrites host files with container paths as root: `.void/local-d1.json` (`projectRoot: /app`, `persistRoot: /state`) and `.void/entry.ts` (`/app/node_modules/...`). Afterwards host `npx void db …` targets `/state`; on a Linux host with a non-root user the root-owned files cause EACCES. The image runs as root (`id` → uid 0). | Observed in this review (cleanup needed `npm run build` to regenerate `entry.ts`); `Dockerfile` has no `USER`; `compose.yaml:24`. | Add a named volume over `/app/.void` (like `node_modules`), and run as the `node` user (`USER node`, chown `/state`). README: say the stack also changes host `.void/` if it is not isolated. |
| C2-06 | Low | `npm run format:check` fails: `tests/unit/testcase-rules.test.ts` (single-line `if` bodies, unchanged since e97e6a3) and `void.lock.json` (generated by Void, should not be formatted). It is not in `npm run check`. | `npm run format:check` → "Format issues found in above 2 files". | Add `void.lock.json` to `.oxfmtrc.json` `ignorePatterns`, run `npm run format` once, add `format:check` to `check`. |
| C2-07 | Low | The logs are JSON, but the shapes differ and nothing ties a log line to its request: `level` is present on 3 of 5 events (missing on `maintenance_run` and `auth_failure`); no request id (`cf-ray` is not logged); 500s from **pages** are not logged by app code (`02.api-errors` only covers `/api`). | `src/server/auth/login.ts:38`, `maintenance.ts:231`, `middleware/02.api-errors.ts:57`; grep `cf-ray\|requestId` → 0. | A 10-line `log(level, event, fields)` helper that adds `cf-ray` when present; a catch-all in middleware that logs `page_unhandled_error` and rethrows. No logging framework. |
| C2-08 | Low | A deploy without `SESSION_SIGNING_KEYS` passes every automatic check: `void deploy` does not validate it (documented), and `/api/v1/health` returns 200 by design. Every login would then return 500 until someone notices. | `deployment.md` §3; health route does not touch config. | Add a post-deploy smoke step to deployment.md/CI (`POST /api/v1/auth/login` with a bad password must return 401, not 500). Keep health dependency-free. |
| C2-09 | Info | The UI regression specs still contain 27 `waitForTimeout`. No flake was seen in this run (50/50). | `grep -rn waitForTimeout tests/regression` = 27. | Replace when touching the specs (C1-16 remainder). |
| C2-10 | Info | Guard signatures differ: pages take a capability (`requirePageUser(c, 'testcase.write')`), API routes take `role: CAPABILITY_MIN_ROLE['testcase.write']` (22 call sites). Both read the same table, so there is no correctness risk. | `routes/api/v1/**`, `src/server/auth/guards.ts`. | Optional: let `requireApiActor` accept `capability`; mechanical change. |
| C2-11 | Info | After a submit fails at network level (offline, Stop), the guarded form stays locked until reload. | `submit-guard.ts:34-37` (no reset except bfcache `pageshow`). | Optional: clear the lock after ~15 s or on `visibilitychange`; low value. |

Not a finding: the duplication between API routes and page actions. Both are 10–20-line adapters over the same services
(e.g. `routes/api/v1/projects/[pid]/testcases/index.ts:19-26` vs `pages/projects/[pid]/testcases/new.server.ts:33-45`);
they differ in transport only (JSON + envelope vs form + PRG). Error handling follows the documented three-way model
(`ApiError` / `HTTPException` / `ValidationError`); its one gap is logging (C2-07).

### B.3 Cycle 2 plan

Importance H/M/L; cost S (< 0.5 day), M (0.5–2 days).

| Prio | Item | Findings | Imp. | Measurable effect | Cost | Risk | Decision |
|---|---|---|---|---|---|---|---|
| 1 | Purge observations of expired sessions past the cutoff | C2-01 | M | Seeded abandoned session with N observations: 0 rows left after one cron run (DB test); observation rows bounded by retention | S | Low–Med (cron delete; covered by a DB test, committed fence untouched) | **Do now** |
| 2 | Format gate: ignore `void.lock.json`, reformat, add `format:check` to `check` | C2-06 | M | `npm run format:check` exit 0, and part of `npm run check` | S | Low | **Do now** |
| 3 | Fix the 2 wrong + 2 imprecise doc claims | A.3 #1,2,4,8,20 | M | Re-check of the 21 claims: 21/21 correct | S | Low | **Do now** |
| 4 | Probe: retry body-size checks on 500 (proxy EPIPE) | C2-03 | M | 10 consecutive `probe.sh` runs: 0 FAIL | S | Low | **Do now** |
| 5 | oxlint `no-restricted-imports` for client code | C2-04 | M | Adding `import 'zod'` to a page makes `npm run lint` fail; the manifest stays zod-free | S | Low | **Do now** |
| 6 | CI workflow (check, format, build, API regression, probe; UI suite nightly) | C2-02, C1-16 | H | Every PR runs the gates; regression runtime ~1.5 min | M | Low (needs a CI-host decision) | **Do now** if the host is decided, else first in cycle 3 |
| 7 | Compose: volume over `/app/.void`, non-root `node` user | C2-05 | L | After `docker compose up`, the host `.void/local-d1.json`/`entry.ts` are unchanged; `id` in the container ≠ 0 | S | Low–Med (volume ownership for existing `void-state`) | **Do now** |
| 8 | `log()` helper with `level` + `cf-ray`; log page 500s | C2-07 | L | 100 % of app log lines have `level`/`event`; a thrown loader error yields one `page_unhandled_error` line | S | Low | **Do now** |
| 9 | Post-deploy smoke step (bad login → 401, not 500) | C2-08 | L | Documented in deployment.md (and in CI once a deploy job exists) | S | Low | Defer (with the first real deploy) |
| 10 | Daily table counts in cron | C1-14 | L | Rows read by the cron's count step −96 % | S | Low | Defer → bundle with item 1 if convenient |
| 11 | `src/` path alias codemod | C1-09 | L | Max import depth 7 → 0 | M | Noisy diff | Defer (when no parallel branches) |
| 12 | Replace `waitForTimeout` in UI specs | C2-09 | L | 27 → 0 | M | Low | Defer (as specs are touched) |
| 13 | Unify API guard to take a capability | C2-10 | L | 22 call sites read a capability | S | Low | Defer (optional) |

Rejected as over-engineering:

- **R-08** Draining or buffering oversize bodies in `03.body-limit` so the local proxy stops failing: this would put back the very cost SEC-03 removed, only to fix a dev-only artefact.
- **R-09** A production Docker image or multi-stage slimming of the 1.94 GB dev image: production runs on Workers (ADR-0011), and the image is a dev shell with build tools on purpose.
- **R-10** A logging/observability library or OpenTelemetry SDK: Workers Logs plus JSON lines with `cf-ray` cover the need (item 8).
- **R-11** Moving route/page tests into `npm run check` with an in-process Void server: the black-box suites already exist and take 32 s/41 s, and running them in CI (item 6) closes the gap without a second harness.
- **R-12** A readiness endpoint that checks D1 and signing keys: it would make `health` depend on config and the database, while a smoke step (item 9) covers the deployment risk.
- R-01..R-07 from cycle 1 still apply.
