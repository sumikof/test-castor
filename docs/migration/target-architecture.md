# 目標アーキテクチャ（Void 移行設計書）

正本: 判断理由は `docs/adr/`、業務仕様と受け入れ基準は `docs/migration/feature-inventory.md`、Void の検証結果は `docs/migration/void-research.md`。
移行完了後は本書の内容を `docs/architecture.md` に統合する。

## 1. 全体像

```
ブラウザ ──(HTML/ページデータ)──▶ pages/**  (React SSR + ハイドレーション、loader / actions)
衛星エージェント・CLI ──(JSON)──▶ routes/api/v1/**  (REST・同期プロトコル)
                                     │
                         middleware/ (セキュリティヘッダ → API エラー封筒 → セッション → セットアップ誘導)
                                     │
                              src/server/**  業務モジュール（DB アクセスを含む）
                                     │            └─ src/domain/** 純粋ロジック（DB・Void 非依存）
                              void/db (Drizzle) ── D1
crons/maintenance.ts ─▶ src/server/maintenance.ts
durable-objects/rate-limiter.ts ◀─ src/server/rate-limit.ts
```

## 2. ディレクトリ構成と責務

| パス | 責務 | 依存してよいもの |
|---|---|---|
| `env.ts` | 環境変数スキーマ（`void/env`） | — |
| `void.config.ts` | D1 バインディング（`migrations_dir`, `migrations_table: 'd1_migrations'`）、head 既定値、Worker 設定 | — |
| `vite.config.ts` | `voidPlugin({ persistTo })`, `voidReact()`、lint 設定 | — |
| `db/schema.ts` | Drizzle テーブル定義（DB 型の正本） | drizzle-orm |
| `db/migrations/` | 0000–0002（旧 `migrations/` を内容不変で移動）+ 以降の追加分 | — |
| `middleware/NN.*.ts` | 全要求共通の横断処理 | `src/server/**` |
| `routes/api/v1/**` | API ハンドラ（薄い: 認証ガード → 入力検証 → 業務関数 → 直列化） | `src/server/**`, `src/schemas/**` |
| `pages/**` | 画面。`*.server.ts` に loader/actions、`*.tsx` に表示 | `src/server/**`（server.ts のみ）, `src/ui/**` |
| `crons/`, `durable-objects/` | Void 規約のエントリ | `src/server/**` |
| `src/server/**` | 業務モジュール。DB アクセス、認証、レート制限、同期パイプライン、直列化 | `void/db`, `void/env`, `src/domain`, `src/schemas`, `@schema` |
| `src/domain/**` | 純粋関数（状態機械・Gherkin・diff・履歴差分・カーソル）。I/O 禁止 | なし（標準ライブラリのみ） |
| `src/schemas/**` | Zod: API 入出力契約・制限値・列挙・エラーコード | zod |
| `src/ui/**` | 共有 React コンポーネント（フォーム部品、バッジ、ページネーション、フラッシュ表示） | react, `@void/react` |
| `tests/unit/**` | 純粋ロジックの単体テスト | — |
| `tests/db/**` | `void/db` を Miniflare 実 D1 に差し替えた業務モジュールテスト | — |
| `tests/regression/**` | 実装非依存の HTTP 回帰 + Playwright E2E | — |

依存方向: `routes|pages|middleware|crons → src/server → src/domain`。`src/domain` と `src/schemas` は Void にも DB にも依存しない。

## 3. 横断方針

### 3.1 エラー
- `src/server/errors.ts` に `ApiError(code, message, details?)`。`code` は `src/schemas/errors.ts` の ERROR_CODES（13 種、`status` と `retryable` を表で保持）。
- `/api/*` では `middleware/` のエラーハンドラが `ApiError`・未捕捉例外（→ 500 `INTERNAL`、詳細はログのみ）・未定義ルート（→ 404 JSON）を封筒に変換する。`details` は無いとき**キー自体を出さない**。
- ページでは `HTTPException(403/404)` を投げ、`pages/_error.tsx` / `_not-found.tsx` が旧 UI と同じ testid の画面を出す。

### 3.2 認証・認可
- `middleware/` で署名付きセッション Cookie を検証し `c.set('currentUser', …)`、ページ向けに `shared.currentUser` を設定。
- `src/server/auth/guards.ts`: `requirePageUser(c, role?)`（未ログイン → `/login` へ 303、権限不足 → 403）、`requireApiActor(c, { allow: ['session','token'], role })`（401/403 封筒）。
- RBAC はロール能力表（feature-inventory §3.9）を 1 か所（`src/server/auth/rbac.ts`）で定義。
- Cookie 認証の API 変更要求は Origin 検査（ADR-0006）。

### 3.3 入力検証
- API: `parseInput(schema, value)`（Zod、失敗で `VALIDATION_FAILED` 422、`details` は issue 一覧）。
- ページアクション: `formData` を読み、Zod で検証し、失敗時は `ValidationError({field: message})`。UI は trim、API は trim しない（G-10）。

### 3.4 DB
- `db.batch([...])` で原子更新し、`results[i].meta.changes`（または同等）で競合判定。
- bind 変数 100 上限: 一括 INSERT / IN はチャンク分割（`src/server/db-utils.ts` の `chunk()`）。
- `UPDATE/DELETE … LIMIT` 禁止。ウィンドウ更新は自己除外述語を持たせる（G-02, G-05）。
- 時刻は epoch ms（`Date.now()` は `src/server/clock.ts` 経由でテスト時に固定可能）。

### 3.5 設定
- `env.ts` に全変数を宣言（既存名と既定値を維持）。`src/server/config.ts` が `void/env` を読み、`SESSION_SIGNING_KEYS` を解析・検証（数字のみの鍵 ID 禁止、`__proto__` 等の拒否、複数鍵時は `SESSION_ACTIVE_KEY_ID` 必須）。未設定時は fail-closed。

### 3.6 セキュリティヘッダ
全応答に `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy`（self 基本。Void のインラインハイドレーションスクリプトに必要な範囲のみ許可）を付与し、`x-powered-by` を除去。認証済み HTML/API は `Cache-Control: private, no-store`。

## 4. 画面と URL（旧と同一）
feature-inventory §2 の URL・testid・リダイレクト・フラッシュ文言を維持する。HTMX 断片 URL（`/tabs/:tabName` 等）は廃止し、`?tab=` クエリでページ遷移する。

| 画面 | ページファイル |
|---|---|
| S-01 `/setup` | `pages/setup.tsx` + `.server.ts` |
| S-02 `/login`, `POST /logout` | `pages/login.*`, `pages/logout.server.ts`（action） |
| S-06/07 `/projects`, `/projects/new` | `pages/projects/index.*`, `pages/projects/new.*` |
| S-08/15 一覧・一括 | `pages/projects/[pid]/testcases/index.*`, `bulk-confirm.*` |
| S-09 作成 | `pages/projects/[pid]/testcases/new.*` |
| S-10/12/13/14 詳細・タブ | `pages/projects/[pid]/testcases/[id]/index.*` |
| S-11 編集 | `pages/projects/[pid]/testcases/[id]/edit.*` |
| 状態変更/fingerprint 確認 | `pages/projects/[pid]/testcases/[id]/status-confirm.*`, `accept-fingerprint-confirm.*` |
| S-16/17 トークン | `pages/projects/[pid]/tokens/**` |
| S-18/19 ユーザー | `pages/admin/users/**` |
| S-20 プロフィール | `pages/profile.*` |

## 5. 意図的な仕様変更（要約。詳細と影響は `docs/migration/feature-mapping.md`）
- オンプレ Node ランタイム廃止（ADR-0004）。
- CSRF: トークン → Origin 検査（ADR-0006）。
- レート制限を全 isolate 共有に（ADR-0008）、パスワード変更にも適用（B-20）。
- 既知バグ修正: B-01（Node 側の消滅で解消）, B-02, B-07, B-08, B-09, B-15, B-19, B-21, B-24, B-25, B-28。

## 6. 実装タスク分割（担当ファイル）

| タスク | 担当 | 書き込み範囲 |
|---|---|---|
| P0 基盤 | Platform | ルート設定一式, `db/`, `env.ts`, `src/server/{config,errors,clock,db-utils}.ts`, `middleware/01-02`, Docker, `tests/db/` ハーネス、旧ファイル削除 |
| B1 認証・管理系 | Backend A | `src/server/auth/**`, `src/server/{users,projects,tokens,setup,rate-limit}.ts`, `durable-objects/`, `middleware/03+`, `routes/api/v1/{setup,auth,users,projects}/**`, tokens API |
| B2 テストケース・同期 | Backend B | `src/domain/**`, `src/schemas/**`(testcase/sync), `src/server/{testcases,history,sync/**,maintenance,serializers}.ts`, `routes/api/v1/projects/[pid]/{testcases,sync}/**`, `crons/` |
| F1 画面 | Frontend | `pages/**`, `src/ui/**`, `public/app.css` |
| Q 検証 | QA & Security | `tests/**`（regression は共有、単体/DB テストは各実装者が自分のモジュール分を書く） |
| R レビュー | Independent Reviewer | 書き込みなし（指摘のみ） |

## 7. 設計レビュー（Independent Reviewer, 2026-12-05）の反映

| ID | 指摘 | 対応 |
|---|---|---|
| C1 | オンプレ廃止の PO 承認・データ移行手順 | ADR-0004 に承認状況（PO 事後確認対象）と air-gapped 不可を明記。`docs/data-migration.md` を作成しローカルで実演検証する（担当: Platform） |
| H1 | ログイン CSRF（未認証 API） | ADR-0006: Bearer 無しの全変更系 `/api/*` に Origin 検査。`X-CSRF-Token` は無視して受理 |
| H2 | JS 無しフローの未解決点 | P0 で先行スパイク: 検証エラー時の入力再描画、S-11 OCC 競合の再描画（200 + 入力保持）、S-17 POST 応答での平文トークン表示、アクション専用 `/logout`、アクションからの 403 画面。結果を本書 §8 に「UI パターン」として記載し Frontend が従う |
| H3 | flash | `?flash=<固定キー>` 維持、B-19 は ID からサーバ側解決。ローダは副作用禁止 |
| H4 | AC 変更一覧 | `docs/migration/feature-mapping.md`（旧→新対応表 + 変更 AC 一覧）を作成（担当: Business Analyst） |
| H5 | 本番カットオーバー | `docs/deployment.md` にステージング予行手順（`void db status` で `d1_migrations` 確認、DO 追加、secrets、ロールバック）を記載。**本番デプロイは承認なしに実施しない** |
| H6 | API エラー封筒と `_error`/`_not-found` の共存 | 未定義 `/api/*`、例外、ミドルウェア例外の封筒を回帰テストで明示検証 |
| M1 | DO リミッタ | ADR-0008 に原子的操作・アラーム消去・fail-open を追記 |
| M2 | 静的ヘッダ | `void.config.ts` の `routing.headers` で付与。CSP は本番（`vite preview`/デプロイ）で Playwright により違反ゼロを検証、dev では緩和。`defer` ストリーミングは使わない |
| M3 | セットアップ誘導・未認証リダイレクト | 誘導は `/`, `/login`, `/setup` のみ、org 存在を isolate 内でキャッシュ。未認証は 302 `/login?flash=session_expired`（旧と同じ） |
| M4 | DB テストハーネス | P0 で `vi.mock('void/db')` + Miniflare D1 を実証。不可なら dev サーバ統合テスト方式に切替 |
| M5 | 担当重複・ミドルウェア順 | §6 を更新（下記） |
| M6 | Docker | ポートは `127.0.0.1` にのみ公開、ビルドツール導入、シードはマイグレーション後 |
| M7 | 回帰スイート | 旧アプリで 178/47 合格を確認済み（e709f84）。旧アプリは参照用ワークツリーで実行可能 |
| L1–L6 | typedRoutes・head 既定・SESSION_TTL_MS の扱い・currentUser のフィールド限定・health の文書化・Content-Type/JSON 解析の互換・バンドル予算 | 実装で対応 |

### ミドルウェア順序（確定）
`01.security.ts`（x-powered-by 除去・認証済み応答の `Cache-Control`）→ `02.api-errors.ts`（/api の封筒化・未定義 API の 404 JSON）→ `03.api-origin.ts`（Bearer 無し変更系 /api の Origin 検査）→ `04.session.ts`（`currentUser`・`shared`）→ `05.setup-redirect.ts`。

### 担当（ディレクトリ単位で排他）
| 担当 | 書き込み範囲 |
|---|---|
| P0 Platform | ルート設定一式（package.json, vite/void config, tsconfig, env.ts, Docker, .env.example）, `db/**`, `middleware/01-03,05`, `src/server/{config,errors,clock,db-utils,validation}.ts`, `src/schemas/errors.ts`, `tests/db/` ハーネス, `docs/data-migration.md`, 旧ファイル削除 |
| B1 Backend A | `src/server/auth/**`, `src/server/{users,projects,tokens,setup,rate-limit}.ts`, `durable-objects/**`, `middleware/04.session.ts`, `routes/api/v1/{health,setup,auth,users}/**`, `routes/api/v1/projects/index.ts`, `routes/api/v1/projects/[pid]/index.ts`, `routes/api/v1/projects/[pid]/tokens/**` |
| B2 Backend B | `src/domain/**`, `src/schemas/**`（errors.ts 以外）, `src/server/{testcases,history,serializers,maintenance}.ts`, `src/server/sync/**`, `routes/api/v1/projects/[pid]/{testcases,sync}/**`, `crons/**` |
| F1 Frontend | `pages/**`, `src/ui/**`, `public/**` |
