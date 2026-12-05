# TMS 機能インベントリ（Void 移行用・権威仕様）

> **移行前（旧 Hono JSX + HTMX + オンプレ Node 版）のシステムを記述した歴史的な仕様書。** 本文は移行時の記録として変更しない。
> 移行後の期待値は [feature-mapping.md](feature-mapping.md)（意図的な仕様変更 SC-01..SC-29 と AC 差分）が優先し、現行の構成は
> [docs/architecture.md](../architecture.md) を参照すること。本書に出てくる `src/http/**`・`src/storage/**`・`wrangler.jsonc`・
> `npm run start:node` などは現行のリポジトリには存在しない。

- 対象: `/home/user/test-castor`（Cloudflare Workers + Hono + Drizzle + Zod + Hono JSX SSR + HTMX）
- 移行先: Void framework（Vite ベース / React ページ + Hono ベース server routes）
- 作成日: 2026-12-05 / 作成者: Business Analyst（移行チーム）
- 原則: **docs とコードが食い違う場合、現行挙動の真実はコード**。食い違いは「Doc差異」として本書に記録する。
- 保持対象: ビジネス挙動・データ・外部インターフェース（/api/v1、Cookie、DB スキーマ、data-testid）。実装手段（Hono JSX / HTMX / Drizzle の書き方）は保持対象外。
- 記法: 「MUST」= 移行後もバイト互換で維持、「SHOULD」= 挙動互換（表現差は許容）、「KEEP/FIX」= 既知バグの扱い推奨。

目次
1. 外部インターフェース（バイト互換）
2. UI 画面 S-01..S-21
3. ビジネスルール
4. データモデル
5. メンテナンス / Cron
6. 設定（環境変数）
7. 暗黙仕様・落とし穴・既知バグ
8. 受け入れ基準（AC）
9. 技術的負債・デッドコード・重複
10. オンプレ Node モードの位置づけ

---

## 1. 外部インターフェース（バイト互換）

### 1.1 共通

#### 1.1.1 エラーエンベロープ（MUST）

全 API エラー（および UI ルートでの CSRF 失敗・5xx・未定義ルート 404）は JSON:

```json
{"error":{"code":"<ERROR_CODE>","message":"<string>","details":<any, 省略可>,"retryable":<bool>}}
```

- `details` は `undefined` のときキーごと省略（`null` ではない）。
- AppError 以外の throw（非 Error の throw も Error に正規化）→ `500 {"error":{"code":"INTERNAL","message":"internal error","retryable":true}}`。スタック等は出さない。
- 未定義ルート → `404 {"error":{"code":"NOT_FOUND",...,"retryable":false}}`（app.notFound）。
- Workers エントリのブートストラップ失敗（設定不正等）も同エンベロープで返る。

#### 1.1.2 エラーコード一覧（13 種、`src/schemas` ERROR_CODES）

| code | HTTP | retryable | 発生箇所 |
|---|---|---|---|
| VALIDATION_FAILED | 422 | false | Zod 検証失敗（details=`[{path,msg}]`）、不正 status 遷移、メール重複、最終 admin 降格、bulk 個別エラー |
| OCC_CONFLICT | 409 | false | PATCH / accept-fingerprint の version 不一致（message `version mismatch`） |
| DUPLICATE_SYNC_SESSION | 409 | false | sync/start で同 (project, origin) に active セッション存在 |
| CROSS_TENANT | 403 | false | API トークンの project と `:pid` 不一致 |
| NOT_FOUND | 404 | false | リソース無し / 他 org のプロジェクト / 未定義ルート |
| SESSION_EXPIRED | 410 | false | sync chunk/commit の token が不明・失効・非 active |
| RATE_LIMITED | 429 | true | ログイン・sync のレート超過（`Retry-After` ヘッダ付き） |
| UNAUTHORIZED | 401 | false | 認証無し / 不正トークン / セッション失効 / ログイン失敗 / 現パスワード不一致 |
| SETUP_ALREADY_COMPLETE | 409 | false | org 既存時の setup |
| PRECONDITION_REQUIRED | 428 | false | If-Match 欠落・形式不正 |
| NO_DRIFT | 422 | false | drift=false での accept-fingerprint |
| FORBIDDEN | 403 | false | ロール不足 / CSRF 不一致 / トークン不可ルートに Bearer |
| INTERNAL | 500 | true | 予期しない例外 |

（retryable=true は RATE_LIMITED と INTERNAL のみ。）

#### 1.1.3 Zod 検証の共通挙動

- `zValidator` + `zodHook`: 失敗時 `422 VALIDATION_FAILED`、`details: [{path: "a.b.0", msg: "<zod message>"}]`（path は `.` 連結）。
- 未知キーは**黙って除去**（Zod デフォルト strip）。strict ではない。
- JSON 不正ボディも 422（または Hono の JSON パース失敗挙動）。移行時は「JSON 不正 → 422 VALIDATION_FAILED」で統一すること（SHOULD）。
- バイト上限は `new TextEncoder().encode(JSON.stringify(v)).length`（UTF-8 バイト長）で判定。

#### 1.1.4 LIMITS（`src/schemas`）

| 名前 | 値 | 用途 |
|---|---|---|
| name | 100 | 名前系（org/display_name/project/token/param name） |
| email | 254 | email |
| title | 200 | テストケース title |
| target | 512 | target |
| gwt | 10000 | given/when/then 各 |
| parametersBytes | 102400 | parameters JSON バイト |
| metadataBytes | 10240 | metadata JSON バイト |
| observedBytes | 262144 | sync observed JSON バイト |
| repoUrl | 2000 | repo_url |
| passwordMin / passwordMax | 8 / 128 | パスワード |
| externalRef | 512 | external_ref（printable ASCII `^[\x20-\x7e]+$`） |
| fingerprint | 512 | fingerprint（printable ASCII） |
| origin | 128 | origin（`^[a-z0-9\-_.]+$`） |
| bulkMax | 100 | bulk ids |
| MAX_CHUNK_SIZE | 500 | sync chunk observations |

フィールドスキーマ: `nameSchema` 1..100 / `emailSchema = z.email().max(254)`（API では trim・小文字化**なし**）/ `passwordSchema` 8..128 / `repoUrlSchema` max2000 + URL + http/https のみ。

#### 1.1.5 認証モード

| モード | 説明 |
|---|---|
| none | 認証不要 |
| session | Cookie `session`（署名付き）。状態変更メソッド（POST/PATCH/PUT/DELETE）は CSRF 必須 |
| token | `Authorization: Bearer tms_...`（スキーム名大小無視）。CSRF 不要。**トークンにロールは無い** |
| session|token | どちらでも可（viewerUp） |

- Bearer ヘッダがあれば**必ず**トークン経路（セッション Cookie は見ない）。トークン不一致/失効 → `401 UNAUTHORIZED "invalid token"`。トークン不可ルート → `403 FORBIDDEN`。
- Bearer 無し & セッション不可ルート（tokenOnly） → 401。
- セッション: 署名検証 → DB 行存在 → `expires_at > now` の三段。失効行は DELETE して `401 "session expired"`。
- ユーザーのロール不足 → `403 FORBIDDEN "insufficient role"`。ROLE_RANK viewer=1 < editor=2 < admin=3。
- トークン認証成功時、`last_used_at` を best-effort 更新（NULL または 60 秒より古い場合のみ書く、失敗しても無視）。

#### 1.1.6 CSRF（double-submit）

- Cookie `csrf`（HttpOnly; Secure; SameSite=Lax; Path=/）。値は 32 バイト乱数 base64url。
- 検査対象: actor が user かつ method ∈ {POST, PATCH, DELETE, PUT}。
- 提示値: ヘッダ `X-CSRF-Token`、無ければ Content-Type に `form` を含むとき form フィールド `_csrf`。
- 不一致/欠落 → `403 {"error":{"code":"FORBIDDEN","message":"csrf token mismatch",...}}`（**UI ルートでも JSON**）。
- `csrf` Cookie は HttpOnly のため JS から読めない。UI は SSR で `<body hx-headers='{"X-CSRF-Token":"..."}'>` と hidden `_csrf` に埋め込む。API クライアントはログイン応答の Set-Cookie 値をヘッダに複写する前提。

#### 1.1.7 ページング（cursor）

- cursor = base64url（パディング無し）of `{"created_at":<number>,"id":"<string>"}`。デコード不能・形不正 → **null 扱い＝先頭ページ**（エラーにしない）。
- 並び: `created_at DESC, id DESC`。述語 `created_at < c OR (created_at = c AND id < cid)`。limit+1 件取得で `has_more` 判定。`next_cursor` は最後の要素から生成、`has_more=false` なら `null`。
- `limit`: 1..100、既定 50（`z.coerce`）。範囲外 → 422。

#### 1.1.8 OCC（ETag / If-Match）

- テストケース単体応答に `ETag: W/"<version>"`。
- PATCH / accept-fingerprint は `If-Match` 必須。正規表現 `^(W/)?"(\d+)"$`。欠落/不一致形式 → `428 PRECONDITION_REQUIRED`。
- 判定順: 404 → (PATCH) 遷移不正 422 → no-op なら 200（**OCC 判定なし**）→ UPDATE affected=0 → 409 OCC_CONFLICT。

#### 1.1.9 レート制限

| 対象 | キー | 既定 | 超過時 |
|---|---|---|---|
| ログイン（API `/auth/login` と UI `/login`） | `login:${email}:${ip}`（ip = `cf-connecting-ip` ヘッダ、無ければ `'local'`） | 15 分窓・5 回 | 429 RATE_LIMITED + `Retry-After`（秒、ceil） |
| sync（start/chunk/commit） | `sync:${apiTokenId}` | 60 秒窓・120 回 | 同上 |

- 固定窓・プロセス（isolate）内メモリ。バケットは削除されない。
- ログインは**失敗時のみ消費**（事前チェックは consume:false）。成功では消費しない。
- sync のレート制限は resolveProject より前 → CROSS_TENANT になる要求も枠を消費。
- `GET /sync/status` はレート制限対象外。

### 1.2 エンドポイント一覧（/api/v1、全 37）

凡例: Auth = none / S(session) / T(token) / S|T。CSRF = S のときの状態変更で必須。

| # | Method | Path | Auth | Role | 成功 | 主なエラー |
|---|---|---|---|---|---|---|
| E01 | POST | /api/v1/setup | none | - | 201 | 409 SETUP_ALREADY_COMPLETE, 422 |
| E02 | POST | /api/v1/auth/login | none | - | 200 + Set-Cookie | 401, 422, 429 |
| E03 | POST | /api/v1/auth/logout | S | any | 204 | 401, 403(csrf) |
| E04 | GET | /api/v1/auth/me | S | any | 200 | 401 |
| E05 | PATCH | /api/v1/auth/password | S | any | 200 | 401, 403, 422 |
| E06 | GET | /api/v1/users | S | admin | 200 | 401, 403 |
| E07 | POST | /api/v1/users | S | admin | 201 | 422(重複含む) |
| E08 | GET | /api/v1/users/:id | S | admin | 200 | 404 |
| E09 | PATCH | /api/v1/users/:id | S | admin | 200 | 404, 422(last admin) |
| E10 | POST | /api/v1/users/:id/reset-password | S | admin | 200 | 404, 422 |
| E11 | GET | /api/v1/projects | S | viewer | 200 | 401 |
| E12 | POST | /api/v1/projects | S | admin | 201 | 422 |
| E13 | PATCH | /api/v1/projects/:pid | S | admin | 200 | 404, 422 |
| E14 | POST | /api/v1/projects/:pid/tokens | S | admin | 201 | 404, 422 |
| E15 | GET | /api/v1/projects/:pid/tokens | S | admin | 200 | 404 |
| E16 | DELETE | /api/v1/projects/:pid/tokens/:id | S | admin | 200 | 404 |
| E17 | GET | /api/v1/projects/:pid/testcases | S|T | viewer | 200 | 403 CROSS_TENANT, 404, 422 |
| E18 | POST | /api/v1/projects/:pid/testcases | S | editor | 201 + ETag | 422 |
| E19 | GET | /api/v1/projects/:pid/testcases/:id | S|T | viewer | 200 + ETag（gherkin は text/plain） | 404 |
| E20 | GET | /api/v1/projects/:pid/testcases/:id/history | S|T | viewer | 200 | 404 |
| E21 | PATCH | /api/v1/projects/:pid/testcases/:id | S | editor | 200 + ETag | 404, 409, 422, 428 |
| E22 | DELETE | /api/v1/projects/:pid/testcases/:id | S | editor | 200 + ETag | 404 |
| E23 | POST | /api/v1/projects/:pid/testcases/bulk | S | editor | 200 | 422 |
| E24 | POST | /api/v1/projects/:pid/testcases/:id/accept-fingerprint | S | editor | 200 + ETag | 404, 409, 422 NO_DRIFT, 428 |
| E25 | GET | /api/v1/projects/:pid/testcases/:id/identities | S|T | viewer | 200 | 404 |
| E26 | GET | /api/v1/projects/:pid/testcases/:id/observations | S|T | viewer | 200 | 404 |
| E27 | GET | /api/v1/projects/:pid/testcases/:id/diff | S|T | viewer | 200 | 404 |
| E28 | POST | /api/v1/projects/:pid/sync/start | T | - | 201 | 403, 409, 422, 429 |
| E29 | POST | /api/v1/projects/:pid/sync/:token/chunk | T | - | 200 | 403, 410, 422, 429 |
| E30 | POST | /api/v1/projects/:pid/sync/:token/commit | T | - | 200 / 202 | 403, 410, 429 |
| E31 | GET | /api/v1/projects/:pid/sync/status | S|T | viewer | 200 | 403, 404 |

**実ルート数は 31**（`src/http/api/*.ts` の route 定義を数えた値）。E19 の `?format=gherkin` は同一ルートの変種として数えない。
未実装（404 になる）: `POST /api/v1/auth/password-reset-request`（S-03/S-04 相当）、ユーザー無効化 API、re-adopt API。

#### E01 POST /api/v1/setup

- Request: `{organization_name: name(1..100), admin_email: email, admin_password: 8..128, admin_display_name: name}`
- 既に org が 1 件でも存在 → `409 SETUP_ALREADY_COMPLETE`。
- 201: `{"organization":{"id","name","created_at"},"user":{"id","email","display_name","role":"admin","created_at"}}`
- セッションは発行しない（ログインは別途）。
- 同時実行ガードなし（2 org 生成可能、§7）。

#### E02 POST /api/v1/auth/login

- Request: `{email: emailSchema, password: string 1..128}`
- 429 判定（事前、消費なし）→ ユーザー検索（**全 org 横断・email 完全一致・LIMIT 1**）→ PBKDF2 検証（未存在ユーザーでもダミー導出で時間均等化）。
- 失敗: レート消費 + `console.warn({"event":"auth_failure",email,ip,at})` + `401 UNAUTHORIZED "invalid email or password"`。
- 成功: needsRehash なら再ハッシュ保存、`last_login_at=now`、新セッション行（`expires_at = now + SESSION_TTL_MS`）。
- 200: `{"user":{"id","email","display_name","role"}}` + `Set-Cookie: session=<keyId>.<sid>.<sig>` と `csrf=<token>`（どちらも `{httpOnly:true, secure:true, sameSite:'Lax', path:'/'}`、**Max-Age/Expires なし**＝ブラウザセッション Cookie。サーバ側有効期限は DB の expires_at）。

#### E03 POST /api/v1/auth/logout

- 204、ボディ無し。セッション行 DELETE、`session` と `csrf` Cookie 削除。

#### E04 GET /api/v1/auth/me

- 200: `{"id","email","display_name","role","organization_id"}`（ラップ無し）。

#### E05 PATCH /api/v1/auth/password

- Request: `{current_password: string min1 (max 無し), new_password: 8..128}`
- 現パスワード不一致 → `401 UNAUTHORIZED "invalid current password"`（レート制限なし）。
- 200: `{"message":"password_changed"}`。当該ユーザーの**現セッション以外**を全削除。

#### E06–E10 Users（admin・session のみ）

- toUserJson = `{id,email,display_name,role,created_at,updated_at,last_login_at}`
- E06: `{"items":[toUserJson...]}`（同一 org のみ）。
- E07 Request: `{email, password, display_name, role}` → 201 toUserJson。重複 → `422 VALIDATION_FAILED "email already exists"`, details `[{"path":"email","msg":"already exists"}]`。
- E08: 他 org / 不存在 → 404。
- E09 Request: `{role?, display_name?}`。role 変更はガード付き原子 UPDATE。最終 admin 降格 → `422 VALIDATION_FAILED "cannot demote the last admin"`。role 変更時は対象ユーザーの全セッション削除。updated_at は常に更新。200 toUserJson。
- E10 Request: `{new_password}` → 200 `{"message":"password_reset"}`。対象の全セッション削除（自分自身でも）。

#### E11–E13 Projects

- E11: `{"items":[{id,name,repo_url,testcase_count,created_at,updated_at}]}`。testcase_count = 非 archived 件数。並び created_at 昇順。
- E12 Request: `{name, repo_url?}` → 201 `{id,name,repo_url,created_at,updated_at}`（testcase_count 無し）。名前重複は許容（一意制約なし）。
- E13 Request: `{name?, repo_url?: string|null}` → 200 同形。他 org → 404。

#### E14–E16 Tokens（admin・session のみ、Bearer は 403）

- E14 Request: `{name}` → 201 `{"id","name","token":"tms_<b64url32>","created_at"}` + `Cache-Control: no-store`。平文はこの 1 回のみ。
- E15: `{"items":[{id,name,created_at,revoked_at,last_used_at}]}`（失効済み含む）。
- E16: 200 `{"id","name","revoked_at"}`。冪等（2 回目も最初の revoked_at を返す）。不存在 → 404。

#### E17 GET testcases（一覧）

- Query: `status`, `category`, `ownership`, `drift`('true'|'false'), `is_stale`('true'|'false'), `target`(≤512, 部分一致 `LIKE '%x%' ESCAPE '\'`、`\ % _` をエスケープ), `cursor`, `limit`(1..100, 既定 50)。全て AND。不正値 → 422。
- 200: `{"items":[{id,title,target,category,status,ownership,is_stale,drift,version,created_at,updated_at}],"total":<全件 COUNT>,"next_cursor":string|null,"has_more":bool}`
- `updated_at = max(human_updated_at, system_updated_at, created_at)`。is_stale/drift は boolean。

#### E18 POST testcases（作成）

- Request: `title`(1..200), `target?`(≤512), `category`(必須), `given/when/then`(1..10000), `parameters?`(`[{name?≤100, inputs:any, expected:any}]` ≤100KB), `status`(既定 draft), `confidence?`(0..1), `source_ref?`(任意 record), `metadata?`(record ≤10KB)。
- 作成物: ownership=human, mirror_origin=null, fingerprint=null, drift=0, is_stale=0, created_origin='manual', version=1, human_updated_at=now, system_updated_at=null。history `created`（delta `{}`、actor `user:<id>`）を同一 batch で INSERT。
- 201 + `ETag: W/"1"` + full JSON。
- full JSON = 全列（`id,project_id,title,target,category,given,when,then,parameters,status,is_stale,ownership,mirror_origin,drift,fingerprint,version,confidence,source_ref,created_origin,metadata,human_updated_at,system_updated_at,created_at,updated_at`）、JSON 列はパース済み、is_stale/drift は boolean。

#### E19 GET testcases/:id

- 200 full JSON + `ETag: W/"<version>"`。
- `?format=gherkin` → `200 text/plain; charset=utf-8`、ETag 無し（§3.9）。

#### E20 GET history

- Query: cursor, limit。テストケース不存在 → 404。
- 200: `{"items":[{id,test_case_id,actor,action,delta,created_at,actor_display}],"total","next_cursor","has_more"}`、`actor_display = COALESCE(users.display_name, api_tokens.name, actor)`。並び created_at DESC, id DESC。

#### E21 PATCH testcases/:id

- If-Match 必須。Body は作成と同じフィールド全 optional、`target/parameters/confidence/source_ref/metadata` は nullable。
- `source_ref` は受理するが**無視**（人間所有列ではない）。
- 遷移不正 → `422 VALIDATION_FAILED "invalid status transition"`（パッチ全体拒否）。
- 値が変わったフィールドのみ差分とする。差分空 → 200 現行行（version 据え置き、OCC 判定なし）。
- 差分あり → `WHERE version=:expected` で UPDATE、`version=version+1`、`human_updated_at=now`、machine なら human へ遷移。履歴 `updated`（status 以外の差分）と `status_changed`（`{status:{before,after}}`）を順に記録。
- 409 OCC_CONFLICT "version mismatch"。

#### E22 DELETE testcases/:id（archive）

- 既に archived → そのまま 200（書き込み無し）。それ以外 → status=archived, version+1, machine→human, human_updated_at、履歴 status_changed。**409 を返さない**（If-Match 不要）。
- 200 full JSON + ETag。

#### E23 POST bulk

- Request: `{ids: string[1..100] (各 min1), action: 'approve'|'archive'|'restore'}`
- ids 重複除去。不存在 id → errors に `{id, code:"NOT_FOUND", message:"test case not found"}`。
- 200: `{"updated":<number>,"skipped":<number>,"errors":[{id,code,message}]}`（updated/skipped は**件数**）。
- 各更新は `version = row.version + 1`（アプリ側計算・WHERE に version 条件なし＝OCC なし）、history は status_changed（`{status:{before,after}}`）を無条件 INSERT。全文を 1 batch。
- 遷移マトリクスは §3.2。

#### E24 POST accept-fingerprint

- If-Match 必須（428）。404 → drift=false で `422 NO_DRIFT` → OCC 409。
- 新 fingerprint = mirror_origin の最新 committed 観測の fingerprint（無ければ現値）。drift=0, version+1, human_updated_at=now。
- 履歴 `status_changed`、delta `{"drift":{"before":true,"after":false},"fingerprint":{"before":..,"after":..}}`。
- 200: `{"id","fingerprint","drift":false,"version","updated_at"}` + ETag。

#### E25 GET identities

- `{"items":[{id,origin,external_ref,is_stale,last_seen_at,created_at}]}`、created_at, id 昇順、ページングなし。

#### E26 GET observations

- Query: origin?, cursor, limit。committed セッション由来のみ。
- items: `{id,origin,fingerprint,observed:{given,when,then,parameters,source_ref,schema_version},created_at}`（**observed.title は落とす**）+ total/next_cursor/has_more。

#### E27 GET diff

- 200: `{"has_drift":bool,"origin":string|null,"observed_at":number|null,"canonical":{given,when,then,parameters},"latest_observation":{...}|null,"diff":{<field>:{before,after}}|null}`。drift 無し or 観測無し → canonical 以外 null。
- diff は given/when/then（文字列比較）と parameters（jsonDeepEqual: キー順無視・配列順有意）。差がある項目のみ。

### 1.3 同期プロトコル（E28–E31、MUST）

ミドルウェア順: tokenOnly（session → 401）→ syncRateLimit（429）→ resolveProject（403 CROSS_TENANT）→ Zod（422）。

#### E28 POST /sync/start

- Request: `{origin: ^[a-z0-9\-_.]+$ 1..128}`。`Idempotency-Key` ヘッダは無視。
- 1 バッチ: [同 (pid, origin) の `status='active' AND expires_at<=now` を expired に UPDATE, 新 active INSERT]。部分一意索引違反 → `409 DUPLICATE_SYNC_SESSION`。
- 201: `{"sync_token":"syn_<b64url32>","expires_at":<ms>,"server_time":<ms>,"max_chunk_size":500}`。expires_at = now + 10 分。

#### E29 POST /sync/:token/chunk

- Request: `{observations:[1..500]}`。observation = `{external_ref(printable ASCII ≤512), fingerprint(printable ASCII ≤512), category?, observed:{title 1..200, given/when/then 1..10000, parameters?, source_ref?, schema_version 1..32} (≤256KB), confidence?(0..1), source_ref?}`。トップレベル `source_ref` は無視。
- token 不明 / 別プロジェクト / 非 active → `410 SESSION_EXPIRED`。active だが期限切れ → expired に倒して 410。
- それ以外: expires_at を now+10 分へスライド → append。
- append: ref ごとに「committed セッション or 当該 token」由来の最新 fingerprint（origin 単位）と比較し、異なる or 新規 ref のみ observation INSERT（`ON CONFLICT(external_ref,origin,sync_token,fingerprint) DO NOTHING`）。全 ref を sync_seen に INSERT（冪等）。
- 200: `{"accepted":<n>,"received":[{"external_ref","outcome":"inserted"|"duplicate"}]}`。
- 同一プロジェクトのどの API トークンでも、他トークンが開始した sync token を操作可能。

#### E30 POST /sync/:token/commit（ボディ無し）

- committed → 200 保存済み結果（冪等再送）。不明/expired/期限切れ → 410。
- active → expiry スライド → ウィンドウ実行（§3.6）。いずれかの工程の処理件数 ≥ SYNC_COMMIT_WINDOW_LIMIT → `202 {"status":"in_progress","more":true}`（**mappings 無し**）。クライアントは同 token で commit を再送。
- 完了 → finalize → `200 {"status":"completed","staled_count":n,"more":false,"mappings":[{"external_ref","test_case_id","outcome":"created"|"updated"|"unchanged"}]}`。
- mappings 分類: sync_seen の各 ref について staging にある → created、当該 token の観測あり → updated、他 → unchanged。

#### E31 GET /sync/status

- 200: `{"origins":[{"origin","last_committed_at","last_summary":{"created","changed","staled"}}],"current":{"unreviewed","drift","stale"}}`
- origins: origin ごとの最新 committed セッション、origin 昇順。
- current.unreviewed = draft かつ machine 件数、drift/stale = 非 archived の drift=1 / is_stale=1 件数。

#### Doc 差異（同期）

- api-reference.md に sync/status 記載なし（D-01 で追加済みだがリファレンス未反映）。
- docs の擬似コードは 202 応答でも `mappings.extend` するが、実装は 202 に mappings を含めない。最終 200 に全件。
- docs「小規模セットは単一トランザクション」→ 未実装（常にウィンドウ方式）。
- 不明 token は 404 ではなく 410。

---

## 2. UI 画面 S-01..S-21

### 2.0 共通（全画面）

#### 2.0.1 実装状況

| ID | 画面 | URL | 状態 |
|---|---|---|---|
| S-01 | 初期セットアップ | /setup | 実装 |
| S-02 | ログイン | /login | 実装 |
| S-03 | パスワードリセット要求 | - | **未実装**（login-forgot-password はヒント文のみ） |
| S-04 | パスワードリセット実行 | - | **未実装** |
| S-05 | ダッシュボード | - | **未実装**（`/` は /projects へリダイレクト） |
| S-06 | プロジェクト一覧 | /projects | 実装 |
| S-07 | プロジェクト作成 | /projects/new（ダイアログ） | 実装 |
| S-08 | テストケース一覧 | /projects/:pid/testcases | 実装 |
| S-09 | テストケース作成 | /projects/:pid/testcases/new | 実装 |
| S-10 | テストケース詳細 | /projects/:pid/testcases/:id | 実装 |
| S-11 | テストケース編集 | /projects/:pid/testcases/:id/edit | 実装 |
| S-12 | 構造化 Diff | 詳細 `?tab=diff` | 実装 |
| S-13 | Gherkin | 詳細 `?tab=gherkin` | 実装 |
| S-14 | 変更履歴 | 詳細 `?tab=history` | 実装 |
| S-15 | 一括操作確認 | /projects/:pid/testcases/bulk-confirm（ダイアログ） | 実装 |
| S-16 | API トークン一覧 | /projects/:pid/tokens | 実装 |
| S-17 | トークン発行/結果 | /projects/:pid/tokens/new（ダイアログ） | 実装 |
| S-18 | ユーザー一覧 | /admin/users | 実装 |
| S-19 | ユーザー作成・編集 | /admin/users/new, /admin/users/:id/edit | 実装（無効化ボタンは disabled） |
| S-20 | プロフィール | /profile | 実装 |
| S-21 | レポート・エクスポート | - | **未実装**（Gherkin のエクスポートボタンも無し） |

実装 17 / 21、未実装 4（S-03, S-04, S-05, S-21）。追加画面: identities タブ（S 番号なし）、403/404 ページ。

#### 2.0.2 UI ルート全一覧（36）

GET: `/`, `/setup`, `/login`, `/projects`, `/projects/new`, `/projects/:pid/testcases`, `/projects/:pid/testcases/new`, `/projects/:pid/testcases/bulk-confirm`, `/projects/:pid/testcases/:id`, `/projects/:pid/testcases/:id/tabs/:tabName`, `/projects/:pid/testcases/:id/edit`, `/projects/:pid/testcases/:id/status-confirm`, `/projects/:pid/testcases/:id/accept-fingerprint-confirm`, `/projects/:pid/tokens`, `/projects/:pid/tokens/new`, `/projects/:pid/tokens/:id/revoke-confirm`, `/admin/users`, `/admin/users/new`, `/admin/users/:id/edit`, `/profile`
POST: `/setup`, `/login`, `/logout`, `/projects`, `/projects/:pid/testcases`, `/projects/:pid/testcases/bulk-ui`, `/projects/:pid/testcases/:id/edit`, `/projects/:pid/testcases/:id/status`, `/projects/:pid/testcases/:id/accept-fingerprint`, `/projects/:pid/tokens`, `/projects/:pid/tokens/:id/revoke`, `/admin/users/new`, `/admin/users/:id/edit`, `/admin/users/:id/reset-password`, `/profile`
（静的: `/app.css` 等 public/ 配下。Docker healthcheck が `/app.css` を叩く。）

#### 2.0.3 認可・遷移（requirePageAuth）

- 未認証/失効 → `302 /login?flash=session_expired`。
- ロール不足 → **HTML 403 ページ**（status 403、testid `page-403-title`, `page-403-message`）。
- プロジェクト/テストケース不存在・他 org → HTML 404 ページ（`page-404-title`）。
- `ensureCsrfCookie`: `csrf` Cookie があれば再利用、無ければ発行して Set-Cookie。
- フォームは PRG（成功時 `303` + `?flash=<key>`）。検証エラーは `200` で再描画。
- HTMX: `HX-Request` ヘッダ有りで断片（fragment）のみ返す。JS 無効でも全機能がフル遷移で動作（progressive enhancement）。SSR は `disabled` をハードコードしない（JS が付与）。
- CSRF 失敗は **JSON 403**（§1.1.6）。UI の 5xx も JSON エンベロープ。

#### 2.0.4 レイアウト testid

- ヘッダ: `global-header`, `global-header-logo`, `global-nav`, `nav-projects`, `nav-admin-users`（admin のみ）, `user-menu`, `user-menu-toggle`, `user-menu-profile`, `logout-form`, `user-menu-logout`
- プロジェクト文脈: `project-context-header`, `project-context-back`, `project-context-name`, `project-context-nav`, `nav-testcases`, `nav-tokens`（admin）, `nav-settings`（admin、/tokens へリンク）
- その他: `breadcrumb`, `breadcrumb-item-{i}`, `toast`（class `toast-{success|error|warn}`）, `main`, `#dialog-root`
- `<title>` = `<画面タイトル> - TMS`。`<body hx-headers='{"X-CSRF-Token":"<csrf>"}'>`。FORM_ENHANCE_SCRIPT（送信中二重送信防止等）を同梱。

#### 2.0.5 flash キーと文言（MUST: 文言一致）

| key | kind | 文言 |
|---|---|---|
| setup_complete | success | セットアップが完了しました。ログインしてください |
| setup_already_complete | error | セットアップは既に完了しています |
| session_expired | warn | セッションが失効しました。再度ログインしてください |
| password_changed | success | パスワードを変更しました。再度ログインしてください（**未使用**） |
| project_created | success | プロジェクトを作成しました |
| testcase_created | success | テストケースを作成しました |
| testcase_updated | success | テストケースを更新しました |
| testcase_ownership_transitioned | warn | 所有権が machine から human に変更されました。以後 Discovery の自動更新は停止します |
| testcase_status_approved | success | テストケースを承認しました |
| testcase_status_reverted | success | テストケースを下書きに戻しました |
| testcase_status_archived | success | テストケースをアーカイブしました |
| testcase_status_restored | success | テストケースを復帰しました |
| testcase_status_invalid | error | この操作は許可されていません |
| occ_conflict | error | 更新が競合しました。最新の内容を確認してください |
| testcase_drift_accepted | success | drift を解消しました |
| testcase_no_drift | warn | このテストケースには drift が発生していません。 |
| token_issued | success | トークンを発行しました |
| user_updated | success | ユーザー情報を更新しました |
| user_last_admin_blocked | error | 最後の管理者の権限を変更することはできません |
| profile_password_changed | success | パスワードを変更しました。他の端末では再ログインが必要です |

動的 flash（クエリから組み立て。**クエリ値をそのまま表示＝内容偽装可能**、§7）:
- `bulk_result&action&updated&skipped&errors`: errors>0 → warn `{u}件を{label}しました（{e}件でエラー発生）`; skipped>0 → success `{u}件を{label}しました（{s}件はスキップ）`; 他 → success `{u}件のテストケースを{label}しました`。label: approve=承認, archive=アーカイブ, restore=復帰。
- `token_revoked&name` → success `トークン「{name}」を失効しました`
- `user_created&name` → success `ユーザー「{name}」を追加しました`
- `user_role_changed&name&role` → success `{name} のロールを {role} に変更しました`（role は表示ラベル）
- `user_password_reset&name` → success `{name} のパスワードをリセットしました`
- 未知キー → トースト無し。

### 2.1 `/`（ルート）

- org 無し → 302 `/setup`。未ログイン → 302 `/login`。ログイン済み → 302 `/projects`。

### 2.2 S-01 初期セットアップ `/setup`

- GET: org 既存 → 302 `/login`。
- POST: org 既存 → 303 `/login?flash=setup_already_complete`。organization_name / admin_email / admin_display_name を **trim**。パスワード確認不一致等の検証エラー → 200 再描画。成功 → 303 `/login?flash=setup_complete`（自動ログインしない）。
- フィールド: organization_name, admin_email, admin_password, admin_password_confirm, admin_display_name, `_csrf`。
- testid: `setup-title`, `setup-form`, `setup-org-name`, `setup-org-name-error`, `setup-admin-email`, `setup-admin-email-error`, `setup-admin-password`, `setup-admin-password-error`, `setup-admin-password-confirm`, `setup-admin-password-confirm-error`, `setup-admin-display-name`, `setup-admin-display-name-error`, `setup-submit`
- 文言: 有効なメールアドレスを入力してください / パスワードを入力してください / パスワードは8文字以上で入力してください / 確認用パスワードを入力してください / パスワードが一致しません / 表示名を入力してください / 表示名は100文字以内で入力してください。

### 2.3 S-02 ログイン `/login`

- GET: org 無し → 302 `/setup`。ログイン済み → 302 `/projects`。flash 表示（setup_complete / session_expired 等）。
- POST: email を trim。失敗 → 200 再描画 + `login-error`「メールアドレスまたはパスワードが正しくありません」。429 → 200 再描画「ログイン試行回数の上限に達しました。しばらくしてから再度お試しください」。成功 → 303 `/projects` + Set-Cookie(session, csrf)。
- レート制限キーは API と共通（`login:${email}:${ip}`）。
- testid: `login-logo`, `login-title`, `login-error`, `login-form`, `login-email`, `login-email-error`, `login-password`, `login-password-error`, `login-forgot-password`（ヒント文のみ、リンク先なし）, `login-submit`
- POST `/logout`（CSRF 必須）→ セッション削除・Cookie 削除 → 303 `/login`。

### 2.4 S-06 プロジェクト一覧 `/projects`（viewer+）

- testid: `page-title`, `project-create-button`（admin のみ）, `project-empty-state`, `project-empty-create`, `project-table`, `project-table-header-name`, `project-table-header-repo`, `project-table-header-count`, `project-row-{id}`, `project-name-{id}`, `project-repo-{id}`（空は `—`）, `project-testcase-count-{id}`（非 archived 件数）

### 2.5 S-07 プロジェクト作成 `/projects/new`（admin）

- GET: HX-Request → ダイアログ断片のみ。非 HX → 一覧ページ + ダイアログ開状態。
- POST `/projects`: name・repo_url を trim。エラー文言: `プロジェクト名を入力してください` / `プロジェクト名が長すぎます` / `有効な URL を入力してください`。成功 → 303 `/projects?flash=project_created`。名前重複エラーは**存在しない**（Doc 差異）。
- testid: `dialog-overlay`, `project-create-dialog`, `project-create-dialog-title`, `project-create-dialog-close`, `project-create-form`, `project-name-input`, `project-name-label`, `project-name-error`, `project-repo-input`, `project-repo-label`, `project-repo-error`, `project-repo-hint`, `project-create-cancel`, `project-create-submit`

### 2.6 S-08 テストケース一覧 `/projects/:pid/testcases`（viewer+）

- ページサイズ既定 20、`?limit` 1..100 受理。フィルタ: status, category, ownership, drift, is_stale, target, cursor。**不正値は無視**（API と違い 422 にしない）。
- HX-Request → `#testcase-list-section` 断片のみ。
- testid（ヘッダ）: `link-back-to-project`, `project-name`, `btn-create-testcase`（editor+）, `testcase-list-section`
- 同期サマリー（origins が 1 件以上のときのみ）: `sync-summary`, `sync-last-time-{origin}`, `sync-new-count`（Σ last_summary.created、リンク先は status=draft&ownership=machine）, `sync-drift-count`, `sync-stale-count`
- フィルタ: `filter-form`, `filter-status`, `filter-category`, `filter-ownership`, `filter-drift`, `filter-stale`（name=`is_stale`）, `filter-target`, `btn-apply-filters`, `btn-clear-filters`
- `testcase-count`（total）
- 一括バー（editor+ かつ非空）: `bulk-bar`, `checkbox-select-all`, `selected-count`, `btn-bulk-action`, `bulk-action-approve`, `bulk-action-archive`, `bulk-action-restore`
- 空状態: フィルタ有り → `empty-state-filtered`、無し → `empty-state` + `empty-state-create`
- テーブル: `testcase-table`, `th-title`, `th-target`, `th-category`, `th-status`, `th-updated`
- 行: `testcase-row-{id}`, `checkbox-row-{id}`, `cell-title-{id}`, `cell-target-{id}`, `cell-category-{id}`（正常/異常/境界/エラー）, `cell-status-{id}`, `cell-ownership-{id}`（machine=👻 / human=👤）, `badge-drift-{id}`, `badge-stale-{id}`, `cell-updated-{id}`（相対時刻）
- ページング: `pagination`, `link-back-to-top`, `btn-next-page`（次ページ無しは `aria-disabled` の span）

### 2.7 S-15 一括操作確認

- GET `/projects/:pid/testcases/bulk-confirm?action=<a>&ids[]=<id>...`（editor+）。不正入力 → HX なら 204、非 HX なら 303（一覧へ）。
- testid: `bulk-confirm-dialog`, `bulk-confirm-title`, `bulk-confirm-count`, `bulk-confirm-action-name`, `bulk-confirm-warning-ownership`, `bulk-confirm-warning-auto-update`, `bulk-confirm-warning-archive`, `bulk-confirm-warning-restore`, `bulk-confirm-form`, `bulk-confirm-cancel`, `bulk-confirm-execute`
- POST `/projects/:pid/testcases/bulk-ui` → Storage.bulkAction → 303 `/projects/:pid/testcases?flash=bulk_result&action=&updated=&skipped=&errors=`。

### 2.8 S-09 テストケース作成 `/projects/:pid/testcases/new`（editor+）

- POST `/projects/:pid/testcases`: 成功 → 303 `/projects/:pid/testcases/:id?flash=testcase_created`。検証エラー → 200 再描画。
- フィールド: title, target, category, given, when, then, `param_name[]`, `param_inputs[]`（JSON 必須）, `param_expected[]`（非空必須、**文字列として保存**）, `tags[]`（metadata.tags に格納）, hidden `status=draft`, `_csrf`。
- testid（作成は接頭辞なし、編集は `edit-`）: `page-title`, `form-error`, `testcase-create-form`, `input-title`, `error-title`, `input-target`, `hint-target`, `error-target`, `select-category`, `error-category`, `textarea-given`, `textarea-when`, `textarea-then`, `error-given`, `error-when`, `error-then`, `section-parameters`, `param-row-{i}`, `param-name-{i}`, `param-inputs-{i}`, `param-expected-{i}`, `error-param-inputs-{i}`, `error-param-expected-{i}`, `btn-param-remove-{i}`, `btn-param-add`, `section-metadata`, `tag-{value}`, `input-tags`, `btn-tag-add`, `btn-cancel`, `btn-create`
- `btn-save-draft` は**描画されない**（Doc 差異）。

### 2.9 S-10 テストケース詳細 `/projects/:pid/testcases/:id`（viewer+）

- `?tab=basic-info|gherkin|diff|history|identities`（既定 basic-info）。タブ断片: GET `/projects/:pid/testcases/:id/tabs/:tabName`。
- ヘッダ: `link-back-to-list`, `testcase-title`, `status-select-form`, `select-status`（viewer は span バッジ）, `display-ownership`, `badge-drift`, `badge-stale`（mirror_origin を表示）, `btn-edit`, `btn-archive`, `btn-restore`
- タブ: `tab-bar`, `tab-basic-info`, `tab-gherkin`, `tab-diff`, `tab-history`, `tab-identities`, `tab-panel`（Doc は `tab-basic` / `tab-identity` → 差異）
- 基本情報: `testcase-basic-info`, `display-target`, `display-category`, `display-given`, `display-when`, `display-then`, `display-parameters`, `param-display-row-{i}`, `display-metadata`, `display-tag-{t}`, `display-origin`（created_origin）, `display-confidence`, `display-source-ref`, `display-created-at`, `display-updated-at`, `display-version`
- ステータス変更: GET `status-confirm?to=<status>` → ダイアログ `dialog-confirm-approve` / `dialog-confirm-revert` / `dialog-confirm-archive` / `dialog-confirm-restore`、`status-confirm-form`, `btn-dialog-cancel`, `btn-dialog-confirm`。POST `/status`（`to`, `version`）→ 303 `?flash=testcase_status_{approved|reverted|archived|restored}` / `occ_conflict` / `testcase_status_invalid`。
- 不存在 → 404 HTML（`page-404-title`）。

### 2.10 S-11 編集 `/projects/:pid/testcases/:id/edit`（editor+）

- machine 所有かつ `?confirmed=1` 無し → 警告ゲート: `dialog-machine-warning`, `machine-warning-text`, `machine-warning-btn-cancel`, `machine-warning-btn-continue`（`?confirmed=1` 付き遷移）。
- フォーム: `testcase-edit-mode`, `edit-form-error`, `occ-conflict-banner`（「他のユーザーが先に更新しました。最新の内容を確認してください。」）, `btn-reload-latest`, `testcase-edit-form`, `edit-display-version`, `edit-` 接頭辞の各フィールド testid、`edit-btn-cancel`, `edit-btn-save`。hidden `version`。
- POST `/edit`: 競合 → 200 再描画 + バナー。成功 → 303 詳細 `?flash=testcase_updated` または（machine→human 遷移時）`testcase_ownership_transitioned`。no-op でも 303 `testcase_updated`。
- **ロッシー往復**（§7 B-08）。

### 2.11 S-12 構造化 Diff（tab=diff）

- drift 無し: `diff-tab-content`, `diff-no-drift`, `canonical-given`, `canonical-when`, `canonical-then`, `canonical-parameters`
- drift 有り: `diff-header`, `diff-origin`, `diff-observed-at`, `diff-section-{field}`, `diff-line-removed`, `diff-line-added`, `diff-no-change`, `btn-accept-fingerprint`（editor+）
- 確認: GET `accept-fingerprint-confirm` → `dialog-confirm-accept-fp`, `accept-fingerprint-confirm-form`。POST `/accept-fingerprint`（version）→ 303 `?tab=diff&flash=testcase_drift_accepted|testcase_no_drift|occ_conflict`。

### 2.12 S-13 Gherkin（tab=gherkin）

- `gherkin-tab-content`, `gherkin-content`（`data-raw` = テキストの JSON 文字列）, `gherkin-feature`, `gherkin-scenario` または `gherkin-scenario-outline`, `gherkin-given`, `gherkin-when`, `gherkin-then`, `gherkin-examples`, `btn-copy-gherkin`（コピー結果「コピーしました ✓」/「コピーに失敗しました」）。
- エクスポートボタン無し（S-21 未実装）。DOM の Examples 表は name/inputs/expected 列、コピー用テキストは inputs キー展開（不一致、§7）。

### 2.13 S-14 変更履歴（tab=history、20 件/ページ）

- `history-tab-content`, `history-empty`, `history-list`, `history-entry`, `history-datetime`, `history-actor-icon`（token=🤖 / user=👤）, `history-actor`（token は `token:<name>`）, `history-action`, `history-initial-import`（imported）, `history-delta`, `history-delta-field`, `history-delta-before`, `history-delta-after`, `btn-load-more-history`, `history-loading`

### 2.14 Identities タブ（tab=identities）

- `identity-tab-content`, `identity-empty`, `identity-table`, `identity-row-{id}`, `identity-origin-{id}`, `identity-ref-{id}`, `identity-stale-{id}`, `identity-last-seen-{id}`

### 2.15 S-16 API トークン一覧 `/projects/:pid/tokens`（admin）

- `token-list-title`, `token-issue-button`, `token-list-empty`, `token-table`, `token-row-{id}`, `token-name-{id}`, `token-created-at-{id}`, `token-last-used-{id}`（未使用は `未使用`）, `token-status-{id}`（有効 / 失効済み）, `token-actions-{id}`, `token-revoke-button-{id}`, `token-list-note`
- 失効: GET `/tokens/:id/revoke-confirm` → `token-revoke-confirm-dialog`, `token-revoke-confirm-message`（トークン「{name}」を失効させますか？失効後は即座に認証が拒否されます）, `token-revoke-confirm-form`, `token-revoke-confirm-cancel`, `token-revoke-confirm-execute`。POST `/tokens/:id/revoke` → 303 `/projects/:pid/tokens?flash=token_revoked&name=<name>`。

### 2.16 S-17 トークン発行（admin）

- GET `/tokens/new`: `token-issue-dialog`, `token-issue-title`, `token-issue-dialog-close`, `token-issue-form`, `token-issue-name-input`, `token-issue-name-error`, `token-issue-cancel`, `token-issue-submit`
- POST `/tokens`: **リダイレクトせず結果を直接描画**（`Cache-Control: no-store`）: `token-result-dialog`, `token-result-title`, `token-result-warning`, `token-result-plaintext`, `token-result-copy`, `token-result-name`, `token-result-project`, `token-result-close`（`?flash=token_issued` へのリンク）。
- Doc 差異: 128 文字制限・名前重複 422 は無い（name は 1..100、重複可）。

### 2.17 S-18 ユーザー一覧 `/admin/users`（admin）

- `user-list-title`, `user-add-button`, `user-list-empty`, `user-table`, `user-row-{id}`, `user-display-name-{id}`, `user-row-current`（自分の行）, `user-email-{id}`, `user-role-{id}`（管理者/編集者/閲覧者）, `user-last-login-{id}`

### 2.18 S-19 ユーザー作成・編集（admin）

- 作成 GET/POST `/admin/users/new`: `user-create-dialog`, `user-dialog-title`, `user-create-dialog-close`, `user-create-form`, `user-email-input`, `user-email-error`, `user-display-name-input`, `user-display-name-error`, `user-role-select`（既定 editor）, `user-password-input`, `user-password-error`, `user-dialog-cancel`, `user-dialog-submit-create`。重複 → `このメールアドレスは既に使用されています`。成功 → 303 `/admin/users?flash=user_created&name=`。
- 編集 GET/POST `/admin/users/:id/edit`: `user-edit-dialog`, `user-edit-dialog-close`, `user-edit-form`, `user-email-readonly`, `user-role-select`（自分自身は disabled）, `user-role-change-warning`, `user-dialog-submit-edit`, `user-password-reset-disclosure`, `user-password-reset-button`, `user-reset-password-form`, `user-reset-password-input`, `user-reset-password-error`, `user-reset-password-cancel`, `user-reset-password-submit`, `user-disable-button`（disabled・未実装）
- 編集 POST 結果: 最終 admin → 303 `/admin/users/:id/edit?flash=user_last_admin_blocked`；role 変更 → 303 `/admin/users?flash=user_role_changed&name=&role=`；その他 → `?flash=user_updated`。
- POST `/admin/users/:id/reset-password` → 303 `/admin/users/:id/edit?flash=user_password_reset&name=`。対象の全セッション削除。

### 2.19 S-20 プロフィール `/profile`（全ロール）

- `profile-title`, `profile-display-name`, `profile-email`, `profile-role`, `password-change-heading`, `password-change-form`, `password-current-input`, `password-current-error`, `password-new-input`, `password-new-error`, `password-policy-length`, `password-confirm-input`, `password-confirm-error`, `password-change-submit`
- POST `/profile`: サーバは password_confirm を**検証しない**（クライアントのみ）。成功 → 303 `/profile?flash=profile_password_changed`、他セッション削除。現パスワード検証にレート制限なし。

---

## 3. ビジネスルール

### 3.1 状態機械（status × ownership）

- status: `draft` / `approved` / `archived`。ownership: `machine` / `human`。直交フラグ: `is_stale`, `drift`。
- DB 不変条件 `ck_tc_status_ownership`: `status='draft' OR ownership='human'`（approved/archived + machine は到達不能）。
- `canTransition(from,to)`: draft→approved|archived、approved→draft|archived、archived→draft のみ。同値（from=to）は許可（no-op）。archived→approved は不可。
- ownership machine→human は不可逆。トリガ: 値が実際に変わる人間所有列 PATCH、archive（DELETE/bulk archive）、bulk approve の machine 行。re-adopt（human→machine）は未実装（MVP 後）。
- 人間所有列（HUMAN_FIELDS）: title, target, category, given, when, then, parameters, status, confidence, metadata。`source_ref` は含まない（PATCH で無視）。
- システム可変列: is_stale, drift, fingerprint, mirror_origin, system_updated_at（version を上げない）。

### 3.2 一括操作マトリクス（applyBulkAction）

| action \ 現 status | draft | approved | archived |
|---|---|---|---|
| approve | → approved（machine なら human 化） | skip | error `VALIDATION_FAILED "cannot approve an archived test case"` |
| archive | → archived（machine→human） | → archived | skip |
| restore | skip | skip | → draft |

- 存在しない id → error `NOT_FOUND "test case not found"`。重複 id は 1 回扱い。最大 100。
- version はアプリ計算 `row.version+1`、OCC なし。history は status_changed `{status:{before,after}}`。

### 3.3 drift / stale

- drift: `ownership=human` かつ非 archived、`mirror_origin=O`、`fingerprint IS NOT NULL`、`fingerprint != latest(O)` のとき commit 工程 6 で drift=1（既に 1 なら触らない）。drift の解除は accept-fingerprint のみ（観測指紋が canonical に戻っても commit は drift を 0 に戻さない）。
- `fingerprint=null`（手動作成）は drift 判定対象外。
- canonical.is_stale（工程 7 rollup、プロジェクト全体、status NOT IN (approved, archived)）: `NOT EXISTS(live かつ非 stale identity) AND EXISTS(live identity)`。live = `last_seen_at > now - IDENTITY_TTL_MS`（厳密 >）。差分がある行のみ UPDATE。
- approved/archived は rollup で変更されない（approved になった時点の is_stale 値が凍結される）。
- identity.is_stale: 今回 seen → 0、今回未出現（last_seen_sync_token IS NOT NULL かつ != T）→ 1。

### 3.4 fingerprint accept

- §1 E24。新指紋は mirror_origin の最新 committed 観測（無ければ現 fingerprint のまま drift だけ 0）。履歴 action は `status_changed`（status キーを含まない delta）。

### 3.5 Gherkin 生成

```
Feature: <target が非空白なら target、さもなくば title>

  Scenario: <title>            ← parameters が 1 行以上なら "Scenario Outline:"
    Given <given>
    When <when>
    Then <then>

    Examples:                  ← Outline のときのみ（直前に空行）
      | name | <inputs キー...> | expected |
      | ...  | ...              | ...      |
```

- 列: いずれかの行に name があれば `name` 列、inputs がオブジェクトなら全行のキー和集合（出現順）、そうでなければ inputs 生 JSON 1 列、最後に `expected`。
- セル: 文字列は生値、その他は JSON。East-Asian 表示幅でパディング。
- 改行コード `\n`、末尾改行の有無は現行実装に合わせる（ゴールデンテストで固定すること）。

### 3.6 同期 commit パイプライン（MUST: 意味論互換）

入力: token T、project P、origin O、apiTokenId、now、windowLimit = SYNC_COMMIT_WINDOW_LIMIT（既定 500）。

| 工程 | 内容 | ウィンドウ |
|---|---|---|
| 0 | T の観測 ref のうち identity(P,O,ref) が無いものに staging(T, ref, uuid) を INSERT（ON CONFLICT DO NOTHING） | なし |
| 1a | staging から canonical INSERT: title/given/when/then = `''`、status=draft、ownership=machine、mirror_origin=created_origin=O、category = 最新観測 category ?? `normal`、version=1 | なし |
| 1b | history `imported`、delta `{}`、actor `token:<apiTokenId>`（部分一意索引 + DO NOTHING で 1 件保証） | なし |
| 2 | identity INSERT(P, O, ref, test_case_id) | なし |
| backfill | observation.test_case_id を identity から埋める | - |
| 3 | sync_seen の ref の identity: last_seen_sync_token=T, last_seen_at=now, is_stale=0（`last_seen_sync_token IS NOT T OR is_stale!=0` の行のみ） | windowLimit |
| 4 | 未出現 identity: is_stale=1（`last_seen_sync_token IS NOT NULL AND != T AND is_stale=0`） | windowLimit |
| 5 | ミラー: machine・非 archived・mirror_origin=O で fingerprint IS NOT latest の行に title/given/when/then/parameters/fingerprint/confidence/source_ref(observed.source_ref)/system_updated_at を書く。**category はミラーしない**。version 不変 | windowLimit |
| 6 | drift=1（§3.3） | windowLimit |
| 7 | is_stale rollup（§3.3） | windowLimit |
| 8 | finalize（§下記） | - |

- latest(ref, O) は「committed セッション OR token=T」由来の観測のみ（committed-JOIN フェンス）。
- 3–7 は 1 バッチ。各工程は自己除外述語（更新後は再ヒットしない WHERE）を持ち、再送で収束（冪等）。いずれかの件数 ≥ windowLimit なら `more=true` → 202。
- finalize: 単一 UPDATE で status=committed, committed_at=now, created_count=staging 行数, changed_count=T の観測の DISTINCT external_ref 数（**新規 ref を含む**）, staled_count=(P,O) の identity で last_seen_sync_token != T の数（**累積**。以前から stale の行も数える）。既 committed なら保存値を返す。
- 1a で title が空文字の canonical が一旦作られ、工程 5 で埋まる（同一 commit 内）。
- chunk ゼロで commit → O の全 identity が stale になる（仕様として保持）。

### 3.7 履歴（history delta）

- PATCH: `updated`（status 以外の変更 `{field:{before,after}}`）→ `status_changed`（`{status:{before,after}}`）の順に、それぞれ差分があるときのみ。両方とも INSERT は `WHERE (SELECT changes())>0` ガード付き（OCC 失敗時は書かない）。
- 作成: `created` `{}`。import: `imported` `{}`（1 テストケース 1 件、DB 部分一意索引）。archive / status 変更 / accept-fp: `status_changed`。
- actor: `user:<userId>` / `token:<apiTokenId>`。追記専用、パージなし。

### 3.8 カーソル

§1.1.7。UI 一覧・履歴も同一形式。

### 3.9 RBAC マトリクス

| 操作 | viewer | editor | admin | API token |
|---|---|---|---|---|
| プロジェクト一覧/閲覧 | ○ | ○ | ○ | ×（/projects は session のみ） |
| プロジェクト作成・更新 | × | × | ○ | × |
| テストケース閲覧（一覧/詳細/履歴/identities/observations/diff/gherkin） | ○ | ○ | ○ | ○（自プロジェクトのみ） |
| テストケース作成/編集/ステータス/archive/bulk/accept-fp | × | ○ | ○ | × |
| sync start/chunk/commit | × | × | × | ○ |
| sync status | ○ | ○ | ○ | ○ |
| トークン発行/一覧/失効 | × | × | ○ | × |
| ユーザー管理 | × | × | ○ | × |
| 自分のパスワード変更・me・logout | ○ | ○ | ○ | × |

### 3.10 最終 admin ガード

- `setUserRoleGuarded`: `UPDATE users SET role=:new WHERE id=:id AND (:new='admin' OR role!='admin' OR (SELECT count(*) FROM users WHERE org=:org AND role='admin')>1)` → 再 SELECT で ok/blocked 判定。原子的。
- UI は自分自身の role select を disabled。API は自分自身の降格も許す（他 admin がいれば）。

### 3.11 setup-once

- organizations が 1 行でもあれば setup 不可（API 409 / UI リダイレクト）。単一 org 前提。

### 3.12 パスワードポリシー / PHC

- 長さ 8..128（文字数）。複雑性要件なし。ログイン入力は 1..128。
- PHC: `$pbkdf2-sha256$i=<iterations>$<salt: base64 標準・パディング無し>$<hash: base64 標準・パディング無し>`、salt 16 バイト、hash 32 バイト、既定 600000。
- needsRehash: 保存 i < 設定 i → ログイン成功時に再ハッシュ（下げる方向には再ハッシュしない）。
- 比較は定数時間。null / 壊れた PHC でもダミー導出。
- password_hash が null のユーザーはログイン不可（外部 IdP 想定、未実装）。

### 3.13 セッション Cookie

- 値 `<keyId>.<sessionId>.<base64url(HMAC-SHA256(secret[keyId], sessionId))>`。sessionId = 32 バイト乱数 base64url。
- 検証: keyId が SESSION_SIGNING_KEYS に存在（`Object.hasOwn`）→ HMAC 一致 → DB 行 → 未失効。発行は SESSION_ACTIVE_KEY_ID で署名。旧鍵は検証のみ（ローテーション）。
- DB の sessions.id は**生の sessionId**（署名なし）。
- ログインごとに新セッション。失効: ログアウト、期限、パスワード変更（他セッション）、パスワードリセット（全）、role 変更（全）。

### 3.14 API トークン

- 平文 `tms_` + base64url(32 バイト)。保存は SHA-256 小文字 hex（ソルトなし）。認証述語 `token_hash=? AND revoked_at IS NULL`。
- トークンは 1 プロジェクトに束縛。ロールなし。`:pid` 不一致 → 403 CROSS_TENANT。
- sync token（`syn_...`）は開始した API トークンに束縛されない（同プロジェクトの別トークンで継続可）。

### 3.15 テナントスコープ

- user: `resolveProject` が org 一致を確認、他 org のプロジェクトは 404（存在隠蔽）。
- token: project_id 一致必須、不一致 403。
- Storage の getTestCase / listApiTokens は pid のみで絞る（org 検証は resolveProject 依存）→ 新実装でも「pid は必ず事前に org 検証済み」を守ること。
- ログインは全 org 横断で email 検索（単一 org 前提）。

### 3.16 その他の規則

- 一覧 updated_at = max(human_updated_at, system_updated_at, created_at)。
- projects の testcase_count は archived を除く。
- トークン last_used_at の間引き 60 秒。
- 観測の変化点記録: (ref, origin) 単位で直前 fingerprint と異なる時のみ INSERT。

---

## 4. データモデル

### 4.1 マイグレーション

| ファイル | 内容 |
|---|---|
| 0000 | 全テーブル・索引作成 |
| 0001 | `sync_seen` テーブル + `uq_seen(sync_token, external_ref)`、`ALTER TABLE test_case_observations ADD category text` |
| 0002 | `CREATE UNIQUE INDEX uq_history_imported_per_tc ON test_case_history(test_case_id) WHERE action='imported'` |

- D1: `wrangler d1 migrations apply`（d1_migrations で管理）。Node: 起動ごとに全 SQL を再実行（管理表なし・**非冪等 → 2 回目起動で失敗**、§7 B-01）。
- 新実装は既存 DB（D1 の `d1_migrations` 済み、Node の手動 DB）を**そのまま**読めること。スキーマ変更は 0003 以降で追加のみ。

### 4.2 テーブル定義（時刻は全て INTEGER epoch ms、真偽は INTEGER 0/1、JSON は TEXT）

**organizations**【保持】: id TEXT PK, name TEXT NOT NULL, created_at, updated_at

**users**【保持】: id PK, organization_id FK→organizations, email NOT NULL, password_hash NULL, display_name NOT NULL, role CHECK IN (admin, editor, viewer), last_login_at NULL, created_at, updated_at。UNIQUE `uq_users_org_email(organization_id, email)`（大小区別あり）

**sessions**【揮発】: id PK（生 sessionId）, user_id FK→users, expires_at, created_at。INDEX `ix_sessions_user(user_id)`

**projects**【保持】: id PK, organization_id FK, name NOT NULL（一意制約なし）, repo_url NULL, created_at, updated_at

**test_cases**【保持】: id PK, project_id FK, title, target NULL, category CHECK IN (normal, abnormal, boundary, error_handling), given, when, then, parameters JSON NULL, status DEFAULT 'draft' CHECK, is_stale INT DEFAULT 0, ownership CHECK IN (machine, human), mirror_origin NULL, drift INT DEFAULT 0, fingerprint NULL, version INT DEFAULT 1, confidence REAL NULL, source_ref JSON NULL, created_origin, metadata JSON NULL, human_updated_at NULL, system_updated_at NULL, created_at。CHECK `ck_tc_status_ownership`。INDEX `ix_tc_project_status`, `ix_tc_project_category`, `ix_tc_project_stale`, `ix_tc_project_drift`, `ix_tc_project_created`（各 (project_id, 列)）。`when`/`then` は SQL 予約語に近いので引用必須。

**test_case_identities**【保持】: id PK, test_case_id FK, project_id FK, origin, external_ref, is_stale INT, last_seen_sync_token NULL, last_seen_at NULL, created_at。UNIQUE `uq_identity(project_id, origin, external_ref)`、INDEX `ix_identity_lastseen(project_id, origin, last_seen_sync_token)`、`ix_identity_rollup(test_case_id, is_stale, last_seen_at)`

**test_case_observations**【保持（保持期間付き）】: id PK, test_case_id NULL FK, external_ref, project_id, fingerprint, observed JSON, sync_token, origin, confidence NULL, category NULL（0001 追加、CHECK なし）, created_at。UNIQUE `uq_obs_idem(external_ref, origin, sync_token, fingerprint)`、INDEX `ix_obs_tc_time(test_case_id, created_at)`, `ix_obs_project_token(project_id, sync_token)`, `ix_obs_ref_origin_time(project_id, origin, external_ref, created_at)`

**sync_sessions**【保持（集計・監査）】: token PK, project_id, origin, status DEFAULT 'active' CHECK IN (active, committed, expired), started_at, expires_at, committed_at NULL, created_count NULL, changed_count NULL, staled_count NULL。部分 UNIQUE `uq_active_session(project_id, origin) WHERE status='active'`、INDEX `ix_sync_project_committed(project_id, status, committed_at)`

**sync_staging**【揮発】: sync_token FK, external_ref, new_test_case_id。PK なし、UNIQUE `uq_staging(sync_token, external_ref)`

**sync_seen**【揮発】: sync_token FK, external_ref。UNIQUE `uq_seen(sync_token, external_ref)`

**api_tokens**【保持】: id PK, project_id FK, token_hash UNIQUE `uq_token_hash`, name, last_used_at NULL, created_at, revoked_at NULL（organization_id なし）

**test_case_history**【保持】: id PK, test_case_id FK, actor, action CHECK IN (created, updated, status_changed, imported), delta JSON, created_at。INDEX `ix_history_tc_time(test_case_id, created_at)`、部分 UNIQUE `uq_history_imported_per_tc`

### 4.3 データ移行方針

- 保持: organizations, users（password_hash そのまま）, projects, test_cases, test_case_identities, test_case_observations, sync_sessions（committed の集計値は sync/status が参照）, api_tokens（token_hash そのまま＝既発行トークン継続有効）, test_case_history。
- 揮発（切替時に空でよい）: sessions（ただし保持すれば利用者は再ログイン不要。署名鍵も引き継ぐこと）, sync_staging, sync_seen, active な sync_sessions（切替時は expired に倒してよい）。
- FK は `PRAGMA foreign_keys=ON`（Node）。D1 は既定で FK 有効。

### 4.4 Doc 差異（データモデル）

- data-model.md の TestCase 索引表に `ix_tc_project_created` が無い。sync_seen は「実装専用」と明記済み。
- data-model.md「Storage 全メソッドが orgScope 要求」→ 実際は scope 引数を受けるが pid のみで絞るメソッドあり。
- operations.md「オンプレは Drizzle migrator で適用」→ 実装は全 SQL の素朴再実行（管理表なし）。
- 「TestCaseHistory はパージ対象」→ パージ実装なし。

---

## 5. メンテナンス / Cron

### 5.1 runMaintenance（Workers `scheduled`、cron `0 * * * *`）

順序（MUST）:
1. `purgeObservations`: committed 観測で `created_at < now - OBSERVATION_RETENTION_MS` を削除。ただし (test_case_id, origin) ごとの最新 1 件（ROW_NUMBER）は残す。`rowid IN (SELECT rowid ... LIMIT 500)` を最大 100 反復。
2. `sweepExpiredSyncSessions`: active かつ expires_at <= now を expired に（上限なし UPDATE）。
3. `deleteExpiredUiSessions`: sessions の expires_at <= now を削除、500 件 × 最大 50 反復。
4. `purgeSyncWorkdata`: committed/expired セッションの staging / seen を各 500 行ずつ、0 になるまで最大 50 反復。
5. `countsSnapshot`: 11 テーブル（sync_seen 除く）の件数。
- ログ: 1 行 JSON `{"event":"maintenance_run", ...counts}`（console.log）。
- depsFrom は署名鍵を読まない（cron に SESSION_SIGNING_KEYS 不要）。

### 5.2 maintenance-cli（Node / Docker）

- 同手順 + 最後に `PRAGMA incremental_vacuum`。env: `TMS_DB_PATH`（既定 `./tms.sqlite`）, `OBSERVATION_RETENTION_MS`。失敗時 `{"event":"maintenance_cli_failed",...}` を出力し exitCode=1。
- compose の maintenance サービスが `MAINTENANCE_INTERVAL_SECONDS`（既定 3600）間隔でループ実行。

---

## 6. 設定（環境変数）

| 変数 | 既定 | 読む場所 | 備考 |
|---|---|---|---|
| SESSION_SIGNING_KEYS | 未設定時 `{"dev":"dev-insecure-key"}` + 警告 | fetch（web） | JSON `{keyId: secret}`。値は文字列必須、数値キー ID は throw、空 `{}` は throw |
| SESSION_ACTIVE_KEY_ID | 鍵 1 個ならそのキー | web | 鍵が複数なら必須、存在しない ID は throw |
| SESSION_TTL_MS | 604800000（7 日） | web | wrangler vars にも定義 |
| PBKDF2_ITERATIONS | 600000 | web | |
| LOGIN_RATE_LIMIT_WINDOW_MS / _MAX | 900000 / 5 | web | |
| SYNC_RATE_LIMIT_WINDOW_MS / _MAX | 60000 / 120 | web | |
| OBSERVATION_RETENTION_MS | 7776000000（90 日） | web, cron, cli | |
| IDENTITY_TTL_MS | 7776000000（90 日） | web | rollup live 判定 |
| SYNC_COMMIT_WINDOW_LIMIT | 500 | web | |
| TMS_DB_PATH | `./tms.sqlite` | node, cli | |
| PORT | 8788 | node | |
| MAINTENANCE_INTERVAL_SECONDS | 3600 | compose | |
| TMS_HOST_PORT | （.env.example） | compose | ホスト公開ポート |
| DB（binding） | - | Workers | D1 |
| ASSETS（binding） | - | Workers | ./public |

- `parsePositiveInt`: 非数値・0 以下 → 既定値（エラーにしない）。**非整数（例 1.5）も受理**。
- compose では SESSION_SIGNING_KEYS 必須（`${VAR:?}`）。

---

## 7. 暗黙仕様・落とし穴・既知バグ

### 7.1 移行実装の必須パターン（落とし穴）

- G-01 D1 は 1 文あたり bind 変数 100 個まで。バッチ分割サイズ: OBSERVATION 8 行、SEEN 16、FENCE_REFS 90、STAGING 20、CANONICAL 4、HISTORY 16、IDENTITY 10、ID_LOOKUP 90、WORKDATA_PURGE 500。新 ORM/クエリでも超えないこと。
- G-02 `UPDATE/DELETE ... LIMIT` 禁止（D1 / 標準 SQLite ビルドで不可）。`rowid IN (SELECT rowid ... LIMIT n)` を使う。
- G-03 OCC は `WHERE version=:expected` + SQL 側 `version=version+1`、history INSERT は `INSERT ... SELECT ... WHERE (SELECT changes())>0`（同一 batch 内で直前 UPDATE の成否に連動）。batch は D1 では暗黙トランザクション。
- G-04 committed-JOIN フェンス `ss.status='committed' OR ss.token=:T` をすべての latest 観測参照で使う（他の active/expired セッションの観測を無視）。
- G-05 commit ウィンドウの各工程は自己除外述語を持つこと（無いと無限 202）。
- G-06 `StorageDriver.batch` は各文の affected rows を返す。conflict 判定は affected=0 で行う。
- G-07 HTMX 断片判定は `HX-Request` ヘッダ。React 化しても非 JS 経路（フル POST → 303）を残すこと。
- G-08 Workers は isolate ごとに app をキャッシュ（WeakMap(env)）。レート制限状態は isolate 局所。
- G-09 `when` / `then` 列名の引用。
- G-10 email は大小区別、API は trim しない、UI は trim する。
- G-11 Zod の strip（未知キー無視）に依存したクライアントがあり得る → strict 化しない。
- G-12 一覧 total は毎回 COUNT（性能注意だが互換のため維持）。

### 7.2 既知バグ・仕様の歪み（推奨: KEEP=互換維持 / FIX=新実装で修正）

| ID | 内容 | 推奨 |
|---|---|---|
| B-01 | **Node/Docker で既存 DB に対しマイグレーション全 SQL を再実行 → `table api_tokens already exists` で起動失敗**（再起動不能）。maintenance-cli も web が作成済みの DB で失敗。README「起動時に自動適用」と矛盾 | **FIX**（適用済み管理。D1 の `d1_migrations` と互換な管理表が望ましい） |
| B-02 | setup の同時実行で org が 2 つできうる（一意ガードなし） | FIX（`INSERT ... WHERE NOT EXISTS` 等） |
| B-03 | ログインの email 検索が全 org 横断 LIMIT 1 | KEEP（単一 org 前提。マルチテナント時に再設計） |
| B-04 | email 大小区別・API は trim なし | KEEP（既存データ互換。変更するなら別途データ正規化） |
| B-05 | sync token が開始 API トークンに束縛されない | KEEP（プロトコル互換）／ 将来 FIX 検討 |
| B-06 | sync レート制限が resolveProject より前（CROSS_TENANT 要求も枠消費） | KEEP |
| B-07 | メモリレートリミッタのバケット未削除（メモリリーク）・isolate 局所 | FIX（期限切れバケット掃除。挙動は同等） |
| B-08 | **S-11 編集往復がロッシー**: tags 以外の metadata キー消失・tags 無しで metadata=null、非文字列 expected が文字列化、parameters `[]`→null が「変更」扱いとなり無編集保存でも machine→human 遷移 | **FIX**（無編集保存で差分ゼロ、metadata の他キー保持）。テストは FIX 後の挙動で書く |
| B-09 | bulk が OCC 無し（`row.version+1` をアプリ計算、WHERE に version 無し）、history 無条件 INSERT → 並行編集で version 逆行・重複履歴の可能性 | FIX（SQL 側 version+1、`status` 条件付き WHERE、changes() ガード） |
| B-10 | staled_count が累積（新規 stale ではない）、changed_count が新規 ref を含む | KEEP（sync/status の契約値） |
| B-11 | chunk ゼロの commit で origin の全 identity が stale | KEEP（プロトコル意味論） |
| B-12 | 202 commit 応答に mappings 無し（docs 擬似コードと不一致） | KEEP（最終 200 に全件） |
| B-13 | 不明 sync token が 404 でなく 410 | KEEP |
| B-14 | CSRF 失敗・5xx が UI でも JSON | KEEP（テスト互換）／UX 改善は任意 |
| B-15 | Gherkin DOM Examples（name/inputs/expected）とコピー文字列（inputs キー展開）の列構成不一致 | FIX（DOM をテキストと同じ列構成に）。testid は維持 |
| B-16 | sync-new-count が Σcreated だがリンク先は draft+machine フィルタ（件数が一致しない） | KEEP（表示）、ラベルで補足可 |
| B-17 | badge-stale が stale origin ではなく mirror_origin を表示 | KEEP |
| B-18 | admin が自分のパスワードをリセットすると自分のセッションも消える | KEEP |
| B-19 | 動的 flash の `name`/`role` クエリをそのまま表示（内容偽装。XSS は JSX エスケープで無し） | FIX（サーバ側で ID から名前を引く or 署名付き flash）。文言は維持 |
| B-20 | S-20 / PATCH /auth/password の現パスワード検証にレート制限なし | FIX（ログインと同等の制限） |
| B-21 | S-20 で 128 文字超パスワードに「8文字以上」と表示 | FIX（文言のみ） |
| B-22 | PATCH の source_ref を黙って無視 | KEEP（422 にしない） |
| B-23 | no-op PATCH が OCC チェックをスキップ（古い If-Match でも 200） | KEEP |
| B-24 | commit 工程 0–2 がウィンドウ化されていない（大量新規 ref で CPU/時間超過の可能性） | FIX（ウィンドウ化。結果互換） |
| B-25 | purgeObservations が反復毎に ROW_NUMBER を全再計算 | FIX（性能のみ） |
| B-26 | TestCaseHistory のパージ無し | KEEP（保持） |
| B-27 | parsePositiveInt が非整数を受理 | KEEP（または整数化） |
| B-28 | 未設定 SESSION_SIGNING_KEYS で dev 鍵にフォールバック（本番で警告のみ） | FIX（本番では起動失敗にすることを推奨。compose は既に必須） |
| B-29 | API token が平文 SHA-256 でソルト無し | KEEP（高エントロピー前提・既存ハッシュ互換必須） |
| B-30 | archive（DELETE）は If-Match 不要で 409 にならない | KEEP |

---

## 8. 受け入れ基準（AC）

各 AC は回帰テスト 1 件以上に対応させる。「→」は期待結果。

### 8.1 共通・エラー

- AC-001 未定義の /api/v1 パス → 404 `{"error":{"code":"NOT_FOUND",...,"retryable":false}}`。
- AC-002 予期しない例外 → 500 `{"error":{"code":"INTERNAL","message":"internal error","retryable":true}}`、スタック非露出。
- AC-003 Zod 検証失敗 → 422 VALIDATION_FAILED、`details` は `[{path,msg}]` 配列、path はドット連結。
- AC-004 `details` が無いエラーではキー `details` 自体が JSON に存在しない。
- AC-005 リクエストの未知キーは無視され成功する。
- AC-006 parameters が UTF-8 で 102400 バイト超 → 422；ちょうど 102400 → 受理。
- AC-007 metadata 10240 バイト超 → 422。
- AC-008 observed 262144 バイト超 → 422。

### 8.2 セットアップ・認証

- AC-009 org 無しで POST /api/v1/setup → 201、user.role=admin。
- AC-010 2 回目の setup → 409 SETUP_ALREADY_COMPLETE。
- AC-011 setup 後、admin でログイン → 200 `{user:{id,email,display_name,role}}`、Set-Cookie に `session` と `csrf`、両方 HttpOnly; Secure; SameSite=Lax; Path=/。
- AC-012 session Cookie 値は `<keyId>.<sid>.<sig>` 形式で、旧実装で発行された Cookie を新実装が受理する（同じ SESSION_SIGNING_KEYS 使用時）。
- AC-013 誤パスワード → 401 UNAUTHORIZED "invalid email or password"。
- AC-014 未登録 email → 401（同一メッセージ）、処理時間が登録済みと同程度（ダミー PBKDF2）。
- AC-015 同 email+ip で 5 回失敗後の 6 回目 → 429 RATE_LIMITED、retryable=true、`Retry-After` 秒数ヘッダ。
- AC-016 失敗 4 回 + 成功はカウントを消費しない（成功で枠消費しない）。
- AC-017 ログイン失敗時に `{"event":"auth_failure",...}` が warn ログに出る。
- AC-018 旧イテレーションの PHC を持つユーザーのログイン成功後、password_hash が現設定の i で再ハッシュされる。
- AC-019 旧実装で作成した PHC ハッシュで新実装にログインできる。
- AC-020 ログイン成功で last_login_at 更新。
- AC-021 GET /auth/me → `{id,email,display_name,role,organization_id}`。
- AC-022 Cookie 無しで /auth/me → 401。
- AC-023 署名改ざん Cookie → 401。
- AC-024 期限切れセッション → 401 "session expired" かつ sessions 行削除。
- AC-025 logout → 204、セッション行削除、Cookie 削除ヘッダ。
- AC-026 POST /auth/logout に X-CSRF-Token 無し → 403 FORBIDDEN "csrf token mismatch"。
- AC-027 PATCH /auth/password 正常 → 200 `{"message":"password_changed"}`、他セッション削除、現セッションは有効。
- AC-028 PATCH /auth/password 現パスワード誤り → 401 "invalid current password"。
- AC-029 new_password 7 文字 → 422、129 文字 → 422、8 / 128 文字 → 受理。
- AC-030 Bearer トークンで /auth/me → 403（session 専用ルート）。
- AC-031 失効済みトークン → 401 "invalid token"。
- AC-032 `authorization: bearer <token>`（小文字スキーム）も受理。
- AC-033 SESSION_SIGNING_KEYS に鍵を追加し active を新鍵にしても、旧鍵署名 Cookie が検証される。
- AC-034 SESSION_SIGNING_KEYS が 2 鍵で SESSION_ACTIVE_KEY_ID 未設定 → 起動（初回リクエスト）がエラーエンベロープで失敗。

### 8.3 ユーザー管理

- AC-035 editor が GET /users → 403 "insufficient role"。
- AC-036 POST /users → 201 toUserJson（7 キー）。
- AC-037 同 org 同 email 作成 → 422 "email already exists"、details `[{"path":"email","msg":"already exists"}]`。
- AC-038 大小違い email は別ユーザーとして作成可能（現行互換）。
- AC-039 唯一の admin を editor に PATCH → 422 "cannot demote the last admin"、role 不変。
- AC-040 admin が 2 人いれば片方を降格可能。
- AC-041 role 変更で対象ユーザーの全セッションが削除される。
- AC-042 display_name のみ変更ではセッションは削除されない、updated_at は更新。
- AC-043 reset-password → 200 `{"message":"password_reset"}`、対象全セッション削除。
- AC-044 他 org のユーザー ID → 404。

### 8.4 プロジェクト

- AC-045 GET /projects の testcase_count は archived を除外。
- AC-046 POST /projects（admin）→ 201、testcase_count キー無し。
- AC-047 repo_url が ftp:// → 422；2001 文字 → 422。
- AC-048 同名プロジェクト作成可能。
- AC-049 PATCH repo_url:null で null に更新。
- AC-050 他 org のプロジェクト → 404（user）。
- AC-051 viewer が POST /projects → 403。

### 8.5 トークン

- AC-052 POST tokens → 201 `{id,name,token,created_at}`、token は `^tms_[A-Za-z0-9_-]{43}$`、`Cache-Control: no-store`。
- AC-053 DB の token_hash は平文の SHA-256 小文字 hex。
- AC-054 GET tokens の items にトークン平文・ハッシュが含まれない。
- AC-055 DELETE token → revoked_at 設定、2 回目も 200 で同じ revoked_at。
- AC-056 失効後、そのトークンでの API 呼び出し → 401。
- AC-057 Bearer で tokens API → 403。
- AC-058 トークン利用で last_used_at 更新、60 秒以内の連続利用では更新されない。

### 8.6 テストケース API

- AC-059 POST testcase → 201、`ETag: W/"1"`、ownership=human、created_origin=manual、history `created` 1 件。
- AC-060 category 欠落 → 422。title 201 文字 → 422。given 10001 文字 → 422。
- AC-061 confidence 1.1 → 422、null（PATCH）→ 受理。
- AC-062 GET 一覧の既定 limit 50、limit=101 → 422、limit=0 → 422。
- AC-063 一覧は created_at DESC, id DESC、同時刻は id 降順。
- AC-064 next_cursor で 2 ページ目が重複・欠落なく取得できる。
- AC-065 不正 cursor 文字列 → 先頭ページ（200）。
- AC-066 旧実装の next_cursor を新実装が受理する（形式互換）。
- AC-067 total はフィルタ適用後の総件数。
- AC-068 target フィルタは部分一致、`%` `_` `\` はリテラル扱い。
- AC-069 drift=true / is_stale=true フィルタ。'yes' 等 → 422。
- AC-070 一覧 item のキー集合が `{id,title,target,category,status,ownership,is_stale,drift,version,created_at,updated_at}` と一致。
- AC-071 GET :id → full JSON、ETag `W/"<version>"`、is_stale/drift は boolean、parameters/metadata/source_ref はオブジェクト。
- AC-072 `?format=gherkin` → text/plain; charset=utf-8、ETag 無し、本文は §3.5 形式。
- AC-073 parameters 有りで Scenario Outline + Examples、無し/空で Scenario。
- AC-074 target 空白のみ → Feature 行は title。
- AC-075 PATCH If-Match 無し → 428；`"abc"` → 428；`W/"3"` と `"3"` の両方受理。
- AC-076 PATCH 古い version → 409 OCC_CONFLICT "version mismatch"、history 追加なし。
- AC-077 PATCH 値変更 → version+1、ETag 更新、history `updated` の delta は変更フィールドのみ。
- AC-078 PATCH status draft→approved + title 変更 → history は `updated` → `status_changed` の 2 件（この順）。
- AC-079 PATCH archived→approved → 422 "invalid status transition"、他フィールドも未反映。
- AC-080 PATCH 同値のみ → 200、version 不変、history 追加なし、古い If-Match でも 200。
- AC-081 machine 所有ケースへの値変更 PATCH → ownership=human。同値 PATCH では machine のまま。
- AC-082 PATCH source_ref は無視され 200。
- AC-083 DELETE → status=archived、version+1、machine→human、history status_changed；再 DELETE → 200 変化なし。
- AC-084 approved/archived かつ machine の行は DB 上存在しない（CHECK）。
- AC-085 GET history → 新しい順、actor_display はユーザー表示名 / トークン名 / actor 生値。
- AC-086 不存在 :id の history → 404。
- AC-087 viewer セッション・プロジェクト API トークンで GET 一覧が可能。
- AC-088 別プロジェクトのトークンで GET 一覧 → 403 CROSS_TENANT。
- AC-089 トークンで POST testcase → 403。

### 8.7 一括操作

- AC-090 approve: draft 2 件 + approved 1 件 + archived 1 件 → `{updated:2, skipped:1, errors:[{id,code:"VALIDATION_FAILED",message:"cannot approve an archived test case"}]}`。
- AC-091 archive: machine draft → archived + human。archived は skip。
- AC-092 restore: archived → draft、他は skip。
- AC-093 不存在 id → errors に NOT_FOUND "test case not found"。
- AC-094 ids 101 件 → 422、0 件 → 422、重複 id は 1 回処理。
- AC-095 更新行ごとに version+1 と history status_changed 1 件。

### 8.8 accept-fingerprint / diff / identities / observations

- AC-096 drift=false で accept → 422 NO_DRIFT（If-Match 正しくても）。
- AC-097 drift=true で accept → drift=false、fingerprint=最新 committed 観測の指紋、version+1、history delta `{drift:{before:true,after:false},fingerprint:{...}}`、応答 `{id,fingerprint,drift,version,updated_at}`。
- AC-098 accept 古い If-Match → 409。If-Match 無し → 428。
- AC-099 diff（drift 無し）→ has_drift=false、origin/observed_at/latest_observation/diff が null、canonical は値あり。
- AC-100 diff（drift 有り）→ 差分のある項目のみ diff に含まれる、parameters のキー順違いは差分なし、配列順違いは差分あり。
- AC-101 identities は created_at 昇順、ページングなし。
- AC-102 observations は committed セッション由来のみ、observed に title が含まれない、origin フィルタ可。

### 8.9 同期プロトコル

- AC-103 セッション Cookie で sync/start → 401。
- AC-104 start → 201 `{sync_token:"syn_...",expires_at,server_time,max_chunk_size:500}`、expires_at = server_time + 600000。
- AC-105 同 (project, origin) で 2 回目 start（1 回目 active）→ 409 DUPLICATE_SYNC_SESSION。
- AC-106 1 回目が期限切れなら 2 回目 start は成功し、1 回目は expired。
- AC-107 origin `Foo` / 129 文字 → 422。
- AC-108 chunk 501 件 → 422；0 件 → 422。
- AC-109 external_ref に非 ASCII / 513 文字 → 422。
- AC-110 未知 token の chunk → 410 SESSION_EXPIRED。
- AC-111 期限切れ active token の chunk → 410 かつセッションは expired に。
- AC-112 chunk 成功で expires_at が now+10 分へ延長。
- AC-113 新規 ref → outcome inserted；同一 fingerprint 再送 → duplicate（観測行増えない）。
- AC-114 committed 済み観測と同じ fingerprint の ref → duplicate、異なる → inserted。
- AC-115 他の active（未 commit）セッションの観測は比較対象外。
- AC-116 commit（新規 3 ref）→ 200 completed、mappings 3 件 outcome=created、canonical は draft/machine/mirror_origin=origin、title 等は観測値、history imported 1 件（actor `token:<id>`）。
- AC-117 同 token で commit 再送 → 200 同一結果、canonical 重複なし。
- AC-118 window 上限を 1 に設定し複数 ref で commit → 202 `{status:"in_progress",more:true}` を返し、再送を繰り返すと最終的に 200 completed、結果は一括時と同一。
- AC-119 2 回目 sync で fingerprint 変更 → machine 行はミラー更新（version 不変、system_updated_at 更新、category 不変）、mappings outcome=updated。
- AC-120 human 行で fingerprint 変更 → 内容不変、drift=1。
- AC-121 archived 行は観測が変わってもミラー・drift なし。
- AC-122 2 回目 sync で未出現 ref → identity.is_stale=1、canonical（draft）is_stale=1；再出現で 0。
- AC-123 approved 行は未出現でも canonical.is_stale を変更しない。
- AC-124 identity の last_seen_at が TTL 超のものは rollup から除外。
- AC-125 staled_count = 当該 (project, origin) で今回未出現 identity の総数（累積）。
- AC-126 changed_count = 当該 token で観測行が作られた DISTINCT ref 数（新規含む）。
- AC-127 mappings outcome: 新規 created / 変化 updated / 変化なし unchanged。
- AC-128 commit 済み token に chunk → 410。
- AC-129 sync/status → origins（origin 昇順、最新 committed のみ）と current{unreviewed,drift,stale}。
- AC-130 sync レート 120 回/60 秒超 → 429 + Retry-After。
- AC-131 同プロジェクトの別 API トークンで他トークン開始の sync を chunk/commit できる。
- AC-132 origin A と B が同じ external_ref を送る → identity は (project, origin, ref) ごとに別行、canonical も **origin ごとに別々に作成**される（origin 間の自動紐付け=マルチホーミング統合は未実装）。新実装も同一挙動。

### 8.10 UI

- AC-133 org 無しで GET / → 302 /setup、ログイン前 → 302 /login、後 → 302 /projects。
- AC-134 未ログインで /projects → 302 `/login?flash=session_expired`、トースト「セッションが失効しました。再度ログインしてください」。
- AC-135 viewer が /admin/users → 403 HTML（page-403-title）。
- AC-136 S-01 POST 成功 → 303 `/login?flash=setup_complete`、確認不一致 → 200「パスワードが一致しません」。
- AC-137 S-02 誤パスワード → 200 + login-error 文言。6 回目 → 上限文言。
- AC-138 S-02 email 前後空白は trim されログイン成功。
- AC-139 UI フォーム POST で `_csrf` 欠落 → 403 JSON。
- AC-140 S-06 admin のみ project-create-button 表示、空状態で project-empty-state。
- AC-141 S-07 HX-Request 有りでダイアログ断片のみ、無しでフルページ。成功 → 303 `/projects?flash=project_created`。
- AC-142 S-08 既定 20 件/ページ、btn-next-page、不正フィルタ値は無視され 200。
- AC-143 S-08 HX-Request でフィルタ変更 → `#testcase-list-section` 断片のみ。
- AC-144 S-08 sync-summary は sync 実績がある場合のみ表示。
- AC-145 S-08 viewer には bulk-bar・btn-create-testcase が無い。
- AC-146 S-15 bulk-confirm 不正 action → HX 204 / 非 HX 303。実行 → 303 bulk_result、トースト文言が §2.0.5 の通り。
- AC-147 S-09 param_inputs が JSON でない → error-param-inputs-{i} 表示、200。成功 → 303 詳細 `?flash=testcase_created`。
- AC-148 S-10 viewer には select-status の代わりにバッジ、btn-edit 無し。
- AC-149 S-10 status 変更 POST で古い version → 303 `?flash=occ_conflict`。
- AC-150 S-10 タブ 5 種の `?tab=` 直リンクとタブ断片 GET が同じ内容を返す。
- AC-151 S-11 machine 行の編集はまず dialog-machine-warning、`?confirmed=1` でフォーム。
- AC-152 S-11 古い version で保存 → 200 + occ-conflict-banner。
- AC-153 S-11 machine 行を値変更で保存 → 303 `testcase_ownership_transitioned`。
- AC-154 S-11（FIX 後）無編集保存で version・ownership・metadata 不変。
- AC-155 S-12 drift 有りで btn-accept-fingerprint、実行 → 303 `?tab=diff&flash=testcase_drift_accepted`。
- AC-156 S-13 gherkin-content の data-raw が API `?format=gherkin` の本文と一致。
- AC-157 S-14 21 件以上で btn-load-more-history、imported に history-initial-import。
- AC-158 S-16 未使用トークンは「未使用」、失効済みは「失効済み」。
- AC-159 S-16 revoke → 303 `?flash=token_revoked&name=<name>`。
- AC-160 S-17 発行 POST は 200 で平文表示（リダイレクトしない）、`Cache-Control: no-store`。
- AC-161 S-18 自分の行に user-row-current。
- AC-162 S-19 重複 email →「このメールアドレスは既に使用されています」。
- AC-163 S-19 自分自身の user-role-select は disabled。
- AC-164 S-19 最終 admin 降格 → 303 edit `?flash=user_last_admin_blocked`。
- AC-165 S-20 パスワード変更成功 → 303 `/profile?flash=profile_password_changed`、別ブラウザのセッションは 302 /login。
- AC-166 全 §2 の data-testid が該当状態で DOM に存在する（testid スナップショットテスト）。

### 8.11 運用・データ

- AC-167 runMaintenance 後、保持期間超の committed 観測は削除され、(test_case_id, origin) ごとの最新 1 件は残る。
- AC-168 active/expired セッションの観測はパージ対象外（committed のみ）。
- AC-169 期限切れ active sync セッションが expired になる。期限切れ UI セッションが削除される。
- AC-170 committed/expired セッションの staging/seen が削除される。
- AC-171 maintenance_run ログ 1 行 JSON。
- AC-172 Node モードで同じ DB ファイルを使って 2 回起動できる（B-01 FIX）。
- AC-173 旧実装の D1 / SQLite ファイルを新実装がスキーマ変更なしで読み書きできる。
- AC-174 cron ハンドラは SESSION_SIGNING_KEYS 未設定でも動作する。

---

## 9. 技術的負債・デッドコード・重複

### 9.1 デッドコード

- flash キー `password_changed`（S-04 用、未使用）。
- `Storage.countAdmins`（ルートから未使用。ガードは setUserRoleGuarded 内の SQL）。
- `syncExpireLapsed` は chunk/commit のみで使用（start はバッチ内で独自に expire）。
- libSQL アダプタは本番エントリから未使用（契約テストのみ）。
- `user-disable-button`（常に disabled）、`login-forgot-password`（遷移先なし）、Idempotency-Key ヘッダ（受信して無視）。

### 9.2 重複

- API ルート（src/http/api）と UI ルート（src/http/ui）が Storage を直接呼び、検証・分岐を二重実装（users / tokens / testcases / auth）。→ Void では service 層 1 本に集約し、API と React ページ（server action / loader）から共用すること。
- ダイアログ close スクリプトが 4 箇所にコピー。コピーボタンスクリプトが 2 箇所（Gherkin / トークン）。
- base64url ヘルパが 3 箇所。`newSyncToken` がトークン生成器と重複。
- 検証文言が UI 各ページにハードコード（API の Zod メッセージと別系統）。

### 9.3 設計上の負債

- マイグレーション管理（Node）なし（B-01）。
- レートリミッタがメモリ・isolate 局所（architecture.md は Workers Rate Limiting binding / Redis を想定 → 未実装）。
- D1 read replication（Sessions API）は運用要件とされるが未使用。
- commit 工程 0–2 非ウィンドウ（B-24）、purge の ROW_NUMBER 再計算（B-25）、一覧の毎回 COUNT。
- 履歴の無期限保持（容量）。
- `created_origin` は enum と docs にあるが CHECK も Zod もなく実値は `manual` か origin 文字列。
- Doc とコードの乖離が多数（§1.3, §2, §4.4）。docs/screens の testid は一部古い（tab-basic / tab-identity、btn-save-draft、S-17 の 128 文字・重複 422、S-07 重複名 422）。

---

## 10. オンプレ Node モードの位置づけ

- 根拠:
  - docs/architecture.md「主要な意思決定 #7 オンプレ移植性: **第一級要件**。CF 固有機能はアダプタ裏に隔離」、「オンプレ版エントリ: Node.js / Bun サーバー、libSQL or better-sqlite3、プロセス内 / Redis レートリミッタ、PRAGMA auto_vacuum=INCREMENTAL」。
  - README「オンプレ(Node.js + better-sqlite3)にも同一アプリを移植可能な設計」、「オンプレ起動」節、Docker compose（web + maintenance）。
  - docs/operations.md §4.3（オンプレ固有: incremental_vacuum）、§6（オンプレは Drizzle migrator で適用と記載）。
- 判断: エンドユーザー向けの業務機能ではなく、**非機能要件（ポータビリティ／デプロイオプション）**。ただし architecture.md が「第一級要件」と明記し、README・Dockerfile・compose・maintenance-cli という出荷物が存在するため、**移行後も維持必須の要件**として扱う（撤去はプロダクトオーナー判断事項）。
- 維持すべき具体要件:
  - 同一アプリが Cloudflare Workers（D1）と Node（SQLite ファイル）の双方で動く。Void の Node アダプタ / CF アダプタ双方でビルド可能であること。
  - 同一 SQL マイグレーション資産、同一 SQLite 方言。
  - Node 固有: `PRAGMA foreign_keys=ON`、空 DB 時 `auto_vacuum=INCREMENTAL`、`journal_mode=WAL`、maintenance-cli（+ incremental_vacuum）、env `TMS_DB_PATH` / `PORT`（8788）、静的ファイル配信（public/、ルートの後に serveStatic）。
  - Docker: node:22、非 root（uid 1000）、healthcheck `GET /app.css`、`tms-data` ボリューム、SESSION_SIGNING_KEYS 必須。
  - Workers 固有: D1 binding `DB`、ASSETS binding、cron `0 * * * *`。
- 現状の欠陥: Node 再起動でマイグレーション失敗（B-01）→ 現状のオンプレモードは「初回起動のみ動く」状態。移行時に必ず修正する。
