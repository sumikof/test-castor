# Black-box regression suite (legacy freeze)

This suite freezes the **observable behavior** of the current TMS (Hono + HTMX on Workers/Node) so
that the Void rewrite (Vite, React pages, server routes on Workers) can be verified against it
**unchanged**. It talks to the system only over HTTP (API suite) and through a real Chromium
(UI suite). It imports nothing from `src/`.

```
tests/regression/
  package.json / .gitignore        own deps (vitest ~3.2, @playwright/test 1.63.0), own node_modules
  vitest.config.ts                 API suite config (sequential files, see "Why sequential")
  playwright.config.ts             UI suite config (projects: setup -> chromium, workers 1)
  run-against-legacy.sh            starts legacy on a temp DB + free port, runs the suites, stops it
  api/global-setup.ts              waits for the server, performs POST /api/v1/setup (admin bootstrap)
  api/helpers/{env,http,shape,fixtures}.ts
  api/*.test.ts                    API suite (Vitest, plain fetch)
  ui/helpers/{env,api}.ts
  ui/00-setup.spec.ts              setup + login on a FRESH instance, saves admin storageState
  ui/10-journey.spec.ts            projects, test case create/list/filters/detail/edit/OCC/status/bulk, tokens
  ui/20-sync-drift.spec.ts         sync summary, machine-owned edit warning, drift diff + accept, stale, identities
  ui/30-admin-users-profile.spec.ts admin users create/edit/role/reset, profile password change, logout, roles
  ui/40-nojs.spec.ts               JavaScript DISABLED: login, create project, create test case, status, filters
  ui/50-responsive.spec.ts         390x844 horizontal-overflow check (with [known-gap] tests)
```

## Running

Against legacy (everything, from anywhere):

```sh
tests/regression/run-against-legacy.sh          # api + ui (each suite gets its own fresh server)
tests/regression/run-against-legacy.sh api      # API suite only
tests/regression/run-against-legacy.sh ui       # UI suite only
tests/regression/run-against-legacy.sh ui ui/40-nojs.spec.ts   # extra args go to the runner
```

The script installs `node_modules` in this directory if missing, starts
`npm run start:node` from the repo root with `TMS_DB_PATH=<tmp>`, `PORT=<free port>` and a test
`SESSION_SIGNING_KEYS`, polls until it answers, runs the suite and kills the server (also on Ctrl-C).
The Playwright runner is always called with `--trace off`; Chromium must be preinstalled
(`playwright install` is never run).

Against any other implementation (e.g. the Void rewrite):

```sh
cd tests/regression
TMS_BASE_URL=http://127.0.0.1:8787 npx vitest run --config vitest.config.ts
# restart with an EMPTY database, then:
TMS_BASE_URL=http://127.0.0.1:8787 npx playwright test --config playwright.config.ts --trace off
```

Requirements and knobs:

| variable | meaning |
|---|---|
| `TMS_BASE_URL` | required. Base URL of the server under test. |
| fresh instance | **Each suite needs its own never-set-up instance** (empty DB). The UI suite drives `/setup` through the browser. The API global setup tolerates an already-set-up instance (409) only if the admin credentials below can log in. |
| `TMS_ADMIN_EMAIL` / `TMS_ADMIN_PASSWORD` | override the bootstrap admin (default `regression-admin@example.com` / `Regression-Pass-1`). |
| `TMS_SETUP_TOKEN` | the target's `SETUP_TOKEN` (ADR-0012, SC-30). `run.sh` sets it for the server and the suites. Sent as `X-Setup-Token` (API) / typed into `setup-token` (UI). When set, the API global setup first checks that setup without / with a wrong token is 403 and the UI suite that a wrong token creates nothing. Leave it **unset** for the legacy implementation (those checks are then skipped; the UI `setup-token` field does not exist there). |
| `TMS_EXPECT_COMMIT_WINDOWING=0` | set if the new implementation commits >500 refs in one call (then a 200 instead of the 202 `{status:'in_progress', more:true}` is accepted). Default: windowing is expected (legacy behavior). |
| `PW_CHROMIUM_PATH` | optional explicit Chromium executable for Playwright. |

The login rate limit (5 failures per email+IP) is only tripped deliberately, with a dedicated
email (`api/login-ratelimit.test.ts`). The sync rate limit (120/min per token) is tripped with a
dedicated token. Every test creates uniquely named data (`uid()`), so tests do not depend on each
other except inside `serial` UI files.

## What is contract (asserted) vs legacy implementation detail (not asserted)

**Contract (the rewrite must keep it):**

- URLs of pages (`/setup`, `/login`, `/projects`, `/projects/new`, `/projects/:pid/testcases`,
  `/projects/:pid/testcases/new`, `/projects/:pid/testcases/:id`, `/projects/:pid/tokens`,
  `/admin/users`, `/profile`) and query-string filters (`status`, `category`, `ownership`,
  `drift=true`, `is_stale=true`, `target`, `cursor`).
- `data-testid` attributes (the screen-doc catalog), including dynamic ones (`testcase-row-{id}`,
  `badge-drift-{id}`, `user-role-{id}`, ...). Testids are the only selectors used.
- The REST API under `/api/v1`: status codes, response key sets and types, error envelope
  `{error:{code,message,details?,retryable}}`, error codes, `ETag`/`If-Match` OCC semantics (428/409),
  CSRF double-submit (`csrf` cookie == `X-CSRF-Token`) for cookie-authenticated writes, bearer vs
  session route separation (403), cross-project token use (403 CROSS_TENANT), cookie attributes
  (`HttpOnly; Secure; SameSite=Lax; Path=/`), sync protocol (start/chunk/commit/status, windowing,
  410 after commit, 409 duplicate session), drift/stale semantics, history entries, limits.
- User-visible results of HTMX interactions: after an action the page shows the right toast text,
  rows, badges, dialog visibility, URL. Toast/flash and error texts are asserted (Japanese copy)
  only where they carry meaning (success vs conflict vs validation).
- Progressive enhancement: login, create project, create test case, status change and list filters
  work with JavaScript disabled (`40-nojs.spec.ts`), as does the setup form (`00-setup.spec.ts`).
- Mobile: no horizontal overflow at 390x844 on login, test case create, tokens, profile.

**Legacy implementation details (deliberately NOT asserted):**

- HTMX itself: `hx-*` attributes, `HX-Request` handling, fragment-only responses, `#dialog-root`,
  internal fragment routes (`/tabs/:name`, `bulk-confirm`, `bulk-ui`, `status-confirm`,
  `/admin/users/:id/edit` as a fragment). The rewrite may use React state instead.
- Exact redirect status codes of HTML form posts (303 vs 302), as long as the browser ends up at the
  asserted URL.
- Whether submit buttons are disabled until a form is valid (tests click with `force: true` and then
  assert the visible validation result), exact CSS classes, layout, markup structure.
- Timing (sync session 10 min expiry, session lifetime) and volatile values (ids, timestamps):
  only types/format are checked.
- Copy not listed above (labels, headings, hints).

## `[legacy-bug?]` tests (assert the ACTUAL legacy behavior)

These document behavior that looks wrong. They pass on legacy. If the rewrite fixes the behavior they
fail; decide then whether to update the test (and remove the tag) or keep the legacy behavior.

| test | file | observed legacy behavior |
|---|---|---|
| `[legacy-bug?] a cursor applied to ANOTHER project returns rows of the first project (total 0 but items > 0)` | `api/cursor.test.ts` | **Serious: data leak.** The keyset cursor predicate `(created_at < X) OR (created_at = X AND id < Y)` is AND-ed to the scope/filter WHERE without parentheses, so every row of any project/org sharing the cursor's `created_at` millisecond leaks into the page. |
| `[legacy-bug?] a cursor makes rows that do not match the filter appear (status=approved returns drafts)` | `api/cursor.test.ts` | Same root cause: filters are bypassed for rows tied on `created_at`. |
| `[legacy-bug?] an unparseable cursor is silently ignored (200, first page) instead of 422` | `api/testcases-list.test.ts` | Garbage cursor gives the first page. |
| `[legacy-bug?] malformed JSON body → 500 INTERNAL (expected 400/422), still a safe envelope without internals` | `api/limits-errors.test.ts` | Invalid JSON is a 500 `INTERNAL` (`retryable: true`), not a client error. |
| `[legacy-bug?] gherkin: continuation lines of a multi-line step are not indented` | `api/testcases.test.ts` | `GET .../gherkin` emits continuation lines at column 0. |
| `[legacy-bug?] accept-fingerprint is recorded in history as action "status_changed" (delta drift/fingerprint)` | `api/sync-drift.test.ts` | Status does not change, yet the history action is `status_changed`. |

## Known gaps (`[known-gap]`, assert the actual, failing-contract state)

At 390x844, legacy overflows horizontally (measured `document.documentElement.scrollWidth`):
project list (~450px), test case list (~1076px), test case detail (~702px), admin users (~540px).
These are `[known-gap] <page> overflows horizontally at 390px` tests in `ui/50-responsive.spec.ts`
that assert overflow exists. Once the rewrite fixes a page, remove it from `KNOWN_GAPS` so the
normal "no horizontal overflow" assertion applies. They are not counted as passes of the contract.

## Other observations (not asserted, or asserted as-is)

- `POST /api/v1/auth/password-reset-request` is unimplemented: 404 NOT_FOUND (asserted; docs mark it [※未実装]).
- The profile form's `password_confirm` is validated client-side only; with JS disabled a mismatch is
  not caught by the server (not asserted).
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
  validation beyond the UI form, `user-disable-button` (rendered disabled, unimplemented).

## Why API test files run sequentially

`vitest.config.ts` sets `fileParallelism: false`. Because of the cursor bug above, rows created in
the same millisecond by a parallel file can leak into another file's cursor page and make paging
assertions flaky. The deterministic `[legacy-bug?]` tests in `cursor.test.ts` cover the bug itself.
Running sequentially also keeps rate-limit buckets and timing predictable. A fixed rewrite can run
files in parallel, but it does not need to.
