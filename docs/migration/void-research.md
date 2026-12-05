# Void migration spike — research report (Architect)

Date: 2026-12-05 · Spike dir: `/tmp/claude-0/s/035243777156/scratchpad/void-spike/` (kept intact) · Target app: `/home/user/test-castor` (not modified)

Everything marked ✅ was executed in this container (curl / Playwright / vitest / docker), not just read.

---

## 0. TL;DR

* Void 1.13.1 can host the TMS: **existing drizzle-kit migrations (0000–0002 + meta/_journal.json) work unchanged**, `db.batch` is atomic, OCC via `.run().meta.changes` works, `routes/` + `pages/` co-exist, Origin check on page actions works, crons can be triggered locally, dev runs in Docker (Debian) with a volume for D1 state, and the production remote-migration path uses wrangler's **`d1_migrations`** table (so the existing production DB keeps its history).
* **Hard requirement: Node 24.22+** for the `void` CLI (`void prepare`, `void db *`, `void deploy`). Node 22 refuses: `void: Node.js 24.22+ or 26.12+ is required. Found Node.js v22.23.5`. (`vite dev`/`vite build` themselves still ran on Node 22, and the *built* Node-target server runs on Node 22.) → use `node:24-bookworm-slim` and `/opt/node24/bin` locally.
* **Progressive enhancement**: `useForm`/`<Form>` **do not work without JS** (they render `action="javascript:throw new Error('React form unexpectedly submitted.')"`). Plain `<form method="post" action="/x?actionName">` **does** work without JS (urlencoded → named action → `c.redirect(...,303)`), and server-side validation errors are available during SSR via `useContext(ErrorsContext)`. Verified with Playwright `javaScriptEnabled:false`.
* `withValidator` always answers **400 `{error:"Validation failed",issues}`** (no hook). Keeping our **422 envelope** works either via a `/api/*` middleware that rewrites the response (✅ verified) or by hand-rolled zod parsing (✅ verified).
* **On-prem Node mode**: `target: 'node'` exists but **forbids `void/db`, `void/env`, `void/auth`, `void/kv`…** (build error). A single codebase with a build-time `#storage` alias (D1 via `void/db` on Workers, drizzle + better-sqlite3 on Node) was built and run on both targets ✅. This matches what castor already has (storage interface + adapters).
* Bugs/gotchas found: (1) required `env.ts` key + value in `.env` ⇒ `vite dev` crashes (`Worker var X conflicts with a Cloudflare binding of the same name`), workaround `.optional()` + runtime assert; (2) `db.run(sql…)` inside `db.batch([...])` crashes (`Cannot read properties of undefined (reading 'bind')`) — only query builders are batchable; (3) context var name `user` is pre-declared by Void (Better Auth `AuthUser`) — use another key; (4) same path in `routes/` and `pages/` → `routes/` silently wins.
* **Recommendation**: Void + React pages for UI (plain-form-first for no-JS), `routes/api/v1/**` for the REST/sync API (keep Zod schemas + our envelope), keep Drizzle schema & migrations, keep the custom session/PBKDF2/token auth (do **not** adopt Void-managed Better Auth), keep the storage interface so the on-prem Node build keeps working; deploy with `void deploy --platform cloudflare` linked to the existing Worker/D1.

---

## 1. Exact versions installed (npm, 2026-12-05)

| Package | Version | Note |
|---|---|---|
| void | **1.13.1** | engines `^24.22.0 \|\| >=26.12.0` |
| @void/react | 1.13.1 | peer: vite ^8, react ^19, void 1.13.1 |
| vite | 8.4.1 (plain) | starter with Vite+ uses `npm:@voidzero-dev/vite-plus-core@8.4.0` |
| vite-plus | 1.9.0 (starter only) | ships `vp dev/build/test/lint/fmt/check` |
| react / react-dom | 19.3.1 | starter enables React Compiler (`voidReact({ react: { compiler: true } })`) |
| drizzle-orm | 0.45.4 | dependency of void (re-exported via `void/db`, `void/schema-d1`) |
| drizzle-kit | 0.31.11 | dependency of void (used by `void db generate`) |
| drizzle-zod | 0.8.3 | via `void/drizzle-zod` |
| typescript | 7.0.2 | starter default; `tsc --noEmit` passed on the spike |
| vitest | 5.1.2 | works with void/* imports |
| zod | 4.6.7 | Standard Schema, accepted by `withValidator` |
| hono | 4.13.23 | void depends on ^4.13.19 |
| miniflare / workerd | 5.20261127.1-beta / 1.20261127.1 | local runtime |
| @cloudflare/vite-plugin | 2.0.0-rc.7 | dependency of void |
| better-auth | 1.7.29 | dependency of void |
| better-sqlite3 | 13.2.0 | dependency of void (needs toolchain in Docker, see §13) |
| oxlint | 1.96.0 (via vite-plus), `@cloudflare/oxlint-config` 0.2.0 | |
| @hono/node-server | 2.1.11 | Node target only |
| @cloudflare/vitest-pool-workers | latest 0.23.0 — peer **vitest ^4.1** | not compatible with Void's vitest 5 toolchain |

Node: `/opt/node24/bin/node` = v24.22.3 used for all void commands. Docker: `mirror.gcr.io/library/node:24-bookworm-slim` (node 24.23.0). Docker Hub pull of `node:24-bookworm-slim` hit the unauthenticated rate limit; the GCR mirror worked.

---

## 2. Capability matrix

| # | Item | Result | Evidence / notes |
|---|---|---|---|
| 1 | Create app with `@void/react` | ✅ | Manual setup (spike root) **and** `void init --toolchain vite-plus --framework react --starter sqlite --deploy none --no-git` (fully non-interactive, `starter-ref/`). |
| 2a | `vite dev` in container, no CF login | ✅ | Page + route curl'd; no `wrangler login`/`void cloudflare login` needed. (Miniflare tries to fetch `Request.cf` from the internet; in the sandbox it logs a TLS error and falls back — harmless.) |
| 2b | Bind 0.0.0.0 | ✅ | `server.host` in vite.config (`VITE_HOST=0.0.0.0`), curl'd from host through `-p 5180:5173` in Docker. |
| 2c | Local D1 state location | ✅ | `.void/v3/d1/miniflare-D1DatabaseObject/<hash>.sqlite`; `voidPlugin({ persistTo })` moves it (we used `/state` volume). `void db status/execute` inside the container used the same state. |
| 3a | Existing drizzle-kit migrations | ✅ | Copied castor `migrations/*.sql` + `meta/` to `db/migrations/` unchanged. Dev start log: `Applied 3 migration(s): 0000_numerous_moon_knight.sql, 0001_narrow_network.sql, 0002_clammy_rage.sql`. `void db generate` → "No schema changes, nothing to migrate". New migrations get timestamp names (`20261205…_x.sql`) and sort after `0002_…`. |
| 3b | Migrations applied locally | ✅ | Automatically on `vite dev` start (and `void db migrate`). Local tracking table: **`_void_migrations`** (`name`, `applied_at`) — the configured `migrations_table` is NOT used locally. |
| 3c | Migrations on deploy (direct Cloudflare) | ⚠️ source-verified, not executed | `void deploy` runs a wrangler-equivalent `d1 migrations apply` using the binding's `migrations_dir` and `migrations_table` (default **`d1_migrations`**) — `node_modules/void/dist/cli/cloudflare-operation-process.mjs:511-513`, `deploy-DLwyJVia.mjs:3950+`. It refuses if `migrations_dir` is missing, and refuses if the files wrangler would apply differ (name/content/order) from Void's validated set. ⇒ existing prod D1 migrated with `wrangler d1 migrations apply` keeps its `d1_migrations` rows; nothing re-runs. Set `migrations_dir: 'db/migrations'` (castor currently uses `migrations/`). Only the **Void platform** target uses `_void_migrations` remotely (docs: "adopt" procedure only exists for PG). |
| 3d | `db.batch` atomic | ✅ | Batch of insert+insert+update returned 3 results; a batch with a PK violation rolled back the earlier insert (`rollbackOk:true`). |
| 3e | raw SQL / changes() | ✅ | `db.all(sql\`…\`)`, `db.run(sql\`…\`).meta.changes`, `update(...).run().meta.changes` (OCC 200 then 409 on stale version), raw binding `c.env.DB.prepare()` also available. **Gotcha:** `db.run(sql…)` is executed eagerly and cannot be put into `db.batch([...])`. |
| 4a | loader / named actions / useForm / Form / layout / shared / _error / _not-found / head | ✅ | Playwright: useForm adds row, validation error shown, client nav keeps layout, `head()` title. `_not-found` on unknown URL + `c.notFound()`, `_error` on `HTTPException(403)` with status 403. |
| 4b | No-JS forms | ✅ (with plain `<form>`), ❌ (with `useForm`/`<Form>`) | Plain `<form method=post action="/projects/p1/testcases?create">` + `c.redirect(url,303)` → PRG works without JS. Invalid submit returns 200 HTML with `errors` in page data; render via `useContext(ErrorsContext)`. An action that returns nothing renders the page (200) at `?actionName` URL (no PRG). `<Form>` without JS: submit does nothing. |
| 5a | routes/ + withValidator (zod v4) | ✅ | Standard Schema; urlencoded/multipart also parsed. |
| 5b | Own validation envelope (422) | ✅ (workaround) | Built-in is fixed at 400 `{error:"Validation failed",issues:[{slot,issues:[{message,path}]}]}` (`validator-WyoU3Ier.mjs`, no option). `middleware/03.api-envelope.ts` rewrites to `{error:{code:'VALIDATION_FAILED',message,details,retryable:false}}` 422 ✅; or parse manually with zod (PATCH handler) ✅. |
| 5c | routes/ + pages/ co-exist; `/projects/[pid]/testcases` page vs `/api/v1/projects/[pid]/testcases` route | ✅ | Both served. Same path in both dirs → `routes/` silently wins (no warning). |
| 6a | Global middleware ordering, c.set/c.get typed | ✅ | `x-mw-order: 01.request-id,02.session,03.api-envelope`; `declare module 'void' { interface CloudContextVariables {...} }`. **Gotcha:** key `user` already declared by Void (AuthUser) → TS2717; use `currentUser`. |
| 6b | Cookies / headers | ✅ | `hono/cookie` `setCookie/getCookie`; response headers set after `next()`. |
| 6c | Origin check on page actions | ✅ | Cross-origin, `Origin: null`, and `Sec-Fetch-Site: cross-site` → 403; no Origin header (server clients/curl) → allowed. Global middleware runs *before* the check. **Not applied to `routes/`** (cross-origin POST reached the API handler). |
| 6d | Replaces our CSRF token? | ✅ for page actions (modern browsers always send Origin on POST); keep an Origin/`hono/csrf` check for any cookie-authenticated `routes/` endpoint (API with bearer tokens doesn't need it). |
| 7 | crons/ + local trigger | ✅ | `POST /__void/scheduled` with `x-void-dev-trigger: $(cat .void/dev-trigger-token)` → `{"ok":true}`, handler ran (`purged sessions=0`); without token 401. Explorer API also offers `/cdn-cgi/local/explorer/api/local/scheduled`. Build output registers `triggers.crons: ["0 * * * *"]`. Prod manual trigger: `CRON_SECRET` + `x-void-internal`. |
| 8 | env.ts / secrets / .env | ✅ with bug | `json<T>()`, `number().default()`, `.optional()` work; `.env` + shell values reach middleware. **Bug:** a *required* key with a `.env` (or the same) value ⇒ `vite dev` fails `Worker var SESSION_SIGNING_KEYS conflicts with a Cloudflare binding of the same name` (reproduced with `string()` and `json()`, with and without our `cloudflare` config). Workaround: `.optional()` + runtime assert. Downsides: `void deploy` will no longer insist the secret exists. Schema keys must be Worker **secrets** in prod (not `vars`) → `SESSION_TTL_MS` should become an env.ts default. |
| 9 | Testing | ✅ | `vitest.config.ts` projects: unit (Node, `@schema`/`void/*` resolve) + integration (globalSetup starts `vite.createServer()` with a temp `persistTo` → fresh D1, migrations auto-applied, HTTP tests) — 5 tests pass in ~3.4 s. Playwright e2e script also ✅. `@cloudflare/vitest-pool-workers` needs vitest ^4.1 and a wrangler entry → not recommended. |
| 10 | build / preview / sizes / deploy | ✅ build+preview; ⚠️ deploy not run | `vite build` → `.cloudflare/output/v1/...` (Build Output API) and `dist/ssr/{index.js,wrangler.json}` + `dist/client`. Worker JS 535 KB raw / **150 KB gzip**; client JS 292 KB / **92 KB gzip** (React + pages client ≈ 71 KB gz). `vite preview` (port 4173) serves the build in workerd sharing the local D1 state ✅. Deploy (not executed): `void deploy --platform cloudflare` → browser login or `CLOUDFLARE_API_TOKEN`(+`CLOUDFLARE_ACCOUNT_ID`) in CI; can link the existing Worker, migrates `wrangler.jsonc` → `void.config.ts` + `void.lock.json` (commit both); applies D1 migrations, checks secrets, uploads, readiness-checks, updates crons. `void db restore --bookmark` for rollback. Generated `dist/ssr/wrangler.json` is a plausible escape hatch for plain `wrangler deploy` (unverified). |
| 11 | Node / on-prem | ✅ (with own storage), ❌ (with void/db) | `target:'node'` build fails: `'void/env' is not available with target 'node'. CF bindings require target: "cloudflare"` (same for void/db, void/auth, …). Dual-target app (`dual-target/`): alias `#storage` → `storage.cf.ts` (void/db) or `storage.node.ts` (drizzle better-sqlite3); `VOID_TARGET=node vite build && node dist/ssr/index.js` served API + SSR page + no-JS form on **Node 22** ✅; `VOID_TARGET=node vite dev` ✅; same code on CF target dev ✅. Crons on Node: call exported handler yourself (castor's `maintenance-cli` stays). |
| 12 | Better Auth for PBKDF2 users | ⚠️ analysed (types read, not run) | BA exposes `emailAndPassword.password.{hash,verify}` (`@better-auth/core/dist/types/init-options.d.mts:769`) so PHC PBKDF2 verify is possible, but: BA stores the hash in its `account` table (not `users.password_hash`), requires globally-unique email (TMS has `uq_users_org_email` = per-org), own session table/cookie format (existing sessions invalidated), adds per-isolate IP rate limits, and **`void/auth` is unavailable on the Node target** (build fails). → keep custom auth. |
| 13 | Docker (Debian, workerd) | ✅ | `Dockerfile.dev` (node:24-bookworm-slim + python3/make/g++ for better-sqlite3), `docker run -p 5180:5173 -v void-d1-state:/state` → curl from host 200, D1 batch OK; restart keeps data, migrations not re-applied; `docker exec … npx void db status/execute` work. `compose.yaml` with bind-mounted source + named volume ✅, server-code edit picked up without restart. Alpine not tried (workerd needs glibc). |
| 14 | Lint | ✅ | Vite+ starter wires `lint: { extends: [@cloudflare/oxlint-config/vite-plus] }`; `vp lint` (oxlint 1.96) exit 0, `vp check` = fmt + lint + typecheck, `vp test` = vitest. Plain-vite setups: add `oxlint` directly or adopt vite-plus. |

---

## 3. Gotchas / bugs found (with repro)

1. **Node 24.22+ mandatory for the void CLI** (`npx void …` exits on Node 22). CI images, devcontainers and Docker must move to Node 24. (`vite dev/build` happened to run on 22; don't rely on it.)
2. **env.ts required key + `.env` value ⇒ dev crash** (`email-cloudflare-B9Fj280G.mjs:82` – required keys become `secrets.required` bindings and the `.env` value is added as a var with the same name). Repro: `env.ts` `SESSION_SIGNING_KEYS: string()`, `.env` with a value, `vite dev`. Workaround in `env.ts` (`.optional()` + assert). Worth an upstream issue.
3. **`db.run(sql\`…\`)` inside `db.batch`** → `TypeError: Cannot read properties of undefined (reading 'bind')` (drizzle d1 session). Use builders (`db.update(...)`, `db.insert(...)`) in batches; for raw SQL in a batch use `c.env.DB.batch([c.env.DB.prepare(...).bind(...)])`.
4. **`CloudContextVariables.user` is taken** (Better Auth AuthUser) → name ours `currentUser`.
5. **routes/ beats pages/ on the same path silently.** Keep APIs under `/api/v1`, UI elsewhere.
6. **`<Form>`/`useForm` require JS.** Use plain forms (with `name=` attributes) for no-JS flows; use `ErrorsContext` for SSR error display. Native POST to an action that returns nothing renders at `?action` URL (no PRG) → always `c.redirect(…, 303)` in UI actions.
7. **withValidator status/format fixed (400)** — rewrite in middleware or validate manually.
8. **Origin check covers page actions only**, not `routes/`.
9. Local migration table `_void_migrations` ≠ remote `d1_migrations`: fine, but local DB dumps/imports between the two need care. Don't put `seed.sql` inside `db/migrations` (deploy refuses stray files).
10. Default HTML head has no `<meta charset>`, viewport or `lang` → set `head` defaults in `void.config.ts`. Responses carry `x-powered-by: Void` (strip in middleware if undesired).
11. Workers forbid top-level timers/random/I/O: hono in-memory rate limiters created at module scope break in preview/prod (docs). Our per-isolate memory limiter must create state lazily; for a global limit use Durable State or the Workers Rate Limiting binding.
12. Docker: `better-sqlite3` (a dependency of `void` itself) compiles from source on node:24 slim → install `python3 make g++`. In this sandbox `npm ci` additionally needed `--network host`, proxy build-args and a CA via `--secret id=ca` (Dockerfile supports it optionally).
13. Dev server/miniflare fetches `Request.cf` from the internet at start; offline it just logs an error.
14. Typed routes: page params typed via `PageParams<'/projects/[pid]/testcases'>`; `useForm('/projects/[pid]/testcases?create', …, { params })`.

---

## 4. Code that worked (paths in the spike)

* `vite.config.ts` — `voidPlugin({ persistTo })`, `voidReact()`, `server.host` from env.
* `void.config.ts` — D1 binding with `migrations_dir: 'db/migrations'`, `migrations_table: 'd1_migrations'`, worker name, compat date.
* `env.ts` + `.env` — `json<…>().optional()` secret, `number().default()`.
* `db/schema.ts` — castor schema with imports switched to `void/schema-d1` / `void/db` (index/uniqueIndex/check/real all exported). `db/migrations/` — castor migrations verbatim.
* `middleware/01.request-id.ts`, `02.session.ts` (typed context, cookies, shared data), `03.api-envelope.ts` (400→422 envelope rewrite):
  ```ts
  await next();
  if (c.res.status === 400 && c.res.headers.get('content-type')?.includes('application/json')) {
    const body = await c.res.clone().json() as { error?: unknown; issues?: unknown };
    if (body.error === 'Validation failed' || body.error === 'Invalid JSON body') {
      c.res = undefined;
      c.res = c.json({ error: { code: 'VALIDATION_FAILED', message: 'Request validation failed', details: body.issues ?? [], retryable: false } }, 422);
    }
  }
  ```
* `routes/api/v1/projects/[pid]/testcases.ts` — GET list, POST (withValidator zod v4, 201), PATCH OCC:
  ```ts
  const res = await db.update(testCases).set({ title, version: version + 1 })
    .where(and(eq(testCases.id, id), eq(testCases.projectId, pid), eq(testCases.version, version))).run();
  if (res.meta.changes === 0) return c.json({ error: { code: 'VERSION_CONFLICT', … } }, 409);
  ```
* `routes/api/v1/db-check.ts` — batch, rollback, raw SQL, changes, migration tables. `routes/api/v1/batch-min.ts`.
* `routes/htmx/fragment.tsx` — **Hono JSX still works** in route files with `/** @jsxImportSource void/jsx */` (HTMX fragment) next to React pages.
* `pages/layout.tsx` (useShared), `pages/index(.server).ts(x)` (loader + `defineHead`), `pages/projects/[pid]/testcases(.server).ts(x)` (loader, `c.notFound()`, `HTTPException(403)`, named actions `create`/`remove`, useForm, plain no-JS form, `ErrorsContext`), `pages/_error.tsx`, `pages/_not-found.tsx`.
* `crons/maintenance.ts` — `defineScheduled` using `env.DB`.
* `vitest.config.ts`, `tests/unit/schema.test.ts`, `tests/integration/{global-setup.ts,api.test.ts}` — real-D1 integration tests via in-process Vite dev server.
* `e2e/browser-check.cjs` — Playwright JS + no-JS checks (`NODE_PATH=$(npm root -g) node e2e/browser-check.cjs`).
* `Dockerfile.dev`, `.dockerignore`, `compose.yaml` — Docker dev with D1 volume.
* `dual-target/` — one codebase, Workers+D1 or Node+better-sqlite3 via `#storage` alias and `target: process.env.VOID_TARGET === 'node' ? 'node' : 'cloudflare'`.
* `starter-ref/` — untouched `void init` React+D1 Vite+ starter for reference (package.json, vite.config.mts with oxlint).

Commands (always with Node 24): `export PATH=/opt/node24/bin:$PATH`; `npx void prepare`; `npx vite dev`; `npx void db status|generate|migrate|execute --file db/seed.sql`; `npx vitest run`; `npx vite build && npx vite preview`; Docker: `docker build --network host -f Dockerfile.dev -t void-spike-dev .` (+ `--secret id=ca,src=…` and proxy build-args in this sandbox), `docker compose -p voidspike up -d`.

---

## 5. Recommended target architecture for the TMS

```
/                       (Vite+ toolchain, Node 24)
├─ vite.config.ts       voidPlugin({ persistTo: env }), voidReact(), lint config (oxlint)
├─ void.config.ts       target from VOID_TARGET; cloudflare.d1_databases[DB]{migrations_dir:'db/migrations', migrations_table:'d1_migrations'}; head defaults; worker.compatibility_date
├─ void.lock.json       committed (created by first `void deploy` link)
├─ env.ts               SESSION_SIGNING_KEYS json (optional+assert until bug fixed), SESSION_TTL_MS default, …
├─ db/
│  ├─ schema.ts         = current src/storage/schema.ts (imports from drizzle-orm/sqlite-core so Node target can import it)
│  └─ migrations/       = current migrations/ moved verbatim (0000..0002 + meta)
├─ middleware/
│  ├─ 01.request-id.ts  request id, security headers, strip x-powered-by
│  ├─ 02.error.ts       /api/* error envelope (HTTPException/ZodError/400→422 rewrite, JSON 404)
│  ├─ 03.ratelimit.ts   current limiter (lazy state) or RL binding/Durable State
│  ├─ 04.session.ts     signed session cookie → c.set('currentUser'), c.set('shared', {user})
│  └─ 05.api-auth.ts    Bearer API token / satellite sync token for /api/v1/*, Origin check for cookie-auth API writes
├─ routes/api/v1/**     REST + sync protocol (thin handlers → src/domain services); validation with our Zod schemas via a small `validate()` helper (or withValidator + envelope middleware)
├─ pages/               React UI: layout.tsx, _error, _not-found, login, projects/[pid]/testcases(/[id]), tokens, users, profile — loaders + named actions; plain <form> for all mutations (PRG, 303), `ErrorsContext` for errors; useForm/action() only for JS-only niceties
├─ crons/maintenance.ts defineScheduled → src/maintenance (purge/sweep)
├─ src/
│  ├─ domain/           unchanged (diff, gherkin, sync-commit, testcase-rules, services)
│  ├─ schemas/          unchanged Zod (API contracts, errors, enums, limits)
│  ├─ auth/             unchanged PBKDF2 PHC, session-sign, token
│  ├─ storage/          interface + drizzle-storage; adapters: d1 (`void/db` or env.DB) and better-sqlite3/libsql (Node)
│  └─ entry/            node maintenance CLI (on-prem)
├─ tests/ unit/ (vitest, Node) · integration/ (vitest globalSetup → vite dev server + temp D1) · contract/ (storage adapters, better-sqlite3 + D1) · e2e/ (Playwright, JS and no-JS)
└─ Dockerfile.dev, compose.yaml (dev), Dockerfile (on-prem Node runtime)
```

### Keep / replace / drop

| Current | Decision | Why |
|---|---|---|
| Hono app + routers | **Replace** with Void file routing; **keep Hono** as the underlying API (middleware, `HTTPException`, `hono/cookie`, `hono/csrf`) | Void handlers *are* Hono contexts; most middleware ports 1:1. |
| Drizzle + drizzle-kit migrations | **Keep** (schema + SQL files move to `db/`) | Verified unchanged history; `void db generate` produces drizzle-kit migrations. |
| Zod v4 | **Keep** | Standard Schema works in `withValidator`, actions, env. Our error envelope stays. |
| Hono JSX SSR | **Replace** with React pages (or keep temporarily) | Pages give loaders/actions/typed routes/layouts. Hono JSX still runs in `routes/*.tsx` (`@jsxImportSource void/jsx`) → allows an incremental port: move pages one by one. |
| HTMX | **Drop** after the port (keep during transition) | Void client router + `action()` covers partial updates; with plain forms the no-JS baseline remains. HTMX fragments would keep working from `routes/` during transition. |
| Custom CSRF token | **Drop for page actions** (Void Origin check, 403 verified); keep an Origin check (`hono/csrf`) for cookie-authenticated `routes/` writes | Same-origin enforcement is built in for pages only. |
| Custom session/PBKDF2/API tokens | **Keep** | See §6. |
| wrangler.jsonc | Replace by `void.config.ts` + `void.lock.json` (`void deploy` link migrates it) | |
| vitest-pool-workers | **Drop** | Incompatible vitest major; replaced by dev-server integration tests + storage contract tests. |
| On-prem Node entry (`@hono/node-server`) | **Replace** by `target:'node'` build (`node dist/ssr/index.js`) + storage alias | Verified; keeps one codebase. |

### Auth approach
Keep the existing custom layer: signed session cookie (`SESSION_SIGNING_KEYS` rotation), `sessions` table, PBKDF2 PHC verify/rehash, API tokens, per-org users. Implement as `middleware/04.session.ts` + `05.api-auth.ts`, expose `currentUser` and `shared.user`, and a `requireUser(c)` helper that throws `HTTPException(303, { res: c.redirect('/login', 303) })` for pages / 401 envelope for API. Rationale: no data migration, same cookies (no forced logout), per-org unique email preserved, works identically on the Node target (Void-managed auth fails the build there), no extra rate-limit semantics.
*Alternative considered — Void Better Auth:* + built-in sign-up/social/rate-limit/`requireAuth`; − user/account table migration, global email uniqueness, all sessions invalidated, custom hash/verify needed anyway, unavailable on Node target, API tokens still custom. Not worth it now.

### Testing approach
1. Unit (vitest, Node): domain, schemas, auth crypto, middleware with `vi.mock('void/db')` where needed.
2. Storage contract tests: run the same suite against better-sqlite3 and D1 (D1 via the dev-server or a tiny test route; or Miniflare's D1 directly).
3. Integration (vitest `globalSetup` → `vite.createServer()` on a fixed port with temp `persistTo`; migrations auto-apply; HTTP assertions) — replaces `@cloudflare/vitest-pool-workers`. Seed via a `.dev.ts` route or `void db execute --file`.
4. E2E/regression (Playwright) incl. `javaScriptEnabled:false` suites; the existing `tests/regression` "run-against-legacy" harness can target both old and new apps.
5. Static: `vp check` (oxfmt + oxlint + tsc).

### Docker dev approach
`compose.yaml`: node:24-bookworm-slim image with build toolchain, source bind-mounted, `node_modules` in an anonymous volume, D1/KV/R2 state in a named volume via `VOID_PERSIST_TO=/state`, `VITE_HOST=0.0.0.0`, port 5173 published, secrets via env (shell values override `.env`). `docker compose exec app npx void db …` for DB tasks. Never alpine (workerd/glibc).

### On-prem Node mode decision
Keep it, via Void's `target: 'node'` with a build-time storage alias (Workers → D1 through `void/db`; Node → better-sqlite3/libsql through the existing adapters). Constraints: app code must not import `void/db`, `void/env`, `void/auth`, `void/kv` outside the CF-only adapter files; config read via a `src/config.ts` facade (`void/env` on CF, `process.env` on Node); crons on Node driven by the existing maintenance CLI / systemd timer; migrations on Node applied by our existing `migrations-loader` (reads the same `db/migrations`). Two CI builds (CF + Node) guard the boundary.
*Alternatives:* (a) drop on-prem — simplest but breaks a supported deployment; (b) run the Workers build on-prem under `vite preview`/workerd with Miniflare D1 state (works in the spike via `vite preview`, but it's a dev tool, not a supported production runtime); (c) workerd standalone with SQLite-backed D1 — unsupported/undocumented.

### UI alternatives considered
* **React pages (recommended)**: typed loaders/actions, layouts, error boundaries, client navigation; cost: rewrite ~11 Hono JSX views, ~90 KB gz client JS, disciplined plain-form pattern for no-JS.
* **Keep Hono JSX + HTMX inside `routes/`** (verified possible): minimal port, zero client framework; loses pages features, typed actions and Origin protection (must keep our CSRF). Good as a transitional step, not the end state.
* **Islands** (`*.island.tsx`, not tested): server-only HTML with hydrated islands — worth a look for mostly-static pages if JS budget matters.

---

## 6. Blockers / open risks

* No hard blocker. Must-haves: Node 24 everywhere; workaround for the env.ts required-secret bug (track upstream); first `void deploy` link against the real Worker/D1 must be rehearsed on a staging copy (not run here — no login/deploy performed). Confirm `migrations_dir: 'db/migrations'` + existing `d1_migrations` rows on staging with `void db status` before production.
* `void` is moving fast (1.x, deps on `@cloudflare/vite-plugin` rc, miniflare beta). Pin exact versions and commit the lockfile.
