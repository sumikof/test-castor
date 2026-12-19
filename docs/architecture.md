# TMS Web Service アーキテクチャ

TMS の構成・責務・横断方針の**正本**。判断の理由は [ADR](adr/README.md)、業務仕様は [data-model.md](data-model.md)・
[sync-protocol.md](sync-protocol.md)・[api-reference.md](api-reference.md)・[screens.md](screens.md) を参照。
Void 移行時の設計記録（レビュー指摘と対応、担当分割）は [migration/target-architecture.md](migration/target-architecture.md) に残してあるが、
現行の構成は本書が正であり、両者が食い違う場合は本書に従う。

## 1. プロダクト概要

Agentic QA プラットフォームは 4 つのサブシステムから成る。TMS Web Service（本リポジトリ）は**ハブ**で、
他の 3 つは疎結合な**衛星サービス**として TMS の公開 API（`/api/v1`）を呼ぶ。

```
  [Test Case Discovery]  衛星 — コード解析による仕様抽出
          │  sync start / chunk / commit（Bearer トークン）
          ▼
  ┌───────────────────────┐
  │  TMS Web Service       │ ◀── 本リポジトリ（ハブ）
  │  構造化テストケースの  │      テストケースの CRUD・同期取り込み・drift/stale 検知・
  │  管理・仕様マスター    │      レビュー UI・簡易履歴・最小認証
  └───────────────────────┘
          ▲            ▲
  [Agentic Test Gen]  [Self-Healing]   衛星 — テスト生成 / CI 連携自動修復（本リポジトリの対象外）
```

設計の要点: TMS 本体には LLM やコード解析を持ち込まず、構造化テストケースの CRUD Web サービスに徹する。
構造化テストケースのデータモデル（[data-model.md](data-model.md)）が全衛星の統一契約になる。

| 論点 | 決定 | 根拠 |
|---|---|---|
| テストケースの保持形式 | 構造化スキーマ（Gherkin・自然言語は派生ビュー） | 差分比較・自己修復は構造化が前提 |
| 衛星との境界 | 同期セッション方式（start / chunk / commit）。canonical への反映は commit だけ | [sync-protocol.md](sync-protocol.md) |
| 実行基盤 | Cloudflare Workers + D1 のみ（オンプレ Node ランタイムは廃止） | [ADR-0001](adr/0001-adopt-void.md), [ADR-0004](adr/0004-drop-onprem-node-runtime.md) |
| フレームワーク | Void 1.13（Vite 8 + Hono の Context）、UI は `@void/react` | ADR-0001, [ADR-0002](adr/0002-ui-react-pages-plain-forms.md) |
| データアクセス | `void/db`（Drizzle on D1）を業務モジュールから直接使う。ストレージ抽象なし | [ADR-0003](adr/0003-data-access-void-db.md) |
| 認証 | 自前（署名付きセッション Cookie・PBKDF2・SHA-256 API トークン）。Better Auth は不採用 | [ADR-0005](adr/0005-keep-custom-auth.md) |
| CSRF | Origin 検査（ページは Void 標準、API は自前ミドルウェア） | [ADR-0006](adr/0006-csrf-origin-checks.md) |
| API 契約 | `/api/v1` はバイト互換。検証は Zod を直接、エラーは独自封筒 | [ADR-0007](adr/0007-api-contract-and-validation.md) |
| レート制限 | Durable Object の固定ウィンドウカウンタ（全 isolate 共有） | [ADR-0008](adr/0008-rate-limiting-durable-state.md) |
| 定期処理 | `crons/maintenance.ts`（毎時） | [ADR-0009](adr/0009-maintenance-crons.md) |
| ツール・テスト | Node 24、oxlint/oxfmt、Vitest（unit + 実 D1）、回帰スイート | [ADR-0010](adr/0010-toolchain-and-testing.md) |
| ローカル開発 | Docker Compose 上の Void 開発サーバ（workerd） | [ADR-0011](adr/0011-docker-local-dev.md) |

## 2. 全体像

```
ブラウザ ──(HTML / ページデータ)──▶ pages/**             React SSR + ハイドレーション、loader / 名前付き actions
衛星エージェント・CLI ──(JSON)──▶ routes/api/v1/**     REST API・同期プロトコル
                                        │
                     middleware/01..05（§5: ヘッダ → API 封筒 → Origin 検査・本文上限 → セッション → セットアップ誘導）
                                        │
                                 src/server/**   業務モジュール（DB アクセス・認証・レート制限・同期パイプライン・直列化）
                                        │          └─ src/domain/**  純粋ロジック（DB・Void 非依存）
                                 void/db (Drizzle) ── D1（binding DB）
crons/maintenance.ts（毎時） ─────────▶ src/server/maintenance.ts
src/server/rate-limit.ts ──RPC──▶ durable-objects/rate-limiter.ts（binding RATE_LIMITER）
```

本番は 1 つの Cloudflare Worker（`tms-web-service`）で、D1 データベース `tms`、Durable Object クラス
`RateLimiterDurableObject`、Cron Trigger `0 * * * *` を持つ（[deployment.md](deployment.md)）。

## 3. ディレクトリ構成と責務

| パス | 責務 | 依存してよいもの |
|---|---|---|
| `void.config.ts` | Worker 名・互換日付、D1 バインディング（`migrations_dir: 'db/migrations'`, `migrations_table: 'd1_migrations'`）、静的セキュリティヘッダ（`routing.headers`）、head 既定値、`typedRoutes` | — |
| `void.lock.json` | Void が記録するリソース ID と Durable Object マイグレーション履歴（コミットする。手で並べ替えない） | — |
| `env.ts` | 環境変数スキーマ（`void/env`）。変数名と既定値の正本 | zod |
| `vite.config.ts` | `voidPlugin({ persistTo })`, `voidReact()`、dev サーバのホスト・ポート | — |
| `db/schema.ts` | Drizzle テーブル定義（DB 型の正本。`@schema` で import） | `void/schema-d1` |
| `db/migrations/` | SQL マイグレーション（0000–0002 は旧 `migrations/` から内容不変で移動、以降は `void db generate` で追加） | — |
| `db/seed/` | 開発用シード（`dev.sql`）と Docker のエントリポイント（`dev-start.sh`） | — |
| `middleware/NN.*.ts` | 全要求共通の横断処理（§5） | `src/server/**` |
| `routes/api/v1/**` | API ハンドラ。薄く保つ: ガード → 入力検証 → 業務関数 → 直列化 | `src/server/**`, `src/schemas/**`, `src/domain/**`（純粋関数のみ） |
| `pages/**` | 画面。`*.tsx` が表示、同名の `*.server.ts` が `loader` と名前付き `actions` | `*.server.ts`: `src/server/**`, `src/ui/server/**`。`*.tsx`: `src/ui/**`, `src/schemas/**` |
| `crons/`, `durable-objects/` | Void 規約のエントリ（cron、Durable Object クラス） | `src/server/**` |
| `src/server/**` | 業務モジュール: DB アクセス、認証（`auth/`）、レート制限、同期パイプライン（`sync/`）、メンテナンス、直列化 | `void/db`, `void/env`, `@schema`, `src/domain`, `src/schemas` |
| `src/domain/**` | 純粋関数（状態機械、PATCH 正規化、Gherkin、diff、履歴差分、カーソル、同期結果の分類）。I/O 禁止 | 標準ライブラリのみ |
| `src/schemas/**` | Zod: API 入出力契約、列挙、エラーコード表。上限値 `LIMITS` は zod を含まない `limit-values.ts`（クライアントはこちらだけを import する。C1-03） | zod |
| `src/ui/**` | 共有 React コンポーネント（`components/`）、表示用の純粋ヘルパ、`app.css`。`src/ui/server/**` はローダ/アクション専用のヘルパ（コンポーネントから import しない） | react, `@void/react`, `src/schemas`, `src/domain` |
| `public/` | 静的ファイル（`logo.svg`） | — |
| `tests/unit/**`, `tests/db/**` | `npm test` の 2 プロジェクト（§9） | — |
| `tests/regression/**`, `tests/security/**` | 実サーバに対するブラックボックス回帰スイートとセキュリティプローブ（§9） | — |

依存方向: `routes | pages | middleware | crons → src/server → src/domain`。`src/domain` と `src/schemas` は Void にも DB にも依存しない。
クライアントに配信されるコード（`pages/*.tsx` と `src/ui/**` のうち `server/` 以外）は `src/server/**`・`void/db`・`void/env` を import せず、
`src/schemas/` からは zod を含まないモジュール（`limit-values.ts`・`enums.ts`）だけを import する（zod がブラウザのバンドルに入るため）。
この規則は `oxlint.config.ts` の `no-restricted-imports`（対象 `pages/**/*.tsx`・`src/ui/**`（`src/ui/server/**` を除く）・`src/domain/**`、`import type` は可）が `npm run lint` で強制する（C2-04）。
C3-07 で対象を広げた: クライアントコードはページ自身の `./x.server`（ローダ・アクション）・`@schema`（Drizzle スキーマ）・`drizzle-orm` も値で import できない。
`src/domain/**` はさらに `void`・`void/*`・`@void/*` を、`src/schemas/**` は `void`・`@void/*`・`void/db`・`void/env`・`@schema`・`drizzle-orm`・サーバモジュールを import できない（zod は可）。
`console.*` は `src/server/log.ts` 以外では `no-console` が lint エラーにする（C3-08。ログは `log()` だけで出す）。

## 4. 横断方針

### 4.1 エラー
- API の想定内エラーは `src/server/errors.ts` の `ApiError(code, message, details?, { headers?, status? })` だけで表す。
  `code` は `src/schemas/errors.ts` の `ERROR_CODES`（13 種）で、HTTP ステータスと `retryable` は同ファイルの表が決める。
- `/api/*` では `middleware/02.api-errors.ts` が `ApiError`・`HTTPException(401/403/404)`・未捕捉例外（→ 500 `INTERNAL`、詳細はログのみ）・
  未定義ルート（→ 404 JSON）を封筒 `{error:{code,message,details?,retryable}}` に変換する。`details` は無いとき**キーごと出さない**。
- ページでは `HTTPException(403/404)` を投げ、`pages/_error.tsx` / `pages/_not-found.tsx` が旧 UI と同じ testid の画面を出す。
  ページアクションのフィールド検証エラーは Void の `ValidationError`（§8.2）。

### 4.2 認証・認可（詳細: [auth-security.md](auth-security.md)）
- `middleware/04.session.ts` が署名付きセッション Cookie を 1 回だけ解決し、`c.get('currentUser')` とページ向けの `shared.currentUser`（公開フィールドのみ）を設定する。
  Bearer トークン付きの要求は Cookie を一切見ない。
- ガードは `src/server/auth/guards.ts`: API は `requireApiActor(c, { auth: ['session' | 'token'], role })` + `resolveProject(actor, pid)`、
  ページは `requirePageUser(c, capability)` + `requirePageProject(user, pid)`。ロールの最低要件は `src/domain/rbac.ts` の能力表 `CAPABILITY_MIN_ROLE` が唯一の正本で、API ガード・ページガード・UI の出し分け（`useCapabilities().allows()`）が同じ表を読む。
- Cookie 認証・未認証の API 変更要求は Origin 検査（`middleware/03.api-origin.ts`）、ページアクションは Void 標準の Origin 検査。

### 4.3 入力検証
- API: `parseJsonBody(c, schema)` / `parseInput(schema, value)`（`src/server/validation.ts`）。失敗は 422 `VALIDATION_FAILED`、`details` は `[{path,msg}]`。
  JSON の Content-Type で本文が空・不正なら 422（`malformed JSON body`）、JSON 以外の Content-Type は `{}` として検証する。未知キーは Zod が捨てる。
  Void の `withValidator` は使わない（400 と独自形式になるため。ADR-0007）。
- ページアクション: `readForm(c)` でフォームを読み、Zod で検証し、失敗時は `ValidationError({field: message})`。UI は trim する、API は trim しない。
- 本文サイズは `middleware/03.body-limit.ts` が読む前に制限する（§5）。

### 4.4 DB（D1）
D1 固有の制約に対する実装規約（`tests/db/d1-patterns.test.ts` が実 D1 で固定している）:

| ID | 規約 |
|---|---|
| G-01 | 1 文あたりの bind 変数は 100 個まで。一括 INSERT と大きな `IN (…)` は `src/server/db-utils.ts` の `chunk()` / `maxRowsPerInsert()` で分割する |
| G-02 | `UPDATE … LIMIT` / `DELETE … LIMIT` は使わない（本番 D1 が拒否する。Miniflare は受け付けるのでローカルで通っても不可）。`WHERE rowid IN (SELECT rowid … LIMIT n)` を使う |
| G-03 | 楽観ロック（OCC）は `db.batch([UPDATE … WHERE version = ?, 影響行がある時だけ履歴を INSERT])` を 1 バッチで送り、影響行数（`meta.changes`）で競合を判定する。`version = version + 1` は SQL 側で計算する |
| G-04 | 同期 commit は committed-JOIN フェンス: 観測は `sync_sessions.status = 'committed'`（または処理中の自セッション）と JOIN した行だけを canonical 判定に使い、未確定セッションの観測を混ぜない |
| G-05 | 複数回の呼び出しに分けて進める（ウィンドウ化した）UPDATE は、処理済みの行が述語から外れる自己除外述語を必ず持つ（SQLite は同値 UPDATE も `changes` に数えるため、無いと永遠に `more: true` になる） |

- 原子性が必要な複数文は `db.batch([...])`（D1 では暗黙のトランザクション）。`db.run(sql\`…\`)` はバッチに入れられないので、バッチ内はクエリビルダか `sql` 断片を埋め込んだビルダを使う。
- 資格情報付きの要求（Cookie・Bearer）は `setSession('first-primary')` で D1 プライマリから読む（失効済みセッション・トークンをレプリカ遅延で受理しない）。
- 時刻は epoch ms の INTEGER。現在時刻は `src/server/clock.ts` の `now()` 経由（テストで固定できる）。

### 4.5 設定
- 全変数を `env.ts` に宣言する（名前と既定値の一覧は [README](../README.md#環境変数) と [development.md §3.1](development.md#31-環境変数アプリ)）。
  数値は未設定・空・非数値・0 以下なら既定値。
- `src/server/config.ts` の `getConfig()` が数値設定を、`getSigningKeys()` が `SESSION_SIGNING_KEYS` / `SESSION_ACTIVE_KEY_ID` を返す。
  署名鍵は最初に使う時に解析・検証し（JSON オブジェクト、secret は 32 バイト以上、数字だけの鍵 ID 禁止、複数鍵なら active 必須）、不正・未設定なら `ConfigError`（fail-closed）。
- `SESSION_SIGNING_KEYS` は `env.ts` で optional 宣言になっている（Void 1.13 の dev の不具合回避。ADR-0001）。そのため `void deploy` は未設定を検出しない — 本番では必ず secret を設定する（[deployment.md](deployment.md)）。
- `getSetupToken()` が初期セットアップの秘密 `SETUP_TOKEN` を返す（未設定・32 バイト未満は `null` = セットアップ拒否。fail-closed、開発用フォールバックなし）。
  照合は `src/server/setup.ts` の `verifySetupToken()`（SHA-256 後の定数時間比較）で、API とページが共有する（ADR-0012）。同じく optional 宣言。

### 4.6 セキュリティヘッダ・キャッシュ
- `void.config.ts` の `routing.headers` が全応答に `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` を付ける。
- `middleware/01.security.ts` が `x-powered-by` を消し、dev サーバ以外では `Content-Security-Policy`（§8.8）と `Strict-Transport-Security: max-age=31536000; includeSubDomains` を付け、
  `/api/*` の全応答とセッション Cookie 付き要求への HTML/JSON 応答に `Cache-Control: private, no-store` を付ける。

### 4.7 ログ
アプリのログはすべて `src/server/log.ts` の `log(level, msg, fields)` で出す: JSON 1 行 `{"level","msg","request_id",…fields}` を `console.log` / `warn` / `error` に出す（Workers Logs で収集）。
`msg` はイベント名、`request_id` は要求の `cf-ray` ヘッダ（無い、または 128 文字超・`[0-9A-Za-z-]` 以外を含むなら乱数 UUID。C3-05。cron は実行ごとの乱数）で、`middleware/00.request-context.ts` が AsyncLocalStorage で要求全体に付ける（C2-07）。
イベント: `maintenance_run`（cron の結果）、`auth_failure`（ログイン失敗。メールの擬似 ID `email_hash` と丸めた IP `ip_prefix`。C3-04）、`api_unhandled_error`（API の 500 の原因）、`page_unhandled_error`（ページの 500。1 要求 1 行）、
`rate_limiter_unavailable`（DO 呼び出し失敗。fail-open した）、`token_last_used_update_failed`。トークン平文・パスワード・署名鍵・Cookie・要求本文・クエリ文字列はログに出さない。
ページの GET ローダーの例外は Void のエラーバウンダリがページハンドラ内で描画する（例外そのものは Void が `console.error` に出す）ため、`page_unhandled_error` は method・path・status だけを持つ。例外がミドルウェアまで届いた場合（アクションなど）は `error`（name・message・stack）も付く。
例外は `errorFields()` で整形する（C3-03）: name・message（500 文字まで）・stack のフレーム・直接の cause の name と message だけ。
Drizzle の `DrizzleQueryError` は message に `params: <バインド値>` を含むので、message と stack の先頭行を `Failed query: <SQL>`（プレースホルダのみ）に置き換え、
バインド値（メール・パスワードハッシュ・セッション ID・本文）は出さない。D1 の理由（例 `UNIQUE constraint failed: users.organization_id, users.email`）は `cause` に残る。
ただし Void 自身が `console.error` に出す GET ローダーの例外（上記）はこの整形を通らない。

## 5. リクエスト処理とミドルウェア順序

`middleware/` のファイルは番号順に実行される。

| 順 | ファイル | 処理 |
|---|---|---|
| 0 | `00.request-context.ts` | 要求 ID（`cf-ray` か乱数）をその要求の全ログ行に付け、API 以外の 500 を `page_unhandled_error` として 1 行ログに出す（§4.7） |
| 1 | `01.security.ts` | 応答後処理: `x-powered-by` 除去、本番のみ CSP・HSTS、`Cache-Control: private, no-store`（§4.6） |
| 2 | `02.api-errors.ts` | `/api/*` の例外・未定義ルートをエラー封筒に変換（§4.1） |
| 3 | `03.api-origin.ts` | `/api/*` の POST/PUT/PATCH/DELETE で Bearer 無しの要求に Origin 検査。`Origin` が自オリジンと不一致（`null` を含む）または `Sec-Fetch-Site` が `same-origin`/`none` 以外なら 403 `FORBIDDEN`。`X-CSRF-Token` ヘッダは無視する |
| 3 | `03.body-limit.ts` | 本文サイズ上限。`/api/*` は `hono/body-limit` で認証系 64 KiB・同期 chunk 10 MiB・その他 1 MiB（超過は 413 + 封筒）。ページアクションへの POST は既定 1 MiB（詳細は [auth-security.md](auth-security.md#リクエスト本文の上限)） |
| 4 | `04.session.ts` | セッション Cookie の解決（`currentUser`・`sessionStatus`・`shared.currentUser`）。`/api/v1/health` は対象外 |
| 5 | `05.setup-redirect.ts` | `/`・`/login`・`/setup` の GET だけ: 組織 0 件なら `/setup` へ、作成済みなら `/setup` を `/login` へ 302（組織ありは isolate 内でキャッシュ） |

2 つの `03.*` は互いに独立（どちらも拒否するだけ）なので順序に意味はない。ページアクションのクロスオリジン POST は Void 自身が 403 で拒否する。

## 6. 画面と URL

URL・`data-testid`・リダイレクト先・フラッシュ文言は旧 UI と同じ（回帰スイートの契約）。旧 HTMX 断片 URL（`/tabs/:tabName` 等）は廃止し、タブは `?tab=` クエリで切り替える。
画面ごとの名前付きアクション（POST 先）は [screens.md](screens.md#実装の対応表pages-と名前付きアクション) の対応表を参照。

| 画面 | URL | ページファイル |
|---|---|---|
| S-01 初期セットアップ | `/setup` | `pages/setup.*` |
| S-02 ログイン / ログアウト | `/login`, `POST /logout?logout` | `pages/login.*`, `pages/logout.*` |
| S-06/07 プロジェクト一覧・作成 | `/projects`, `/projects/new` | `pages/projects/index.*`, `pages/projects/new.*` |
| S-08/15 テストケース一覧・一括操作 | `/projects/:pid/testcases`, `…/bulk-confirm` | `pages/projects/[pid]/testcases/index.*`, `bulk-confirm.*` |
| S-09 テストケース作成 | `…/testcases/new` | `pages/projects/[pid]/testcases/new.*` |
| S-10/12/13/14 詳細・Diff・Gherkin・履歴 | `…/testcases/:id?tab=…` | `pages/projects/[pid]/testcases/[id]/index.*` |
| S-11 編集 | `…/testcases/:id/edit` | `pages/projects/[pid]/testcases/[id]/edit.*` |
| 状態変更・fingerprint 採用の確認 | `…/:id/status-confirm`, `…/:id/accept-fingerprint-confirm` | 同ディレクトリの `status-confirm.*`, `accept-fingerprint-confirm.*` |
| S-16/17 API トークン | `/projects/:pid/tokens`, `…/tokens/new`, `…/tokens/:id/revoke-confirm` | `pages/projects/[pid]/tokens/**` |
| S-18/19 ユーザー管理 | `/admin/users`, `/admin/users/new`, `/admin/users/:id/edit` | `pages/admin/users/**` |
| S-20 プロフィール | `/profile` | `pages/profile.*` |
| エラー | 403 / 404 / 500 | `pages/_error.*`, `pages/_not-found.*` |

`/` はログイン状態に応じて `/projects` か `/login` へ 302 する（`pages/index.server.ts`）。

## 7. API

`/api/v1/**` の 31 エンドポイント + `GET /api/v1/health`。一覧・共通仕様は [api-reference.md](api-reference.md)、同期は [sync-protocol.md](sync-protocol.md)。
ルートハンドラの形は全エンドポイント共通:

```ts
export const PATCH = defineHandler(async (c) => {
  const actor = await requireApiActor(c, { auth: ['session'], role: CAPABILITY_MIN_ROLE['testcase.write'] });
  const project = await resolveProject(actor, c.req.param('pid') ?? '');
  const input = await parseJsonBody(c, patchTestCaseInput);
  const result = await updateTestCase(/* … */);          // src/server/**
  if (result.kind === 'conflict') throw new ApiError('OCC_CONFLICT', 'version mismatch');
  return c.json(toTestCaseJson(result.testCase));      // src/server/serializers.ts
});
```

## 8. UI パターン

Void 1.13.1 / @void/react 1.13.1 で `vite dev` と `vite build && vite preview` を curl と Playwright（JS 有効・無効）で確認した結果に基づく。
`pages/**` はこのパターンに従う。

### 8.0 前提（全パターン共通）
- 変更系フォームは**プレーンフォーム** `<form method="post" action="?<アクション名>">`（共通部品 `ValidatedForm`）。`useForm`/`<Form>` は JS 必須なので使わない。
- **JS 有効時もクライアントルータはプレーンフォームを横取りしない**（POST は毎回通常のページ遷移）。JS 有無で挙動が同じなので、テストも同じ期待値でよい。`<Link>` の GET 遷移だけクライアントルータが処理する。
- アクションが値を返さない（または `ValidationError` を投げる）と、**同じ POST 要求の中でローダが再実行され**、ページが 200 で描画される。URL は `?<アクション名>` 付きのまま。
- ローダは POST の再描画でも、`<Link>` のプリフェッチでも呼ばれる。**ローダは副作用を持たない**（書き込み・Cookie 変更・フラッシュの消費をしない）。
- Void の `defer`（ストリーミング）は使わない（CSP とテストの単純さのため）。
- 別オリジンからのページ POST は Void が 403 で拒否する。
- `data-testid` は [screens/](screens/) のカタログと回帰スイートの契約。変更するときは両方を更新する。

### 8.1 名前付きアクション + 303 PRG
```ts
// pages/projects/new.server.ts
export const actions = {
  create: defineHandler(async (c) => {
    // …検証・作成…
    return c.redirect(`/projects?flash=project_created#project-${project.id}`, 303);
  }),
};
```
フラッシュは `?flash=<固定キー>`（`src/ui/flash.ts` の `FLASH_MESSAGES`）。名前などの動的な値はクエリに載せず、ローダが ID から解決する（B-19）。

### 8.2 検証エラー: フィールドエラー + 入力値の再表示
アクションは入力値を `formState()`（`src/ui/server/page.ts`。要求コンテキストをキーにした WeakMap）に保存してから `ValidationError` を投げる。
ローダはそれを props に載せ、コンポーネントは `ErrorsContext` からエラーを読む。
```ts
// *.server.ts
const form: FormState<{ name: string }> = formState();
export const loader = defineHandler((c) => ({ values: form.get(c) /* 検証エラー時だけ値が入る */ }));
export const actions = {
  create: defineHandler(async (c) => {
    const body = await readForm(c);
    const values = { name: formString(body, 'name') };
    if (values.name.trim() === '') form.fail(c, { name: '名前を入力してください' }, values);
    // …作成…
    return c.redirect('/items?flash=created', 303);
  }),
};
```
```tsx
const errors = useContext(ErrorsContext) ?? {};
<input name="name" defaultValue={props.values?.name ?? ''} aria-invalid={errors.name ? true : undefined} />
```
結果: 200、URL `?create`、エラー文言と入力値が再表示される（JS 有無とも）。パスワード欄は再表示しない。

### 8.3 楽観ロック競合: 200 + バナー + 利用者の編集内容
競合時、アクションは利用者の編集内容を `formState` に保存して何も返さない（→ ローダ再実行で 200）。
ページは `occ-conflict-banner` を出し、入力欄は利用者の編集内容、hidden の `version` はローダが読んだ最新値にする（再送すると意図的に上書きできる）。

### 8.4 POST 応答での一回限りの秘密（平文トークン）
トークン発行アクションは平文を `formState` に保存し、`Cache-Control: no-store` を付けてリダイレクトせずに 200 で描画する。
平文は URL・履歴・フラッシュに残らない。

### 8.5 アクション専用ページ（`POST /logout`）
`.server.ts` だけのページはルートとして登録されないため、`pages/logout.tsx`（`null` を返す）を置き、GET はローダで 404 にする。
ログアウトは `POST /logout?logout` → 303 `/login` + セッション Cookie 削除。ヘッダのフォームは `<form method="post" action="/logout?logout">`。

### 8.6 アクションからの 403
- ローダで `HTTPException(403)` → `pages/_error.tsx` が 403 で描画される（`page-403-title` / `page-403-message`）。
- アクションで `HTTPException(403)` を投げるとエラーコンポーネントは使われず `403 text/plain` になる（Void はエラーコンポーネントを GET/HEAD にしか使わない）。
- そのため権限ガードはローダとアクションの両方で行い、アクションで権限不足を検出したら**同じパスの GET へ 303** し、GET 側のローダが 403 ページを出す（`requirePageUser` がこの挙動）。
  未ログインは 302 `/login?flash=session_expired`。

### 8.7 JS 有効時の挙動
| 操作 | JS 無効 | JS 有効 |
|---|---|---|
| プレーンフォーム POST | 通常遷移 | 同じく通常遷移 |
| `<Link>` | 通常遷移 | クライアント遷移（ローダデータのみ取得） |
| 検証エラー | 200 再描画（`?action` URL） | 同じ |
| コピー・パラメータ行追加・タグ | SSR で既定数の入力欄を描画（JS 無しでも送信可能） | React の state で操作 |

### 8.8 CSP（本番）
本番 HTML に実行可能なインラインスクリプトは無い（ページデータは `<script type="application/json">`）。Void のクライアントは `style` 属性を書くため
`style-src-attr 'unsafe-inline'` だけ許可する。最終値は `middleware/01.security.ts` の `CONTENT_SECURITY_POLICY`（dev サーバでは送らない）。
インラインの `<script>`/`<style>` 要素と外部オリジンの資源は使わない（スタイルは `src/ui/app.css` を `pages/layout.tsx` で import）。

## 9. テスト戦略

| 層 | 場所 | 実行 | 内容 |
|---|---|---|---|
| 単体 | `tests/unit/` | `npm test`（vitest project `unit`） | 純粋ロジック、スキーマ、署名・パスワード、ミドルウェア関数、DO の窓計算 |
| DB | `tests/db/` | `npm test`（project `db`） | `vi.mock('void/db')` で Miniflare の実 D1 + 全マイグレーションに差し替え、業務モジュールを実行 |
| 回帰（API / UI） | `tests/regression/` | `npm run test:regression` | 新しい `vite dev`（空の D1）に対するブラックボックス HTTP テストと Playwright E2E（JS 無効・390px 幅を含む）。移行前の旧アプリで合格させたものをそのまま適用 |
| セキュリティプローブ | `tests/security/probe.sh` | 手動 | SEC-01..07 の再発検知（本番ビルドの CSP/HSTS を含む） |

手順は [development.md §4](development.md#4-品質チェックとテスト)。

## 10. 未実装・既知の制約

意図的に未実装のもの（設計文書には残っている）:

| 項目 | 現状 |
|---|---|
| S-03/S-04 セルフサービスのパスワードリセット | 未実装（メール基盤が必要）。管理者リセット（S-19、`POST /api/v1/users/:id/reset-password`）で代替。`POST /api/v1/auth/password-reset-request` は 404 |
| S-05 ダッシュボード、S-21 レポート/CSV | 未実装。ログイン後は S-06 プロジェクト一覧 |
| テストケースのフリーテキスト検索・ソート | 未実装（S-08 のフィルタは実装済み） |
| Gherkin のファイルエクスポート | 未実装（表示とコピーは実装済み） |
| re-adopt（human → machine 復帰） | 未実装（[data-model.md](data-model.md) の `[※MVP後]`） |
| ユーザー無効化 | 未実装（S-19 のボタンは disabled で描画） |
| Idempotency-Key のメモ化 | ヘッダは受理するだけ。冪等性は一意制約と冪等な WHERE で担保（[api-reference.md](api-reference.md#冪等性)） |
| Queues / KV キャッシュ / Smart Placement | 未使用 |

受容している制約:

- 組織は 1 つだけ（`POST /api/v1/setup` は一度きり）。ログインの email 検索は組織をまたいで行う（B-03）ため、複数組織化するときはログインの設計変更が必要。
- `test_case_history` はパージしない（追記専用の監査ログ。保持方針が決まっていない）。
- ログインは 15 分あたり email 単位 20 回の失敗で、第三者が対象アカウントを最大 1 窓ロックできる（SC-28 の代償）。
- レート制限の Durable Object に届かない場合は fail-open（ADR-0008）。
- 旧形式（反復回数の少ない PHC）のハッシュを持つアカウントは、誤パスワード時の応答が速く、既知メールかどうかを推測され得る（透過再ハッシュの性質）。

## 11. 関連ドキュメント

| ドキュメント | 内容 |
|---|---|
| [development.md](development.md) | ローカル実行・テスト・トラブルシュート |
| [deployment.md](deployment.md) | Cloudflare へのデプロイ・secret・初回カットオーバー・ロールバック |
| [operations.md](operations.md) | 定期メンテナンス・D1 の容量と制約・マイグレーション運用 |
| [auth-security.md](auth-security.md) | 認証・認可・CSRF・レート制限・本文上限・ヘッダ |
| [data-model.md](data-model.md) | エンティティ・状態機械 |
| [api-reference.md](api-reference.md), [apis/](apis/) | REST API |
| [sync-protocol.md](sync-protocol.md) | 衛星同期プロトコル |
| [screens.md](screens.md), [screens/](screens/), [usecase.md](usecase.md) | 画面・ユースケース |
| [data-migration.md](data-migration.md) | 旧オンプレ SQLite → D1 のデータ移行 |
| [adr/](adr/README.md) | 設計判断の記録 |
| [migration/](migration/) | Void 移行の記録（旧機能目録・対応表・調査・設計記録） |
| [quality/](quality/) | 品質評価・セキュリティ評価・検証ログ |

ID の出典: `B-xx`（移行時に直した旧実装の不具合）は [migration/feature-inventory.md](migration/feature-inventory.md)、`SC-xx`（意図的な契約変更）は [migration/feature-mapping.md](migration/feature-mapping.md)、`SEC-xx` は [quality/security-assessment.md](quality/security-assessment.md)、`C1-xx` は [quality/cycle-1-evaluation.md](quality/cycle-1-evaluation.md)。`D-01`〜`D-14`（MVP 時の仕様判断）は削除済みの旧 MVP 設計書（`docs/superpowers/`）と旧 `docs/HANDOVER.md` に由来し、原文は git 履歴で参照できる（`git log --all -- docs/superpowers docs/HANDOVER.md`）。
