# Improvement cycle 2: measured results ("do now" items 1–8)

Scope: plan items 1–8 of `docs/quality/cycle-2-evaluation.md` §B.3 (findings C2-01..C2-07, Part A doc fixes),
plus the small C2-11 leftover. Baseline: `69197b4` (evaluation commit). Measured on 2026-12-05 with Node 24.22.3,
Void 1.13.1, local workerd + local D1, Docker 29.9 with the sandbox override file of docs/development.md §5.2.

| # | Item | Commit |
|---|---|---|
| 1 | C2-01 purge observations of abandoned sync sessions | `6fe56c8` |
| 2 | C2-06 format gate | `58a9df2` |
| 3 | Part A doc fixes (A.3 #1, #2, #4, #8, #20) | `0acbd2b` |
| 4 | C2-03 probe retries on dev-proxy 500 | `bd71257` |
| 5 | C2-04 client import boundary in oxlint | `408365c` |
| 6 | C2-02 CI workflow | `e41f0be` |
| 7 | C2-05 Docker: non-root, `.void` volume | `2ab7cab` |
| 8 | C2-07 structured log helper, page 500 logging | `e257609` |
| — | C2-11 unlock a stopped submission | `bc72e4b` |

## Before / after

| Measure | Before (`69197b4`) | After |
|---|---|---|
| Observations of a session that expired before `now − retention` after one cron run | all kept, session kept forever | **0 left**, session deleted in the same run (DB test) |
| `npm run format:check` | exit 1 (2 files) | **exit 0**; part of `npm run check` |
| `npm run check` contents | lint → knip → typecheck → test | lint → knip → **format:check** → typecheck → test (exit 0, 298/298 tests, ~15 s) |
| Unit + DB tests | 289 | **298** (+1 C2-01, +5 log helper, +3 request-context middleware) |
| Doc claims of A.3 that were wrong/partial | 2 wrong, 3 partial | **0** (README/CLAUDE.md/operations.md rewritten lines) |
| Security probe, 5 consecutive runs (dev target) | 3/3 in the review, ~20 % flake per body check measured in A.2 | **5/5 runs, 27/27 PASS each, 0 retries needed**; 6th run in the CI sequence 27/27 |
| Client import of zod / `void/db` / `void/env` / server / non-constant schemas | not detected | **`npm run lint` fails** (8 errors on the temporary violation, below) |
| Client chunks containing `ZodError` (build) | 0 | 0 |
| CI | none | `.github/workflows/ci.yml` (not yet executed on GitHub) |
| Container user (`docker compose exec app id`) | uid 0 | **uid=1000(node)** |
| Host `.void/` after `docker compose up` | `local-d1.json`/`entry.ts` rewritten with `/app`, `/state` paths | **unchanged** (42 files, identical sha256 before/after) |
| App log lines with `level` / request id | 3 of 5 events / 0 | **6 of 6 events** have `level`, `msg`, `request_id` |
| Page 500 logged by app code | no | one `page_unhandled_error` line per 500 |
| Guarded form after a cancelled submission | locked until reload | unlocked after 15 s (UI test) |

## Evidence per item

### 1. C2-01 abandoned sync sessions
- New step 3 in `runMaintenance` (`purgeAbandonedObservationBatch`): deletes observations whose session is `expired` and
  whose `expires_at < now − OBSERVATION_RETENTION_MS`, 500 rows × 100 per run, joined on `ix_obs_project_token`.
  The committed purge, the committed fence of every read and `/sync/status` are untouched. `maintenance_run` gained
  `abandoned_observations_purged` / `abandoned_observations_iterations`. operations.md §4.1 lists 7 steps.
- `tests/db/maintenance.test.ts` "purges observations of sync sessions that never committed…": 3 observations of an old
  expired session + 2 of an old lapsed *active* session (expired by the sweep in the same run) are purged in 3 batches
  of 2; a recently expired and an open session keep theirs; the two old sessions are then deleted by the sweep.
  On the old code (`git stash` of `maintenance.ts`) the test fails (`abandoned_observations_purged` missing, rows kept);
  with the change, 4/4 pass.

### 2. C2-06 format gate
`.oxfmtrc.json` ignores `void.lock.json`; `tests/unit/testcase-rules.test.ts` formatted; `npm run format:check` →
"All matched files use the correct format" (192 files), exit 0.

### 3. Part A doc fixes
README npm-scripts and test tables + CLAUDE.md command table describe `check` as oxlint → knip → oxfmt --check → tsc →
tests and list `lint:unused`; README states `engines >=24.22` vs `.node-version` = `24`; README/CLAUDE.md: port 5173 is
the default with `strictPort`, `VITE_PORT` changes it; operations.md §3: `/`, `/login`, `/setup` GETs read one
`organizations` row until the isolate has seen an organization.

### 4. C2-03 probe
`tests/security/probe.sh` `body_code()`: the three body-size checks retry a 500 up to 3 times (comment cites the
Miniflare/undici EPIPE artefact of evaluation A.2), any other status fails at once, and a 413 is still required.
Retries are printed as `note:` lines on stderr. 5 runs: `exit 0, 27 PASS, 0 FAIL, 0 retries` each (10–11 s per run).
The retry did not trigger in these runs, so its benefit is not shown by this sample; it only removes the known flake mode.

### 5. C2-04 import boundary
`oxlint.config.ts` override for `pages/**/*.tsx`, `src/ui/**` (excluding `src/ui/server/**`) and `src/domain/**`
(imported by client code): `no-restricted-imports` bans `zod`, `zod/*`, `void/db`, `void/env`, `**/server`,
`**/server/**` and `**/schemas/*` except `schemas/limit-values` and `schemas/enums` (both zod-free constants, used by
existing client code); `import type` stays allowed (erased at build). Deviation from the brief: `enums` is allowed in
addition to `limit-values`, otherwise current client code would fail. Temporary violation (not committed) in
`pages/setup.tsx`, `src/ui/format.ts`, `src/domain/rbac.ts`: 8 errors (zod ×2, void/db, void/env, schemas/limits,
schemas/sync, src/server/config, ./server/page), the `import type` from `src/server/testcases` was not flagged;
`oxlint .` exit 1. After restoring the files, exit 0.

### 6. C2-02 CI
`.github/workflows/ci.yml`: one job, ubuntu-latest, `actions/setup-node` Node 24 with npm cache over both lockfiles,
then `npm ci` → `npm run check` → `npm run build` → `npm ci --prefix tests/regression` → `run.sh api` →
`npx playwright install --with-deps chromium` (CI only) → `run.sh ui --reporter=list,html` → `probe.sh`; on failure the
Playwright report and test-results are uploaded. YAML parsed with PyYAML (11 steps). **The workflow has not executed on
GitHub.** Local run of the same sequence with `CI=true`, skipping only the browser install (this sandbox has Chromium):

| Step | Exit | Time | Result |
|---|---|---|---|
| `npm ci` | 0 | 7 s | |
| `npm run check` | 0 | 15 s | 24 files, 298/298 tests, knip 0, format ok |
| `npm run build` | 0 | 1 s | |
| `npm ci --prefix tests/regression` | 0 | 1 s | |
| `tests/regression/run.sh api` | 0 | 36 s | 15 files, 183/183 |
| `tests/regression/run.sh ui --reporter=list,html` | 0 | 47 s | 51/51 (html report written) |
| `bash tests/security/probe.sh` | 0 | 11 s | 27/27 |

### 7. C2-05 Docker
`Dockerfile`: creates `/app/node_modules`, `/app/.void`, `/state` owned by `node`, `USER node`, `npm ci` as node (CA secret
mounted with `uid=1000`), `COPY --chown`. `compose.yaml`: named volume `void-generated:/app/.void`. Verification from clean
(`down -v`, then `up --build -d`, 44 s build+start with cached base image):
- healthy 2 s after `up` returned; `curl /api/v1/health` → `{"status":"ok"} 200`; seed login `admin@example.com` → 200.
- `docker compose exec app id` → `uid=1000(node) gid=1000(node)`; `/app/.void`, `/app/.void/local-d1.json`,
  `/app/node_modules`, `/state` owned `node:node`; the container's `local-d1.json` has `projectRoot: /app`, `persistRoot: /state`.
- persistence: created project `persist-check-c2` (201) → `docker compose restart app` → healthy, login 200, project listed.
- hot reload: edited the `<h1>` in `pages/login.tsx` on the host → served within 1 s; reverted → gone within 1 s.
- `docker compose run --rm -T app npm test` → 24 files, 298/298, exit 0.
- `docker compose exec app npx void db execute "SELECT count(*) …"` works against the container's D1.
- host `.void/`: sha256 of all 42 files identical before and after; `local-d1.json` absent before and after; 0 files
  owned by uid 1000 appeared in the checkout. Containers and volumes removed afterwards (`down -v`).
- Migration note (docs): volumes created by the old root image must be recreated once (`docker compose down -v`).

### 8. C2-07 structured logs
`src/server/log.ts`: `log(level, msg, fields)` → `{"level","msg","request_id",…fields}` (fixed keys cannot be overridden),
`requestIdOf` (`cf-ray`, else `crypto.randomUUID()`), `withRequestId` (AsyncLocalStorage; the worker already has
`nodejs_als`), `errorFields`. `middleware/00.request-context.ts` sets the id and logs each non-API 500 once as
`page_unhandled_error` (method, path without query, status; `error` name/message/stack only when the error reaches the
middleware chain). All 5 previous events plus the new one use the helper; the cron run gets a random id. The event key
moved from `event` to `msg` (docs updated). Real dev server check with a temporary throwing loader (reverted):
`{"level":"error","msg":"page_unhandled_error","request_id":"8f00aa11bb22cc33-NRT","method":"GET","path":"/","status":500}`
— one line, no query string or cookie. Finding while testing: Void renders a GET loader error inside the page handler
(its error boundary) and logs the raw error itself, so `c.error` is not set and the line carries no `error` field;
unit tests cover both the boundary case and the thrown case. `auth_failure` still logs email and IP (unchanged, residual of B.1 #5).

### C2-11
`submit-guard.ts` clears the form's pending state 15 s after a submission that has not replaced the page. UI test
`60-long-text-and-submit.spec.ts` aborts the POST (`net::ERR_ABORTED`), advances Playwright's clock: locked at 14 s,
unlocked at 15 s. It fails on the old guard and passes with the change.

## Gates on the final code

`npm run check` exit 0 (298/298, knip 0); `npm run build` exit 0; `tests/regression/run.sh api` 183/183;
`tests/regression/run.sh ui` 51/51; `bash tests/security/probe.sh` 27/27 (5 + 1 runs).
