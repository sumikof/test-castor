# Security assessment — Void backend (TMS)

- Date: 2026-12-05 · Scope: the Void 1.13.1 implementation (`routes/api/v1/**`, `middleware/**`, `src/server/**`,
  `src/domain/**`, `src/schemas/**`, `durable-objects/**`, `crons/**`, `db/**`, plus the page actions under
  `pages/*.server.ts` as they existed at test time; the page layer was still being written).
- Method: code review plus live attacks against a local `vite dev` (own port, temporary `VOID_PERSIST_TO`) and a
  production build (`npm run build && vite preview`). Cross-organization tests used a second organization
  (org B, admin, project, API token) inserted directly into the local D1 file, because `POST /api/v1/setup` only
  creates one organization.
- Repeatable probes: `tests/security/probe.sh` starts its own fresh dev server and prints PASS/FAIL per check
  (exit code = number of FAILs). On the assessed commit it gave 4 FAILs: SEC-01, SEC-02, SEC-03 and SEC-06. After the
  remediation (§6) every probe passes.

## 1. Summary

| Severity | Count | IDs |
|---|---|---|
| Critical | 0 | — |
| High | 0 | — |
| Medium | 3 | SEC-01, SEC-02, SEC-03 |
| Low | 5 | SEC-04, SEC-05, SEC-06, SEC-07, SEC-08 |
| Info | 6 | SEC-09 … SEC-14 |

Overall: authorization is solid. Every route's guard and role match the capability table, every query is scoped
to the organization or project, and no IDOR or cross-tenant access was found in 30+ attempts. Session and
password handling are sound. The three Medium findings are in the controls *around* authentication: a CSRF
exemption that a header-parsing mismatch can trigger, a race that lets parallel requests get past the login
rate limit, and no request-body size limit.

Severity uses a CVSS-like rating (attack vector, complexity, privileges, impact) and is given per finding.

---

## 2. Findings

### SEC-01 (Medium): CSRF origin check skipped when `Authorization` is `Bearer<TAB>…`, and the request then authenticates with the session cookie

- **Where**: `middleware/03.api-origin.ts:5` (`/^bearer\s+\S/i`) vs `src/server/auth/guards.ts:65`
  (`/^Bearer (.+)$/i`, one literal space only). `middleware/04.session.ts:30` uses `bearerTokenOf()` from
  guards.ts.
- **What**: middleware 03 treats any `Bearer` + whitespace as a token request and skips the Origin /
  Sec-Fetch-Site check. guards.ts and middleware 04 only see a bearer token when the separator is exactly one
  space. With `Authorization: Bearer\tjunk`, middleware 03 skips the CSRF check, middleware 04 finds "no bearer"
  and authenticates the **session cookie**, and the route runs as the cookie's user. ADR-0006 assumes the
  exemption only covers requests that carry no cookies. Here it does not hold.
- **Reproduction** (dev server; any valid admin cookie in `a.jar`):
  ```sh
  curl -b a.jar -XPOST http://127.0.0.1:5791/api/v1/projects -H 'content-type: application/json' \
       -H 'Origin: https://evil.example' -H $'Authorization: Bearer\tbogus' -d '{"name":"csrf"}'
  # → 201 Created (project created as the cookie user). Same with a single space instead of the tab → 401 invalid token,
  #   and without Authorization → 403 cross-origin request rejected.
  ```
  `tests/security/probe.sh` → `FAIL SEC-01`.
- **Rating**: AV:N / AC:H / PR:N / UI:R / C:L / I:H. Browsers cannot exploit this today. `Authorization` is not
  a CORS-safelisted header, so a cross-site `fetch` triggers a preflight, and the app answers `OPTIONS` with 404
  and sends no `Access-Control-Allow-*` headers (checked). It becomes exploitable as soon as CORS is enabled for
  any origin (for example for a browser-based satellite), or through any client that sends a cookie together
  with attacker-chosen headers. It breaks the main CSRF control, the fix is a one-line change, and so it is rated
  Medium.
- **Fix**: use one parser. In middleware 03, exempt only when `bearerTokenOf(c) !== undefined` (the same function
  middleware 04 and the guards use). Also consider making `requireApiActor` reject a request that has an
  `Authorization` header it cannot parse (`401 invalid token`) rather than falling back to the cookie. Add the
  tab case to the unit tests of middleware 03.

### SEC-02 (Medium): login and current-password rate limits can be exceeded with parallel requests (check-then-act race)

- **Where**: `src/server/auth/login.ts:28-36` (`checkLoginAttempt` → PBKDF2 → `recordLoginFailure`) and
  `:71-80` (`checkPasswordAttempt` / `recordPasswordFailure`). `durable-objects/rate-limiter.ts` is atomic per
  call, but check and hit are two separate calls with a ~100 ms PBKDF2 derivation between them.
- **What**: N requests sent at once all pass `check` before any `hit` is recorded, so every password in the burst
  gets evaluated.
- **Reproduction**:
  ```sh
  for i in $(seq 1 40); do curl -s -o /dev/null -w '%{http_code}\n' -XPOST $B/api/v1/auth/login \
    -H 'content-type: application/json' -H 'cf-connecting-ip: 5.5.5.5' \
    -d "{\"email\":\"admin@a.test\",\"password\":\"guess$i\"}" & done | sort | uniq -c
  # → 38 × 401, 2 × 429   (limit is 5 per 15 min). probe.sh: "20 of 20 passwords evaluated".
  ```
  The same race applies to `PATCH /api/v1/auth/password` and the profile page (someone holding a stolen session
  can burst guesses at the current password).
- **Rating**: AV:N / AC:L / PR:N / C:H if a weak password is guessed. Each burst still pays the PBKDF2 cost on
  the server, and Workers limits concurrency per client somewhat, but the "5 per window" guarantee in
  ADR-0008 does not hold.
- **Fix**: reserve before verifying. Call `hit` (consume) before the PBKDF2 check and, after a successful login,
  refund the slot with a `release`/`reset` RPC (or reset the key on success). Another option is a single DO RPC
  `acquire()` that counts in-flight attempts. Keep "only failures count" by decrementing on success.

### SEC-03 (Medium): no request-body size limit. Unauthenticated endpoints read and JSON-parse arbitrarily large bodies

- **Where**: `src/server/validation.ts:43` (`await c.req.text()` then `JSON.parse`), used by every JSON route,
  including unauthenticated `POST /api/v1/auth/login` and `POST /api/v1/setup`. Page actions use
  `c.req.parseBody()` (`src/ui/server/page.ts`) with no limit either. There is no `bodyLimit` middleware.
- **Reproduction**:
  ```sh
  node -e "process.stdout.write(JSON.stringify({email:'a@b.c',password:'x',pad:'y'.repeat(60_000_000)}))" > big.json
  curl -XPOST $B/api/v1/auth/login -H 'content-type: application/json' --data-binary @big.json
  # → 422 after reading + parsing 60 MB (0.28 s locally). probe.sh: 20 MB body → 401, expected 413.
  ```
  Authenticated variants: a sync chunk may legally be 500 × 256 KB = 128 MB by schema
  (`src/schemas/sync.ts`); bulk `ids` have no per-item length (see SEC-05).
- **Rating**: AV:N / AC:L / PR:N / A:L. A Worker isolate has 128 MB of memory. A 60 MB body held as a UTF-16
  string plus the parsed copy goes past that, so the isolate is reset and every concurrent request on it fails.
  Cloudflare caps request bodies at 100 MB (Free/Pro), which still leaves room for this.
- **Fix**: add Hono `bodyLimit` (or check `Content-Length` and stream-count bytes) in an early `/api` middleware:
  for example 64 KB for auth/setup/users/projects/tokens, about 1 MB for test-case writes, and a sync-chunk limit
  that matches a realistic `max_chunk_size × observedBytes` (and lower `MAX_CHUNK_SIZE` or `observedBytes` so
  the product fits in memory). Answer `413` with an envelope (add a `PAYLOAD_TOO_LARGE` code). Apply the same
  limit to page actions.

### SEC-04 (Low): login limit is only per (email, IP), with no per-account limit

- **Where**: `src/server/rate-limit.ts:55` (`login:${email}:${ip}`), ADR-0008 (kept from the legacy design).
- **What**: an attacker who rotates source addresses (an IPv6 /64 gives 2^64 of them, or a botnet) gets 5 guesses
  per 15 minutes *per address* against one account, so there is no account-level ceiling.
  `X-Forwarded-For` is ignored and only `cf-connecting-ip` is used. That header is set by Cloudflare and cannot be
  forged in production. Checked: `X-Forwarded-For` rotation stays in one bucket, and email case variants do not
  help because lookup is exact-case (`VIEWER@a.test` → 401).
- **Rating**: AV:N / AC:H / PR:N / C:H for weak passwords. PBKDF2-600k makes each guess cost about 100 ms of
  server CPU.
- **Fix**: add a second, looser per-email counter (for example 50 failures per hour → 429 for that email from all
  IPs, or a progressive delay), and normalise IPv6 to a /64 in `clientIp`. Note in the spec that this deliberately
  goes beyond the legacy behaviour.

### SEC-05 (Low): some inputs have no length or size bound

| Input | Where | Observed |
|---|---|---|
| `current_password` (API) | `src/schemas/accounts.ts:15`: `z.string().min(1)`, no `.max(128)` | 20 MB value accepted and hashed (0.37 s), counted as a failure |
| Login page `email` / `password` | `pages/login.server.ts:35-36`: passed to `login()` unvalidated | password longer than 128 accepted (API enforces 128) |
| `source_ref` on test-case create | `src/schemas/entities.ts:16`: `z.record(z.json())` with no byte cap | 5 MB `source_ref` stored (201). On real D1 (2 MB value limit) this becomes 500 INTERNAL |
| bulk `ids[]` items | `src/schemas/testcases.ts:47`: `z.string().min(1)` with no max | 100 × 1 MB ids accepted and **echoed back** in `errors[]` (≈100 MB response, 2.3 s) |

- **Rating**: PR:L (editor or any user) / A:L; amplification only.
- **Fix**: `current_password: z.string().min(1).max(LIMITS.passwordMax)`. Run the page login through `loginInput`
  (or apply the same max). Add `.refine(jsonByteMax(LIMITS.metadataBytes or similar))` to `sourceRefSchema`.
  Use `ids: z.array(z.string().min(1).max(64))` (ids are UUIDs).

### SEC-06 (Low): no `Strict-Transport-Security`

- **Where**: `void.config.ts:6` (`routing.headers`) and `middleware/01.security.ts`. Neither sets HSTS. Probe
  `SEC-06` fails on the API and pages.
- **Rating**: AV:A / AC:H. A first visit over plain http can be downgraded or stripped. The session cookie is
  `Secure`, which limits the damage.
- **Fix**: add `Strict-Transport-Security: max-age=31536000; includeSubDomains` in middleware 01 outside DEV, or
  enable HSTS on the Cloudflare zone and record that in `docs/deployment.md`.

### SEC-07 (Low): no minimum strength for session signing secrets

- **Where**: `src/server/config.ts:79`, which only rejects an empty string. A secret like `"a"` is accepted.
- **Fix**: require at least 32 bytes (or 43 base64url characters) per secret and throw `ConfigError` otherwise, so
  a weak key fails closed like a missing one. Document how to generate one
  (`openssl rand -base64 32`).

### SEC-08 (Low): `README.md` still describes the legacy insecure fallback key and legacy paths

- **Where**: `README.md:57, 89, 99` say that an unset `SESSION_SIGNING_KEYS` starts with a development fallback
  key `{"dev":"dev-insecure-key"}`, and refer to `wrangler secret put`, `src/http/config.ts` and
  `docs/auth-security.md`. The code is fail-closed (verified, §3.1), so the README is wrong and could lead
  operators to skip setting the secret, or to believe a fallback exists.
- **Fix**: update the README to match `docs/development.md` and `docs/deployment.md` (`void secret put`,
  fail-closed).

### SEC-09 (Info): the session-signature encoding accepts more than one form

`fromBase64Url` (`src/server/auth/encoding.ts`) uses forgiving `atob`, so `<sig>=` (with padding) verifies the
same as `<sig>` (seen: 200). Attackers still cannot forge a signature, because the HMAC bytes must match. Strict
decoding (reject `=` and non-canonical trailing bits) would make the format canonical.

### SEC-10 (Info): setup can be claimed by whoever reaches it first

`POST /api/v1/setup` and `/setup` are unauthenticated until the first organization exists (legacy behaviour,
§3.11). A freshly deployed, publicly reachable instance can be taken over by anyone who calls setup first. Run
setup before routing traffic (deployment checklist), or protect it with a one-time setup secret.

**Remediated (2026-12-05, improvement cycle 3, C3-01 / ADR-0012 / SC-30):** while no organization exists, setup requires
the Worker secret `SETUP_TOKEN` (`X-Setup-Token` header on the API, `setup_token` form field on `/setup`), compared
in constant time after SHA-256. Missing, wrong or unconfigured (unset / shorter than 32 bytes) → 403 `FORBIDDEN`
(page: field error, 200), no development fallback. Guarded by `tests/db/setup-token.test.ts`, `tests/unit/config.test.ts`,
`tests/regression/api/setup.test.ts`, `tests/regression/ui/00-setup.spec.ts` and three `SEC-10` lines in `tests/security/probe.sh`.

### SEC-11 (Info): sync token is part of the URL path

`/sync/:token/chunk|commit` puts `syn_…` into access logs and traces. Exposure is limited because chunk and commit
also need the project's API token, and the sync session is scoped to that project (verified: org B's token with
org A's sync token → 410 not found).

### SEC-12 (Info): session cookie has no `__Host-` prefix

The cookie is `session=…; Path=/; HttpOnly; Secure; SameSite=Lax` (legacy-compatible). `__Host-session` would stop
a sibling subdomain from overwriting or fixing the cookie. This is a breaking change for existing sessions, so do
it at a later rotation.

### SEC-13 (Info): Gherkin export keeps raw newlines from fields

`?format=gherkin` returns `text/plain; charset=utf-8` with `nosniff`, so it is not an XSS vector (verified with
`<svg onload>` payloads). A step such as `"g\nFeature: injected"` does inject Gherkin structure into the export,
which only matters if the output is fed to a Gherkin parser. Indenting continuation lines would prevent that if
needed.

### SEC-14 (Info/Low): `npm audit` reports 11 advisories, all in tooling that ships inside `void` and none in the deployed Worker

| | `npm audit --omit=dev` | `npm audit` |
|---|---|---|
| total | 11 (7 high, 4 moderate, 0 critical) | 11 (7 high, 4 moderate, 0 critical) |

There are only two root advisories. The rest are packages flagged because they depend on them:

- **ws 8.21.0**, GHSA-37g9-w4hg-h9qr (high, memory DoS through automatic pong replies). Path: `void` →
  `@cloudflare/vite-plugin` / `miniflare` / `cf` → `ws`. Used by the local dev and preview servers.
- **esbuild 0.18.20** (nested under `@esbuild-kit/core-utils`), GHSA-67mh-4wv8-2f99 (moderate, any website can
  read dev-server responses). Path: `void` → `drizzle-kit` → `@esbuild-kit/esm-loader`. Used by `void db`
  tooling. The main esbuild is 0.28.2 and is not affected.

They also show up under `--omit=dev` only because `void` and `@void/react` are runtime `dependencies`. Neither
package is in the Worker bundle (`.cloudflare/output/.../bundle` grep: no `ws` and no esbuild code). The dev server
binds to 127.0.0.1, and compose publishes it on loopback only. `npm audit fix --force` would *downgrade*
void/miniflare, so do not run it. Track upstream void releases instead.

---

## 3. Verified OK (with evidence)

### 3.1 Authentication

| Check | Evidence |
|---|---|
| Cookie format and verification | `session=<kid>.<sid>.<HMAC-SHA256>` (`session-cookie.ts`). Flipped signature, unknown kid, `__proto__` / `constructor` kid, 4 parts, empty signature, non-base64 signature, 3 KB cookie, and a valid signature for a non-existent row all return **401** (probe and manual). |
| Timing-safe compare | `constantTimeEqual` XOR-accumulate (`encoding.ts`), used for the HMAC and the PBKDF2 output. Only the (non-secret) length check returns early. |
| Prototype pollution | Key ids are looked up in a `Map` (`config.ts`, `session-cookie.ts`). `__proto__` kid returns 401. JSON body `{"__proto__":{"role":"admin"}}` on login has no effect. `metadata: {"__proto__":…}` is dropped. |
| Key rotation | Any configured key verifies and `SESSION_ACTIVE_KEY_ID` signs. Numeric ids are rejected, and more than one key without an active id throws (`parseSigningKeys`). |
| Fail-closed | `vite preview` without `SESSION_SIGNING_KEYS`: a request carrying a cookie gets `500 {"error":{"code":"INTERNAL",…}}` (log: `ConfigError: SESSION_SIGNING_KEYS is not set`), login gets 500 with no cookie issued, `/api/v1/health` gets 200 and anonymous `/login` gets 200 (SC-09). There is no fallback key in code (grep). |
| Cookie attributes | `Set-Cookie: session=…; Path=/; HttpOnly; Secure; SameSite=Lax`, no Max-Age (browser-session cookie). Logout sends `session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`. |
| Fixed TTL | `expires_at = created_at + SESSION_TTL_MS` (7 d), never extended (`sessions.ts`). Expired rows are deleted on access and by the hourly cron. |
| New session id per login | `createSession` uses 32 random bytes on every login (session fixation defence). |
| Logout invalidation | After `POST /api/v1/auth/logout`, and after the `/logout` page action, the old cookie value gets **401** (row deleted server-side). |
| Password change | Session 1 changes the password: session 1 stays at 200, session 2 gets **401**. |
| Role change / admin reset | Demoting the editor ends all of their sessions (401). Admin reset ends all sessions of the target (401). Demoting the last admin gives 422 "cannot demote the last admin" (the guard runs inside the statement). |
| PBKDF2 | PBKDF2-HMAC-SHA256, 600 000 iterations (env, fallback to default if invalid), 16 B random salt, 32 B output, PHC `$pbkdf2-sha256$i=…$salt$hash`. Rehash only upwards. |
| PHC parsing | Wrong prefix, wrong part count, non-integer, unsafe or ≤0 iterations, or bad base64 all give `null`, followed by a dummy derivation, `ok:false`. Never throws. |
| Unknown-email timing | 3 runs each: existing email 0.096–0.107 s, unknown email 0.093–0.098 s, other org 0.093–0.096 s. Indistinguishable (dummy derivation with the configured iterations). Same 401 message. |
| Password max 128 | API create, reset, setup and login: 129 characters gives 422 (probe). Exceptions are listed in SEC-05. |
| API tokens | `tms_` + base64url(32 B CSPRNG) = 256 bits. Stored as SHA-256 hex only; the plaintext appears only in the 201 response (`Cache-Control: private, no-store`). Lists never include plaintext or hash. Lookup is an indexed equality on the hash of the presented value: no timing oracle on the secret, and a salt is not needed at 256-bit entropy. A revoked token gets 401 `invalid token`. |
| Sync tokens | `syn_` + 32 B CSPRNG. Every load is scoped to `(token, project_id)`. Another project's token gets 410. |

### 3.2 Authorization: route matrix (all 30 handlers in `routes/api/v1`)

Every handler calls `requireApiActor` first, then `resolveProject` (if under `/projects/:pid`), then the scoped
`src/server` function. Roles come from `CAPABILITY_MIN_ROLE`.

| Route | auth | min role | Live result |
|---|---|---|---|
| POST setup, POST auth/login, GET health | none (setup: `X-Setup-Token` while no organization exists) | — | intended (setup is one-shot and needs `SETUP_TOKEN`, see SEC-10) |
| GET auth/me, POST auth/logout, PATCH auth/password | session | any | token gets 403, anonymous gets 401 |
| GET projects | session | viewer | viewer 200 |
| POST projects, PATCH projects/:pid | session | admin | viewer and editor get 403 |
| GET testcases, GET testcases/:id, history, diff, identities, observations, GET sync/status | session + token | viewer | viewer 200, token 200 (own project) |
| POST testcases, PATCH/DELETE testcases/:id, bulk, accept-fingerprint | session | editor | viewer 403, editor 200/201, token 403 |
| POST/GET tokens, DELETE tokens/:id | session | admin | viewer and editor 403, token 403 |
| GET/POST users, GET/PATCH users/:id, POST users/:id/reset-password | session | admin | viewer and editor 403, token 403 |
| POST sync/start, chunk, commit | token | — | session gets 401 `authentication required` |

**IDOR / tenant scoping**: with org A's admin cookie against org B's ids, every request returned **404**: project
list/patch/tokens/status, test-case GET/PATCH/DELETE/history/diff/identities/observations/accept-fingerprint (B's
test case under A's project), token revoke (`tokB` under A's project and under B's project), and users
GET/PATCH/reset-password of `userB`. Bulk with B's id reports `NOT_FOUND` per id. B's data was unchanged
afterwards. Org A's token against B's project gives **403 CROSS_TENANT**, and org B's token against A's project
gives **403 CROSS_TENANT**. In code, every `src/server` query filters on `organization_id` (projects, users) or
`project_id` (test cases, identities, observations, tokens, sync), and sub-resources check
`exists(projectId, id)` first. `users.updateUser` and `resetUserPassword` include the org in the UPDATE itself.

### 3.3 CSRF

| Case (cookie, POST /api/v1/projects) | Result |
|---|---|
| no Origin / no Sec-Fetch-Site (curl, satellites) | 201 (by design: not a browser) |
| `Origin: https://evil.example` / `null` / `https://<same host>` / other port / trailing slash / upper-case scheme | 403 each |
| `Sec-Fetch-Site: cross-site` / `same-site` (no Origin) | 403 |
| same Origin + `Sec-Fetch-Site: cross-site` | 403 |
| evil Origin + `Sec-Fetch-Site: SAME-ORIGIN` | 403 (Origin wins) |
| evil Origin + `Authorization: Bearer bogus` (space) | 401 invalid token (the cookie is not used) |
| evil Origin + `Authorization: Basic …` | 403 |
| evil Origin + `Authorization: Bearer<TAB>…` | **201 — SEC-01** |
| path variants `/api//v1/…`, `/%61pi/v1/…`, `/api/v1/./…`, `;x`, `?x` | 403. `/API/…`, `//api/…`, `/api%2F…` return 404 (route does not match) |
| `OPTIONS` preflight from evil origin | 404, no `Access-Control-Allow-*` (no CORS anywhere) |
| Page actions (Void `isSameOriginAction`) | `POST /logout?logout` with evil Origin / `Origin: null` / `Sec-Fetch-Site: cross-site` / evil `Referer` gives **403** "Cross-origin page actions are not allowed." and the session survives. Cross-origin `POST /login?login` gives 403. Same-origin (no headers) gives 303 and the session is deleted. |

`SameSite=Lax` is an extra layer. There are no state-changing GETs (`GET /logout` is 404).

### 3.4 Injection, redirects, XSS

- **SQL**: every `sql\`…\`` template interpolates through Drizzle bound parameters (`users.ts:108`, `setup.ts:61`,
  `history.ts:36`, `testcases.ts:252/286/287`, `sync/commit.ts`, `maintenance.ts`). There is no `sql.raw` and no
  string concatenation. The `json_extract` paths in `commit.ts:113` are fixed keys from code.
- **LIKE**: `target` is escaped (`escapeLike`, `ESCAPE '\\'`). `target=%` and `target=_` match 0 rows, while
  `target=y` matches 1.
- **Open redirect**: every `Location` is a fixed path (`/login`, `/setup`, `/projects`, `/login?flash=<fixed>`) or
  `c.req.path` (guards `requirePageUser`, 303 to the same page). `//projects/new` gives 404 (no route), and
  `/%2Fevil.example/../projects/new` gives `Location: /projects/new`. Flash messages are a fixed key table
  (`src/ui/flash.ts`), so query text is never reflected.
- **Header injection**: no user input reaches response headers except `ETag` (an integer version) and
  `Retry-After` (an integer).
- **XSS**: a project name of `</script><script>alert(1)</script><!--` is rendered escaped in the page-data JSON
  (`</script>`) and as HTML text (`&lt;/script&gt;`). Gherkin is `text/plain` + `nosniff`. API
  responses are `application/json` + `nosniff`. `repo_url` only allows `http(s)://` (`javascript:` and upper-case
  scheme give 422), and links use `rel="noreferrer"`. Error messages are zod messages or fixed strings and do not
  echo input. The exception is bulk ids, which are echoed inside JSON only (SEC-05).

### 3.5 Input validation

`limit` values 0 / 101 / -1 give 422, while `1e2` is coerced to 100 (within bounds). A malformed cursor is treated
as the first page (SC-24). Unknown enum values give 422. `If-Match` that is `*`, `"-1"`, `"1e3"` or a list gives
428, and a huge or weak (`W/`) value gives 409. Malformed or unterminated JSON gives 422 `malformed JSON body`.
A non-JSON content type is treated as `{}` and gives 422 (no content-type confusion). `parameters` 100 KB,
`metadata` 10 KB, `observed` 256 KB, bulk ≤100 and chunk ≤500 are enforced by schema.

### 3.6 Rate limiting

- 5 failures then 429 with `Retry-After: 900`, and a correct password is also refused during the window.
  Rotating `cf-connecting-ip` resets the bucket (expected: Cloudflare sets this header, so it cannot be spoofed in
  production). `X-Forwarded-For` is ignored. Email case variants do not bypass (exact-case lookup).
- Password change: 5 failures per user then 429.
- Fail-open when the DO is unreachable (`rate-limit.ts` `call()`), logged as `rate_limiter_unavailable` (with the
  email removed). This is the accepted risk of ADR-0008. Recommend an alert on that log event.
- Off Cloudflare (no `cf-connecting-ip`), all clients share the `'local'` bucket, so one client can lock everyone
  out of an account. This only affects local development.

### 3.7 Information leakage and headers

| Check | Evidence |
|---|---|
| Error envelope | Unhandled errors give `{"error":{"code":"INTERNAL","message":"internal error","retryable":true}}`, and the stack goes to the log only (verified on preview with a missing table and missing keys). Unknown `/api/*` gives a JSON 404 envelope. The production HTML 500 page is generic, with no stack or SQL. |
| `x-powered-by` | Absent on API and pages (dev and preview). |
| Security headers (prod build) | API and pages: `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Permissions-Policy: …`. Built pages have no inline executable script (page data is `type="application/json"`). HSTS is missing (SEC-06). |
| Cache-Control | Every `/api/*` response (including errors and health) is `private, no-store`. Authenticated HTML (`/projects`, `/profile`, 404 page with a session) is `private, no-store`. Token issue is `private, no-store`. |
| Page data | `shared.currentUser` is an explicit whitelist {id, displayName, email, role, organizationId}. No hash, session id or token hash in page HTML (grep = 0). |
| Logs | `auth_failure` logs the email and IP (needed for operations). The rate-limiter log drops the email. |

### 3.8 Secrets in the repository

- `git ls-files` grep for private keys, `tms_` tokens, AWS/GitHub/Slack/OpenAI key patterns: only doc placeholders
  (`tms_base64url-encoded-32bytes-or-more`).
- `compose.yaml:21` `{"dev":"dev-only-signing-key-not-for-production"}` is acceptable. It is clearly labelled, is
  only used by the local compose stack (an override via `${SESSION_SIGNING_KEYS:-…}`), does not appear anywhere in
  the application code, and production reads the secret from `void secret put` (fail-closed when missing).
  Regression and probe scripts use their own throw-away keys.
- `db/seed/dev.sql` has `admin@example.com / dev-admin-password` (fixed salt). It is dev-only and the file header
  says "never run against a deployed database". It only runs from `db/seed/dev-start.sh` (the compose entrypoint).
- `.env` is in `.gitignore` and `.dockerignore`. The Docker image is dev-only and published on loopback only.

---

## 4. Recommended order of fixes

1. SEC-01: use one bearer parser in middleware 03 (one line, plus a unit test for the tab case).
2. SEC-03: body-limit middleware for `/api` and page actions, plus a realistic sync-chunk budget.
3. SEC-02: reserve-then-verify in the rate limiter (consume before PBKDF2, refund on success).
4. SEC-05 schema bounds, SEC-06 HSTS, SEC-07 key-length check, SEC-08 README.
5. SEC-04 per-account ceiling (needs a product decision because it changes legacy behaviour).

## 5. Reproducing

```sh
export PATH=/opt/node24/bin:$PATH
tests/security/probe.sh          # fresh dev server + production preview; after §6: 26 PASS, 0 FAIL
npm audit --omit=dev; npm audit  # 11 (7 high, 4 moderate) — see SEC-14
```

Only one `vite dev` can run per checkout (Vite's command lock), so stop any running dev server first. The script
backs up and restores `.void/local-d1.json`. Cross-organization IDOR checks need a second organization inserted
into the dev D1 SQLite file (see §3.2); they are not in the probe script.

---

## 6. Remediation (2026-12-05, branch `claude/sec-fixes`)

Each fix was written test-first: the new unit/DB tests failed on the assessed code and pass after the fix.

| ID | Status | Fix | Evidence |
|---|---|---|---|
| SEC-01 | **Fixed** | One bearer parser, `src/server/auth/bearer.ts` (`bearerTokenOf`, re-exported by `guards.ts`), used by the CSRF exemption in `middleware/03.api-origin.ts`, by `middleware/04.session.ts` and by the guards. A request whose `Authorization` scheme is `Bearer` is authenticated by the token only: a header that does not parse (`Bearer<TAB>x`, `Bearer`, `Bearer `) is `401 invalid token` and never falls back to the cookie (`presentsBearer`). Other schemes (`Basic …`) are ignored as before. ADR-0006 note added. | `tests/unit/middleware.test.ts` "malformed bearer header … does not skip the origin check"; `tests/db/auth-session.test.ts` "a malformed bearer header never falls back to the session cookie". Probe: `PASS SEC-01 Bearer<TAB> + cookie cross-origin not accepted (403)`, `PASS SEC-01 malformed bearer + cookie (same origin) → 401`. |
| SEC-02 | **Fixed** | Reserve, then verify: `reserveLoginAttempt` / `reservePasswordAttempt` (`src/server/rate-limit.ts`) count the attempt atomically in the DO (`hit`) **before** PBKDF2 and answer 429 once the window is full; a correct password gives the slot back with the new DO RPC `release()` (`durable-objects/rate-limiter.ts`, `releaseStep`). Only failures stay counted, successes neither count nor reset (legacy). Applies to login (API and page, both call `login()`) and to current-password checks (API and profile page, `changeOwnPassword()`). ADR-0008 note added. | `tests/unit/rate-limiter.test.ts` (releaseStep, `release()`); `tests/db/auth-session.test.ts`: 40 parallel wrong logins → exactly 5 `invalid` + 35 `rate_limited`, 40 parallel wrong current passwords → 5 + 35 (the in-memory DO stand-in serializes calls like a real DO's input gate), parallel correct logins not limited, successes give their slot back. Dev server burst: probe `PASS SEC-02 parallel login burst limited (5 of 40 evaluated)` (assessed code: 38 of 40). |
| SEC-03 | **Fixed** | `middleware/03.body-limit.ts`: `/api/*` writes are capped at 64 KiB (`/api/v1/auth/*`, `/api/v1/setup`), 10 MiB (sync chunk) and 1 MiB (everything else). A `Content-Length` over the limit is refused without reading; a chunked body is counted while streaming and refused at the limit (hono/body-limit). Answer: **413** with the standard envelope, code `VALIDATION_FAILED` (no new error code: `ERROR_CODES` is a client-facing enum), `details:[{path:"",msg:"request body exceeds N bytes"}]`. Page actions: `Content-Length` over 1 MiB → plain 413. The sync-chunk cap (legacy schema maximum was 500 × 256 KiB = 125 MiB) is an intentional change, **SC-27** (`docs/migration/feature-mapping.md`, `docs/sync-protocol.md`, `docs/api-reference.md`). | `tests/unit/middleware.test.ts` "03.body-limit (SEC-03)" (7 tests: per-family limits, Content-Length, chunked stream, pass-through, page actions). Probe: `PASS SEC-03 20 MB unauthenticated body rejected (413)`, `PASS SEC-03 20 MB chunked body (no Content-Length) rejected (413)`, `PASS SEC-03 413 uses the error envelope`. Regression limit tests (parameters 100 KiB, observed 256 KiB, …) pass. |
| SEC-04 | **Fixed** | Second login limiter keyed by email alone: `LOGIN_RATE_LIMIT_ACCOUNT_MAX` failures (default 20) per `LOGIN_RATE_LIMIT_WINDOW_MS` from all addresses. A request refused by either limiter gives back the slot it took from the other. Intentional change **SC-28**. IPv6 /64 normalisation of `clientIp` was not done (the account ceiling covers the rotation case). | `tests/db/auth-session.test.ts` "per-account ceiling of 20 failures … across IP addresses", "a request refused by one limiter is not counted by the other"; `tests/unit/config.test.ts` (default 20, env override). Probe: `PASS SEC-04 per-account ceiling: 21st failure from a new address → 429`. |
| SEC-05 | **Fixed** (API) | `current_password` 1..128; `source_ref` ≤ 10 KiB of JSON (`LIMITS.sourceRefBytes`, same budget as metadata; applies to test-case create and sync observations); bulk `ids[]` items ≤ 64 characters (`LIMITS.idMax`; the count limit of 100 is legacy), so `errors[]` can no longer echo large input. Intentional change **SC-29**. The login **page** action (`pages/login.server.ts`, passes unvalidated input to `login()`) belongs to the UI layer and is left to Frontend. | `tests/unit/schemas.test.ts` (±1 boundaries for all three). Probe: `PASS SEC-05 current_password > 128 rejected (422)`, `PASS SEC-05 bulk id > 64 chars rejected (422, not echoed)`. |
| SEC-06 | **Fixed** | `Strict-Transport-Security: max-age=31536000; includeSubDomains` on every response outside the dev server, set next to the CSP in `middleware/01.security.ts` (no `preload`). | `tests/unit/middleware.test.ts` "sends Strict-Transport-Security outside the dev server only". Probe (builds and starts `vite preview`): `PASS SEC-06 production build sends HSTS + CSP (/api/v1/health)` and `(/login)`; on the dev server `PASS SEC-06 dev server sends no HSTS (prod-only header)`. |
| SEC-07 | **Fixed** | `parseSigningKeys` rejects any secret shorter than 32 UTF-8 bytes with `ConfigError` (fail-closed like a missing key). The compose dev key (40 bytes) and the regression/probe keys already comply; a unit test parses them from `compose.yaml`, `tests/regression/run.sh` and `tests/security/probe.sh` so they cannot regress. `docs/development.md` documents the minimum and `openssl rand -base64 32`. | `tests/unit/config.test.ts` "rejects secrets shorter than 32 bytes", "the keys shipped for local use … satisfy the minimum". |
| SEC-08 | Fixed | `README.md` rewritten for the Void implementation: no legacy fallback key, no `start:node`/`maintenance:node`/wrangler/HTMX/on-prem text (`grep -niE "dev-insecure|fallback|start:node|maintenance:node|wrangler|htmx|on-prem" README.md` → 0 hits); signing-key requirements (fail-closed, ≥32 bytes) in README §環境変数 and the secret checklist in `docs/deployment.md` §3. | docs commit (cycle 1, item 1) |
| SEC-09 … SEC-14 | Open (Info) | Unchanged; see §2. | — |

Other changes made with the remediation:

- `consumeSyncRateLimit` answers 429 with the legacy message `too many sync requests` (was `too many attempts`).
- `middleware/01.security.ts` imports `SESSION_COOKIE_NAME` from `src/server/auth/session-cookie.ts` instead of
  declaring its own copy.
- Regression test title `gherkin: continuation lines of a multi-line step are indented under the step (SC-22)`
  (the assertion already expected the indentation).

Verification (2026-12-05, Node 24, worktree of `claude/sec-fixes`):

```
$ npm run check                  # lint + typecheck + vitest: exit 0
 Test Files  23 passed (23)
      Tests  285 passed (285)
$ tests/regression/run.sh api    # exit 0
 Test Files  15 passed (15)
      Tests  183 passed (183)
$ tests/security/probe.sh        # exit 0
---- 0 failing probe(s)          # 26 PASS (SEC-01 ×2, SEC-02, SEC-03 ×3, SEC-04, SEC-05 ×2, SEC-06 ×3, 14 OK-* checks)
```

