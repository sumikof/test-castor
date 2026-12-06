# Black-box regression suite

This suite holds the **observable behavior** of the TMS as a contract. It was first written against
the pre-migration implementation (Hono + HTMX on Workers/Node) and run there to freeze its behavior;
the Void build (React pages, server routes on Workers) must pass it. Intentional differences from the
old behavior are listed in `docs/migration/feature-mapping.md` (SC-xx) and the tests assert the new
behavior. The suite talks to the system only over HTTP (API suite) and through a real Chromium
(UI suite). It imports nothing from `src/`.

```
tests/regression/
  package.json / .gitignore        own deps (vitest ~5.1, @playwright/test 1.65.2), own node_modules
  vitest.config.ts                 API suite config (sequential files, see "Why sequential")
  playwright.config.ts             UI suite config (projects: setup -> chromium, workers 1)
  run.sh                           starts `vite dev` on an empty temp D1 + free port, runs the suites, stops it
  api/global-setup.ts              waits for the server, performs POST /api/v1/setup (admin bootstrap)
  api/helpers/{env,http,shape,fixtures}.ts
  api/*.test.ts                    API suite (Vitest, plain fetch)
  ui/helpers/{env,api}.ts
  ui/00-setup.spec.ts              setup + login on a FRESH instance, saves admin storageState
  ui/10-journey.spec.ts            projects, test case create/list/filters/detail/edit/OCC/status/bulk, tokens
  ui/20-sync-drift.spec.ts         sync summary, machine-owned edit warning, drift diff + accept, stale, identities
  ui/30-admin-users-profile.spec.ts admin users create/edit/role/reset, profile password change, logout, roles
  ui/40-nojs.spec.ts               JavaScript DISABLED: login, create project, create test case, status, filters, profile password check
  ui/50-responsive.spec.ts         390x844: no horizontal overflow on every main page (SC-25)
  ui/60-long-text-and-submit.spec.ts long unbroken text wraps; double submit creates one record
```

## Running

From the repo root (each suite gets its own fresh server and an empty local D1):

```sh
tests/regression/run.sh          # api + ui (= npm run test:regression)
tests/regression/run.sh api      # API suite only
tests/regression/run.sh ui       # UI suite only
tests/regression/run.sh ui ui/40-nojs.spec.ts   # extra args go to the runner
```

`run.sh` installs `node_modules` in this directory if missing, starts `vite dev` with an empty
temporary `VOID_PERSIST_TO`, a free port, a test `SESSION_SIGNING_KEYS` and `SETUP_TOKEN`, waits for
`/api/v1/health`, runs the suite and stops the process group (also on Ctrl-C). It restores
`.void/local-d1.json` when it ends. The Playwright runner is always called with `--trace off`;
Chromium must be preinstalled (`playwright install` is never run; `PW_CHROMIUM_PATH` overrides it).

Against an already running server (for example a deployed preview with an empty D1):

```sh
cd tests/regression
TMS_BASE_URL=http://127.0.0.1:8787 TMS_SETUP_TOKEN=... npx vitest run --config vitest.config.ts
# restart with an EMPTY database, then:
TMS_BASE_URL=http://127.0.0.1:8787 TMS_SETUP_TOKEN=... npx playwright test --config playwright.config.ts --trace off
```

Requirements and knobs:

| variable | meaning |
|---|---|
| `TMS_BASE_URL` | required. Base URL of the server under test. |
| fresh instance | **Each suite needs its own never-set-up instance** (empty DB). The UI suite drives `/setup` through the browser. The API global setup tolerates an already-set-up instance (409) only if the admin credentials below can log in. |
| `TMS_ADMIN_EMAIL` / `TMS_ADMIN_PASSWORD` | override the bootstrap admin (default `regression-admin@example.com` / `Regression-Pass-1`). |
| `TMS_SETUP_TOKEN` | the target's `SETUP_TOKEN` (ADR-0012, SC-30). `run.sh` sets it for the server and the suites. Sent as `X-Setup-Token` (API) / typed into `setup-token` (UI). When set, the API global setup first checks that setup without / with a wrong token is 403 and the UI suite that a wrong token creates nothing. If it is unset those checks are skipped. |
| `TMS_EXPECT_COMMIT_WINDOWING=0` | set if the new implementation commits >500 refs in one call (then a 200 instead of the 202 `{status:'in_progress', more:true}` is accepted). Default: windowing is expected (500-row window, as before the migration). |
| `PW_CHROMIUM_PATH` | optional explicit Chromium executable for Playwright. |

The login rate limit (5 failures per email+IP) is only tripped deliberately, with a dedicated
email (`api/login-ratelimit.test.ts`). The sync rate limit (120/min per token) is tripped with a
dedicated token. Every test creates uniquely named data (`uid()`), so tests do not depend on each
other except inside `serial` UI files.

## What is contract (asserted) vs implementation detail (not asserted)

**Contract:**

- URLs of pages (`/setup`, `/login`, `/projects`, `/projects/new`, `/projects/:pid/testcases`,
  `/projects/:pid/testcases/new`, `/projects/:pid/testcases/:id`, `/projects/:pid/tokens`,
  `/admin/users`, `/profile`) and query-string filters (`status`, `category`, `ownership`,
  `drift=true`, `is_stale=true`, `target`, `cursor`).
- `data-testid` attributes (the screen-doc catalog), including dynamic ones (`testcase-row-{id}`,
  `badge-drift-{id}`, `user-role-{id}`, ...). Testids are the only selectors used.
- The REST API under `/api/v1`: status codes, response key sets and types, error envelope
  `{error:{code,message,details?,retryable}}`, error codes, `ETag`/`If-Match` OCC semantics (428/409),
  Origin check for cookie-authenticated writes (ADR-0006, SC-02; `X-CSRF-Token` is ignored), bearer vs
  session route separation (403), cross-project token use (403 CROSS_TENANT), cookie attributes
  (`HttpOnly; Secure; SameSite=Lax; Path=/`), sync protocol (start/chunk/commit/status, windowing,
  410 after commit, 409 duplicate session), drift/stale semantics, history entries, limits.
- User-visible results of page interactions: after an action the page shows the right toast text,
  rows, badges, dialog visibility, URL. Toast/flash and error texts are asserted (Japanese copy)
  only where they carry meaning (success vs conflict vs validation).
- Progressive enhancement: login, create project, create test case, status change and list filters
  work with JavaScript disabled (`40-nojs.spec.ts`), as does the setup form (`00-setup.spec.ts`).
- Mobile: no horizontal overflow at 390x844 on every main page (SC-25).

**Implementation details (deliberately NOT asserted):**

- How the UI is built: markup structure, client-side state, which requests a page makes. (The old
  HTMX fragment routes and `hx-*` attributes were never asserted; the Void build has none.)
- Exact redirect status codes of HTML form posts (303 vs 302), as long as the browser ends up at the
  asserted URL.
- Whether submit buttons are disabled until a form is valid (tests click with `force: true` and then
  assert the visible validation result), exact CSS classes, layout, markup structure.
- Timing (sync session 10 min expiry, session lifetime) and volatile values (ids, timestamps):
  only types/format are checked.
- Copy not listed above (labels, headings, hints).

## Old behaviors the suite first recorded, and what the tests assert now

The first version of the suite asserted the actual pre-migration behavior where it looked wrong
(`[legacy-bug?]`, `[known-gap]`). Each was decided in `docs/migration/feature-mapping.md`:

| behavior | file | decision | asserted now |
|---|---|---|---|
| A keyset cursor leaked rows of another project / bypassed filters (missing parentheses in the cursor predicate) | `api/cursor.test.ts` | FIX (SC-21, security) | cross-project cursor and filtered cursor return 0 rows |
| An unparseable cursor gives the first page | `api/testcases-list.test.ts` | KEEP (SC-24) | 200, first page |
| Malformed JSON body was 500 `INTERNAL` | `api/limits-errors.test.ts` | FIX (SC-08) | 422 `VALIDATION_FAILED` |
| Gherkin continuation lines of a multi-line step were not indented | `api/testcases.test.ts` | FIX (SC-22) | indented under the step |
| accept-fingerprint is recorded in history as `status_changed` | `api/sync-drift.test.ts` | KEEP (SC-23) | `status_changed` with the drift/fingerprint delta |
| Horizontal overflow at 390px on project list, test case list/detail, admin users | `ui/50-responsive.spec.ts` | FIX (SC-25) | no overflow on every main page |
| Profile `password_confirm` checked only in the browser | `ui/40-nojs.spec.ts` | FIX (SC-26) | with JS disabled, a mismatch is rejected by the server |

## Other observations (not asserted, or asserted as-is)

- `POST /api/v1/auth/password-reset-request` is unimplemented: 404 NOT_FOUND (asserted; docs mark it [※未実装]).
- Two observations with the same `external_ref` inside one chunk both report `inserted` (not asserted).
- Testid divergences from the screen docs: the docs say `sync-last-time`, the implementation renders
  `sync-last-time-{origin}` (tests use the `^=` prefix); `filter-search` is documented [※] and not
  implemented (not tested); `btn-apply-filters` (no-JS filter submit) is not in the docs but is
  tested as contract for the no-JS path.
- The UI role select for one's own account is disabled, so the last-admin guard cannot be reached
  from the UI; it is covered by the API suite (`users.test.ts`).

## Not covered

- Cross-organization isolation: setup is one-shot and there is no API to create a second
  organization, so only cross-project isolation is tested.
- Expiry timing (sync session 10 min, session TTL), Idempotency-Key memoization, setup-API field
  validation beyond the UI form, `user-disable-button` (unimplemented; no longer rendered since the 2026-12 redesign).

## Why API test files run sequentially

`vitest.config.ts` sets `fileParallelism: false`. Running sequentially keeps rate-limit buckets and
timing predictable. (It was first needed because of the cursor leak, fixed by SC-21.)
