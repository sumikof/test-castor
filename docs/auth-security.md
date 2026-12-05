# 認証・認可・セキュリティ

TMS の認証・認可・テナント境界・CSRF・流量制御・本文上限・セキュリティヘッダの実装仕様。
判断の理由は [ADR-0005](adr/0005-keep-custom-auth.md)（自前認証）、[ADR-0006](adr/0006-csrf-origin-checks.md)（Origin 検査）、
[ADR-0008](adr/0008-rate-limiting-durable-state.md)（レート制限）。セキュリティ評価と修正の記録は [quality/security-assessment.md](quality/security-assessment.md)。

関連: [data-model.md](data-model.md)（User / Session / ApiToken）、[api-reference.md](api-reference.md)、[architecture.md](architecture.md)。

---

## 認証方式

2 つの独立した方式を持ち、到達できる範囲は分離される。

| 方式 | 主体 | 用途 | スコープ |
|---|---|---|---|
| セッション Cookie | UI ユーザー | ブラウザ操作（ページ）と Cookie 認証の API 呼び出し | Organization（role 付き） |
| Bearer トークン | 衛星サービス | 同期 API と参照系 API | Project（role なし） |

`Authorization` のスキームが `Bearer` の要求は**トークンだけで認証**し、Cookie は一切見ない。解析できない形（`Bearer<TAB>x`、`Bearer` だけ等）は
Cookie にフォールバックせず 401 `invalid token`（SEC-01）。Bearer の解析は `src/server/auth/bearer.ts`（`bearerTokenOf` / `presentsBearer`）だけで行い、
Origin 検査の免除・セッション解決・API ガードが同じ関数を使う。

---

## UI セッション認証

### パスワード保存

PHC 文字列で保存する（旧実装とバイト互換。`src/server/auth/password.ts`）。

```
$pbkdf2-sha256$i=100000$<16 バイトのソルト base64>$<32 バイトの導出鍵 base64>
```

- WebCrypto PBKDF2-HMAC-SHA256、反復回数は `PBKDF2_ITERATIONS`（既定・上限とも 100,000。Workers の本番ランタイムはこれを超える値を拒否する。ADR-0013）、ソルトはユーザーごとに 16 バイトの CSPRNG。
- 100,000 を超える反復回数の保存済みハッシュ（旧オンプレの既定 600,000）は検証できない。ログインは通常の失敗になり、ログに `password_hash_unsupported` を出す。管理者がパスワードをリセットする。
- **透過再ハッシュ**: ログイン成功時、保存済みハッシュの反復回数が設定値より少なければ新しい設定で再ハッシュして保存する。
- 検証は常に 1 回分の導出を行う（存在しないユーザー・壊れたハッシュでもダミー導出）。応答時間からメールの存在を推測させない。

### パスワードポリシー

- 長さ 8〜128 文字。複雑性要件なし（NIST SP 800-63B。総当たり耐性はレート制限と PBKDF2 で担保）。
- `src/schemas/limits.ts` の `passwordSchema`（上限値は `src/schemas/limit-values.ts` の `LIMITS`）で一元定義し、S-01・S-19・S-20 と対応する全 API で同じ検証を行う。
  `current_password` も 1〜128 文字（SC-29）。

### セッション

- `sessions` 表（`id` = 32 バイト乱数の base64url、`user_id`、`expires_at`、`created_at`）。Cookie には署名付きのセッション ID だけを載せる。
- Cookie: `session=<keyId>.<sessionId>.<base64url(HMAC-SHA256(secret, sessionId))>`、属性 `HttpOnly; Secure; SameSite=Lax; Path=/`、Max-Age なし（旧実装と互換）。
- 有効期限は `SESSION_TTL_MS`（既定 7 日）の**固定期間**。操作による延長はしない。
- 検証は 3 段: 署名検証 → DB に行がある → `expires_at > now`。期限切れの行はその場で削除し、API では 401 `session expired`、ページでは `/login?flash=session_expired` へ。
  `middleware/04.session.ts` が要求ごとに 1 回だけ解決する。資格情報付き要求は D1 プライマリから読む（レプリカ遅延で失効済みセッションを受理しない）。
- ログイン成功時は必ず新しいセッション ID を発行する（セッション固定対策）。ログアウトはセッション行を削除する。
- パスワード変更（本人）は現在のセッション以外を削除、管理者によるパスワードリセットと role 変更は対象ユーザーの全セッションを削除する（更新と同じ `db.batch` 内）。

### 署名鍵（fail-closed）

- `SESSION_SIGNING_KEYS` = JSON `{"<keyId>":"<secret>"}`、`SESSION_ACTIVE_KEY_ID` = 新規署名に使う鍵 ID。本番では Worker secret（`void secret put`）。
- 規則（`src/server/config.ts` の `parseSigningKeys`）: JSON オブジェクトで 1 つ以上の鍵、各 secret は空でない文字列で **UTF-8 で 32 バイト以上**（SEC-07）、
  鍵 ID は数字だけ不可（整数様のキーは宣言順でなく数値順に列挙されるため）、`SESSION_ACTIVE_KEY_ID` は存在する鍵 ID、鍵が 2 つ以上なら `SESSION_ACTIVE_KEY_ID` 必須。
  鍵 ID は `Map` で引くので `__proto__` 等がプロトタイプのメンバーに解決されることはない。
- **未設定・不正なら fail-closed**: セッション Cookie を署名・検証する処理（ログイン、Cookie 付きの全要求）が `ConfigError` → 500（API は `INTERNAL` 封筒）。
  開発用のフォールバック鍵は存在しない。`GET /api/v1/health`・cron・Bearer トークンの API は鍵なしでも動く。
- `env.ts` では optional 宣言（Void 1.13 の dev の不具合回避）なので `void deploy` は未設定を検出しない。[deployment.md §3](deployment.md#3-secret必須) のチェックリストで確認する。
- ローテーション: 新しい鍵を追加して `SESSION_ACTIVE_KEY_ID` を切り替える。旧鍵は既存 Cookie の検証用に、セッション期限が過ぎるまで残す。
- 解析結果は isolate 内でキャッシュし、値が変わったら再解析する。

---

## CSRF 防御（Origin 検査）

二重送信トークン方式は廃止した（ADR-0006）。`csrf` Cookie も `_csrf` フィールドも発行しない。

| 対象 | 仕組み | 拒否 |
|---|---|---|
| ページアクション（`pages/**` への POST 等） | Void 標準の Origin 検査 | 403 |
| `/api/*` の POST/PUT/PATCH/DELETE で Bearer を伴わないもの（Cookie 認証と、未認証の `POST /api/v1/auth/login`・`/api/v1/setup` = ログイン CSRF 対策を含む） | `middleware/03.api-origin.ts`: `Origin` が自オリジンと不一致（`null` を含む）、または `Sec-Fetch-Site` が `same-origin` / `none` 以外 | 403 `FORBIDDEN`（`cross-origin request rejected`）、副作用なし |
| Bearer トークンの要求 | 対象外（Cookie を使わないため） | — |

- `Origin` も `Sec-Fetch-Site` も無い要求（curl、衛星、サーバ間）はブラウザ起点の CSRF ではないので許可する。
- 旧クライアントが送る `X-CSRF-Token` ヘッダは**無視**する（送っても害はない）。
- 全 Content-Type を対象にする（`hono/csrf` はフォーム系 Content-Type しか見ないため使わない）。
- 一次防御として Cookie は `SameSite=Lax`。GET は副作用を持たない（ページのローダも副作用なし）。

---

## API トークン認証（衛星サービス用）

| 項目 | 仕様（`src/server/auth/api-token.ts`, `src/server/tokens.ts`） |
|---|---|
| 形式 | `tms_<base64url(32 バイト乱数)>` |
| 保存 | ソルトなしの SHA-256（小文字 hex）を `api_tokens.token_hash`（一意索引）に保存。平文は保存しない |
| 照合 | `WHERE token_hash = ? AND revoked_at IS NULL`。一致しなければ 401 `invalid token`（失効済みも存在しないものと同じ扱い） |
| 失効 | ソフト失効（`revoked_at` を記録）。`DELETE /api/v1/projects/:pid/tokens/:id`（冪等） |
| `last_used_at` | 認証成功時に更新。1 分に 1 回までに間引く（best-effort）。同じ isolate 内では直近の更新から 60 秒以内なら UPDATE 自体を送らない。別 isolate からの重複は SQL の条件で防ぐ |
| 平文の扱い | 発行応答（API: 201、画面 S-17: 200 + `Cache-Control: no-store`）で 1 回だけ返す。ログ・履歴・エラーに含めない。履歴の actor は `token:<id>` |

ライフサイクル API（admin のみ）: 発行 `POST /api/v1/projects/:pid/tokens`、一覧 `GET …/tokens`（id / name / created_at / revoked_at / last_used_at）、
失効 `DELETE …/tokens/:id`。詳細は [apis/tokens.md](apis/tokens.md)。

---

## 認可

### ガード

| 層 | 関数（`src/server/auth/guards.ts`） | 失敗時 |
|---|---|---|
| API | `requireApiActor(c, { auth: ['session' \| 'token'], role })` | Bearer 不正 → 401 `invalid token`、トークン不可のルートにトークン → 403、未ログイン → 401、role 不足 → 403 `insufficient role` |
| API | `resolveProject(actor, pid)` | ユーザー: 他組織・存在しない → 404 `NOT_FOUND`（存在を隠す）。トークン: 自分のプロジェクト以外 → 403 `CROSS_TENANT` |
| ページ | `requirePageUser(c, capability?)` | 未ログイン → 302 `/login?flash=session_expired`。権限不足 → ローダは 403 ページ、アクションは同パスの GET へ 303（architecture §8.6） |
| ページ | `requirePageProject(user, pid)` | 他組織・存在しない → 404 ページ |

各 API ルートはハンドラの先頭でガードを明示的に呼ぶ（ルートごとの認証要件がファイルを見れば分かる）。

### ロールと能力（`src/domain/rbac.ts` の `CAPABILITY_MIN_ROLE`）

| 能力 | 最低 role | 主な操作 |
|---|---|---|
| `project.read` | viewer | プロジェクト一覧 |
| `project.write` | admin | プロジェクト作成・更新 |
| `testcase.read` | viewer | テストケースの一覧・詳細・履歴・Gherkin・diff・identities・observations |
| `testcase.write` | editor | テストケースの作成・編集・状態変更・アーカイブ・一括操作・fingerprint 採用 |
| `sync.status` | viewer | 同期サマリー |
| `token.manage` | admin | API トークンの発行・一覧・失効 |
| `user.manage` | admin | ユーザー管理 |

role は `viewer < editor < admin` の順序。トークンには role が無く、ルートがトークンを受け付けるかどうか（`auth` に `'token'` を含むか）だけで決まる。

### 到達面の分離

| 主体 | 到達できる | 禁止 |
|---|---|---|
| 衛星トークン | `POST …/sync/start|chunk|commit`、自プロジェクトの参照系 GET（テストケース・履歴・diff・identities・observations・sync/status） | テストケースの変更・トークン管理・プロジェクト / ユーザー管理（403）、他プロジェクト（403 `CROSS_TENANT`） |
| UI ユーザー | role に応じた操作 | 他組織（404）、role 超過（403） |

### 初期セットアップの秘密（ADR-0012、SC-30）

- 組織 0 件の間、`POST /api/v1/setup` は `X-Setup-Token`、`/setup` はフォーム欄 `setup_token` に Worker secret `SETUP_TOKEN` と同じ値を要求する。
  無い・不一致・サーバ側未設定（未設定・空白・32 バイト未満）は API が 403 `FORBIDDEN`、ページはその欄のエラーで 200 再描画。組織は作られない。
- 照合は `src/server/setup.ts` の `verifySetupToken()`: 両方を SHA-256 にしてから定数時間比較（長さを漏らさない）、前後の空白は無視。
- 開発用のフォールバックは無い（dev サーバでも fail-closed）。compose・回帰スイート・プローブがローカル専用の値を渡す。
- 組織ができた後はトークンを見ない（409 / `/login` へ）。secret はセットアップ後に削除してよい。SEC-10（セットアップの先取り）への対策。

### テナント境界

- 組織（`organizations`）が第一級のテナント境界。プロジェクトは必ず組織に属し、API・ページの全リソースは `/projects/:pid/...` の下にある（フラットな ID パスは無い）。
- 業務モジュールの関数は、ガードが解決した `project.id` / `organizationId` を引数に取り、クエリを必ずそれで絞る。
- 組織に依存しない処理は意図的に限定している: ログイン時の email 検索（組織横断。単一組織前提、B-03）、セッション・トークンの解決、セットアップ、定期メンテナンス。
- 現在の運用は単一組織（`POST /api/v1/setup` は一度きり）。

---

## 流量制御（レート制限）

全 isolate で共有する Durable Object（`durable-objects/rate-limiter.ts`、binding `RATE_LIMITER`）のキーごとの固定ウィンドウカウンタ（`src/server/rate-limit.ts`）。

| 対象 | キー | 既定値 | 数えるもの |
|---|---|---|---|
| ログイン（API・画面） | `login:<email>:<ip>` | 5 回 / 15 分（`LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW_MS`） | 失敗のみ |
| ログイン（アカウント単位） | `login-account:<email>` | 20 回 / 15 分（`LOGIN_RATE_LIMIT_ACCOUNT_MAX`、全 IP 合算。SC-28） | 失敗のみ |
| 現パスワード検証（API `PATCH /auth/password`・S-20） | `password:<userId>` | 5 回 / 15 分（ログインと同じ変数） | 失敗のみ |
| 衛星同期（start / chunk / commit） | `sync:<apiTokenId>` | 120 回 / 分（`SYNC_RATE_LIMIT_MAX` / `SYNC_RATE_LIMIT_WINDOW_MS`） | 全要求（プロジェクト不一致で 403 になる要求も） |

- 超過は 429 `RATE_LIMITED` + `Retry-After: <秒>`（同期は message `too many sync requests`）。上限に達すると正しいパスワードでも 429。
- **予約してから検証する**（SEC-02）: パスワード検証の前に DO で 1 枠を原子的に予約し、上限なら 429。正しいパスワードなら枠を返す。並列要求でも上限を超えて検証されない。
  どちらかの上限で拒否した要求は、もう一方で取った枠も返す。
- 各キーの DO はウィンドウ終了時にアラームでストレージを消去する（キーが溜まらない）。
- DO に届かない場合は **fail-open**（要求を許可し `rate_limiter_unavailable` をログに出す）。PBKDF2 のコストが総当たりを遅くする。
- IP は `cf-connecting-ip`（無ければ `local`）。
- 代償: 第三者が 20 回失敗させると、対象アカウントは 15 分間ログインできない。
- ログイン失敗は `{"level":"warn","msg":"auth_failure","request_id":…,"email_hash":…,"ip_prefix":…,"at":…}` を `console.warn` に出す（永続の監査表は無い。Workers Logs で監査する）。
  生のメール・完全な IP は出さない（C3-04）: `email_hash` は有効な署名鍵から導いた鍵での HMAC-SHA256 の先頭 16 hex（`src/server/auth/login.ts` `pseudonymizeEmail`。
  大文字小文字・前後空白を無視し、同じメールは同じ値。メール欄に誤って入れたパスワードも読めない）、`ip_prefix` は IPv4 /24・IPv6 /48（`src/domain/ip.ts`）。
  調査手順と保持期間は [operations.md §7.1](operations.md#71-ログの保持と個人情報)。

---

## リクエスト本文の上限

`middleware/03.body-limit.ts`（SEC-03、SC-27）。ハンドラが読む前に拒否する。

| パス | 上限 | 超過時 |
|---|---|---|
| `/api/v1/auth/*`, `/api/v1/setup` | 64 KiB | 413、封筒 `VALIDATION_FAILED` / `request body too large`、`details: [{"path":"","msg":"request body exceeds <N> bytes"}]` |
| `/api/v1/projects/:pid/sync/:token/chunk` | 10 MiB | 同上 |
| その他の `/api/*` | 1 MiB | 同上 |
| ページアクション（`/api` 以外への POST 等） | 1 MiB | 413 `text/plain` |

`/api/*` もページアクションも同じ数え方（`hono/body-limit`）: `Content-Length` が上限超なら読まずに拒否し、長さの無い（chunked）本文は読みながら数えて上限を超えた時点で拒否する（ページアクションは C1-12 で対応）。
入力値の長さ・大きさの上限（`title` 200、各ステップ 10,000 文字、`parameters` 100 KiB、`metadata`・`source_ref` 10 KiB、`observed` 256 KiB、bulk の `ids` 100 件 × 64 文字など）は
`src/schemas/limit-values.ts` と各 API 文書を参照。

---

## セキュリティヘッダとキャッシュ

| ヘッダ | 付与 | 値 |
|---|---|---|
| `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy` | 全応答（`void.config.ts` の `routing.headers`） | `nosniff` / `same-origin` / `DENY` / `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| `Content-Security-Policy` | dev サーバ以外の全応答（`middleware/01.security.ts`） | `default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
| `Strict-Transport-Security` | dev サーバ以外の全応答（SEC-06） | `max-age=31536000; includeSubDomains`（preload なし） |
| `Cache-Control: private, no-store` | `/api/*` の全応答と、セッション Cookie 付き要求への HTML / JSON 応答 | — |
| `x-powered-by` | 削除 | — |

---

## セキュリティ不変条件

| 不変条件 | 保証手段 |
|---|---|
| テナント越境不可 | ガードが解決した組織 / プロジェクトで全クエリを絞る。他組織は 404、他プロジェクトのトークンは 403 |
| IDOR 不可 | 全リソースを `/projects/:pid/...` の下に置き、`pid` と ID の両方で引く |
| セッション固定不可 | ログイン成功時にセッション ID を再発行 |
| 失効セッション・トークンの素通り不可 | 認証述語に `expires_at > now` / `revoked_at IS NULL` を含める。プライマリから読む |
| トークン平文の漏洩不可 | SHA-256 のみ保存。ログ・履歴・エラーに含めない。発行応答は `no-store` |
| CSRF 不可 | SameSite=Lax + Origin 検査（ページ・Cookie 認証 API・未認証 API） |
| パスワード総当たりの抑制 | 予約型の DO レート制限（`(email, IP)`・email・ユーザー単位）+ PBKDF2 600,000 回 |
| 署名鍵の誤設定で認証が素通りしない | fail-closed（未設定・32 バイト未満・不正形式は 500） |
| 履歴改竄不可 | `test_case_history` は追記専用（UPDATE / DELETE しない） |
| viewer の越権不可 | 全 API ルート・ページのガードが `CAPABILITY_MIN_ROLE` の最低 role を要求 |
