# 機能マッピングと意図的な仕様変更（旧 Hono/HTMX → Void）

> 移行時（2026-12-05）の記録。旧実装（Hono JSX・HTMX・オンプレ Node・二重送信 CSRF）への言及は「何が変わったか」の説明であり、現行の構成ではない。
> 現行の構成は [docs/architecture.md](../architecture.md)、仕様変更後の API は [docs/api-reference.md](../api-reference.md) を参照。

- 作成: 2026-12-05 / Business Analyst（移行チーム）。target-architecture §7 H4 の成果物。
- 入力: `docs/migration/feature-inventory.md`（AC-001..174, B-01..B-30）、`docs/migration/target-architecture.md`（§5, §7 を含む）、`docs/adr/0001..0011`、`tests/regression/README.md`。
- 照合した旧コード: コミット `845a083` の `src/**`（`git show 845a083:src/...`）。各記述はこのコードで確認した。
- 用語: **維持** = 外部から見た契約は同じ（実装の場所だけ変わる）／**変更** = 意図的な仕様変更（SC-xx）／**廃止** = 削除（理由付き）／**新規** = 新しく追加。
- 優先順位: 本書と feature-inventory が食い違う場合、**移行後の期待値は本書が正**（feature-inventory は旧挙動の記録として残す）。

目次
1. 旧 → 新 対応表（API 31 + 新規 1、UI ルート 35 + 静的、モジュール・運用物）
2. 意図的な仕様変更一覧（SC-01..SC-31）
3. AC 差分表と回帰テストの変更点
4. データ保全（テーブル単位）
5. 他文書への指摘（要修正）

---

## 1. 旧 → 新 対応表

### 1.0 数の照合

- API: 旧 `src/http/api/*.ts` のルート定義は **31**（feature-inventory §1.2 の見出し「全 37」は誤記で、本文の「実ルート数は 31」が正）。移行後は 31 + 新規 `GET /api/v1/health` = 32。
- UI: 旧 `src/http/ui/*.tsx` のルート定義は **35**（GET 20 + POST 15。`.get('/…'` / `.post('/…'` を grep して確認）。feature-inventory §2.0.2 の「36」は静的ファイル配信（`public/`）を 1 件と数えた値と同じになるため、本書では 35 ルート + 静的配信 1 行 = 36 行を載せる。

### 1.1 API エンドポイント（`/api/v1`）

旧ファイルの接頭辞は `src/http/api/`、新ファイルは Void のファイルベースルーティングで、パスから決まる（ファイル名の細部は実装で確定してよいが、パス・メソッドは本表のとおり）。
業務処理は全て `src/server/**`（担当: target-architecture §7「担当」）に移り、ハンドラは薄くなる。

全エンドポイント共通の横断変更（各行には書かない）: SC-02（Cookie 認証の変更系は Origin 検査、`X-CSRF-Token` は無視）、SC-08（不正 JSON → 422）、SC-10（セキュリティヘッダ・`Cache-Control`）。

| # | Method / Path | 旧実装 | 新実装 | 業務モジュール | 状態 | 関係 SC |
|---|---|---|---|---|---|---|
| E01 | POST /api/v1/setup | `setup.ts` | `routes/api/v1/setup.ts` | `src/server/setup.ts` | 変更 | SC-02（未認証でも Origin 検査）, SC-12（B-02 同時実行ガード） |
| E02 | POST /api/v1/auth/login | `auth.ts` | `routes/api/v1/auth/login.ts` | `src/server/auth/**`, `src/server/rate-limit.ts` | 変更 | SC-02（`csrf` Cookie を発行しない・ログイン CSRF 対策）, SC-07（全 isolate 共有レート制限） |
| E03 | POST /api/v1/auth/logout | `auth.ts` | `routes/api/v1/auth/logout.ts` | `src/server/auth/**` | 変更 | SC-02（`X-CSRF-Token` 不要。`csrf` Cookie の削除ヘッダは出さない） |
| E04 | GET /api/v1/auth/me | `auth.ts` | `routes/api/v1/auth/me.ts` | `src/server/auth/**` | 維持 | — |
| E05 | PATCH /api/v1/auth/password | `auth.ts` | `routes/api/v1/auth/password.ts` | `src/server/auth/**`, `src/server/rate-limit.ts` | 変更 | SC-07（B-20: 現パスワード検証にレート制限） |
| E06 | GET /api/v1/users | `users.ts` | `routes/api/v1/users/index.ts` | `src/server/users.ts` | 維持 | — |
| E07 | POST /api/v1/users | `users.ts` | `routes/api/v1/users/index.ts` | `src/server/users.ts` | 維持 | — |
| E08 | GET /api/v1/users/:id | `users.ts` | `routes/api/v1/users/[id]/index.ts` | `src/server/users.ts` | 維持 | — |
| E09 | PATCH /api/v1/users/:id | `users.ts` | `routes/api/v1/users/[id]/index.ts` | `src/server/users.ts` | 維持 | — |
| E10 | POST /api/v1/users/:id/reset-password | `users.ts` | `routes/api/v1/users/[id]/reset-password.ts` | `src/server/users.ts` | 維持 | — |
| E11 | GET /api/v1/projects | `projects.ts` | `routes/api/v1/projects/index.ts` | `src/server/projects.ts` | 維持 | — |
| E12 | POST /api/v1/projects | `projects.ts` | `routes/api/v1/projects/index.ts` | `src/server/projects.ts` | 維持 | — |
| E13 | PATCH /api/v1/projects/:pid | `projects.ts` | `routes/api/v1/projects/[pid]/index.ts` | `src/server/projects.ts` | 維持 | — |
| E14 | POST /api/v1/projects/:pid/tokens | `tokens.ts` | `routes/api/v1/projects/[pid]/tokens/index.ts` | `src/server/tokens.ts` | 維持 | — |
| E15 | GET /api/v1/projects/:pid/tokens | `tokens.ts` | `routes/api/v1/projects/[pid]/tokens/index.ts` | `src/server/tokens.ts` | 維持 | — |
| E16 | DELETE /api/v1/projects/:pid/tokens/:id | `tokens.ts` | `routes/api/v1/projects/[pid]/tokens/[id].ts` | `src/server/tokens.ts` | 維持 | — |
| E17 | GET /api/v1/projects/:pid/testcases | `testcases.ts` | `routes/api/v1/projects/[pid]/testcases/index.ts` | `src/server/testcases.ts`, `src/domain/cursor.ts` | 変更 | SC-21（カーソル述語の括弧欠落を修正） |
| E18 | POST /api/v1/projects/:pid/testcases | `testcases.ts` | 同上 | `src/server/testcases.ts`, `src/server/history.ts` | 維持 | — |
| E19 | GET /api/v1/projects/:pid/testcases/:id（`?format=gherkin` 含む） | `testcases.ts` | `routes/api/v1/projects/[pid]/testcases/[id]/index.ts` | `src/server/testcases.ts`, `src/domain/gherkin.ts` | 変更 | SC-22（Gherkin 複数行ステップの字下げ。`?format=gherkin` のみ） |
| E20 | GET …/testcases/:id/history | `testcases.ts` | `…/[id]/history.ts` | `src/server/history.ts` | 変更 | SC-21（同じカーソル述語を使うため） |
| E21 | PATCH …/testcases/:id | `testcases.ts` | `…/[id]/index.ts` | `src/server/testcases.ts`, `src/server/history.ts` | 維持 | —（B-22/B-23 は KEEP） |
| E22 | DELETE …/testcases/:id | `testcases.ts` | `…/[id]/index.ts` | `src/server/testcases.ts` | 維持 | —（B-30 は KEEP） |
| E23 | POST …/testcases/bulk | `testcases.ts` | `…/testcases/bulk.ts` | `src/server/testcases.ts` | 変更 | SC-15（B-09: 一括更新に競合ガード） |
| E24 | POST …/testcases/:id/accept-fingerprint | `testcases.ts` | `…/[id]/accept-fingerprint.ts` | `src/server/testcases.ts` | 維持 | SC-23（履歴 action は `status_changed` のまま＝KEEP の判断） |
| E25 | GET …/testcases/:id/identities | `testcases.ts` | `…/[id]/identities.ts` | `src/server/testcases.ts` | 維持 | — |
| E26 | GET …/testcases/:id/observations | `testcases.ts` | `…/[id]/observations.ts` | `src/server/testcases.ts` | 変更 | SC-21（同じカーソル述語） |
| E27 | GET …/testcases/:id/diff | `testcases.ts` | `…/[id]/diff.ts` | `src/server/testcases.ts`, `src/domain/diff.ts` | 維持 | — |
| E28 | POST …/sync/start | `sync.ts` | `routes/api/v1/projects/[pid]/sync/start.ts` | `src/server/sync/**`, `src/server/rate-limit.ts` | 維持 | SC-07（閾値は同じ。カウンタが全 isolate 共有になる） |
| E29 | POST …/sync/:token/chunk | `sync.ts` | `…/sync/[token]/chunk.ts` | `src/server/sync/**` | 維持 | SC-07（同上） |
| E30 | POST …/sync/:token/commit | `sync.ts` | `…/sync/[token]/commit.ts` | `src/server/sync/**` | 変更 | SC-19（B-24: 工程 0–2 もウィンドウ化。202 の回数は変わりうるが最終 200 の結果は同一）, SC-07 |
| E31 | GET …/sync/status | `sync.ts` | `…/sync/status.ts` | `src/server/sync/**` | 維持 | — |
| 新 | GET /api/v1/health | なし（旧は 404 JSON） | `routes/api/v1/health.ts` | なし（DB・署名鍵に依存しない） | 新規 | SC-09 |
| — | 未定義の `/api/*` | `app.ts` `app.notFound` → 404 JSON | `middleware/02.api-errors.ts` | — | 維持 | H6（回帰テストで明示検証） |
| — | 未実装 `POST /api/v1/auth/password-reset-request` | 404 NOT_FOUND | 404 NOT_FOUND（ルートを作らない） | — | 維持 | — |

集計（API 32 行）: 維持 21 / 変更 10 / 新規 1 / 廃止 0。

### 1.2 UI ルート

旧ファイルの接頭辞は `src/http/ui/`。新ファイルは target-architecture §4 のページファイル（`*.tsx` = 表示、`*.server.ts` = loader / actions）。
URL・`data-testid`・リダイレクト先・フラッシュ文言は維持する（ADR-0002）。HTMX の `HX-Request` 分岐はすべて廃止し（SC-03）、非 HTMX（フルページ）側の応答を新しい唯一の応答とする。

#### GET（20）

| # | 旧ルート | 旧実装 | 新実装 | 状態 | 備考 |
|---|---|---|---|---|---|
| U01 | GET / | `auth-pages.tsx` | `pages/index.server.ts`（loader でリダイレクト）+ `middleware/05.setup-redirect.ts` | 維持 | org 無し→/setup、未ログイン→/login、ログイン済み→/projects |
| U02 | GET /setup | `auth-pages.tsx` | `pages/setup.tsx` + `.server.ts` | 維持 | org 既存→/login |
| U03 | GET /login | `auth-pages.tsx` | `pages/login.tsx` + `.server.ts` | 維持 | |
| U04 | GET /projects | `projects-pages.tsx` | `pages/projects/index.*` | 維持 | |
| U05 | GET /projects/new | `projects-pages.tsx` | `pages/projects/new.*` | 変更 | SC-03: HX ダイアログ断片を廃止。常にフルページ（一覧 + ダイアログ） |
| U06 | GET /projects/:pid/testcases | `testcase-list.tsx` | `pages/projects/[pid]/testcases/index.*` | 変更 | SC-03: `#testcase-list-section` 断片を廃止。フィルタはクエリ付きページ遷移 |
| U07 | GET /projects/:pid/testcases/new | `testcase-form.tsx` | `pages/projects/[pid]/testcases/new.*` | 維持 | |
| U08 | GET /projects/:pid/testcases/bulk-confirm | `testcase-list.tsx` | `pages/projects/[pid]/testcases/bulk-confirm.*` | 変更 | SC-03: 不正入力時の HX 204 を廃止。常に 303 で一覧へ（旧の非 HX 挙動） |
| U09 | GET /projects/:pid/testcases/:id | `testcase-detail.tsx` | `pages/projects/[pid]/testcases/[id]/index.*` | 変更 | SC-03: HX のパネル断片を廃止。タブは `?tab=` |
| U10 | GET /projects/:pid/testcases/:id/tabs/:tabName | `testcase-detail.tsx` | なし | **廃止** | SC-03: HTMX 専用の断片 URL。同じ内容は `?tab=<name>` で得られる。旧 URL は 404 HTML |
| U11 | GET /projects/:pid/testcases/:id/edit | `testcase-detail.tsx` | `pages/projects/[pid]/testcases/[id]/edit.*` | 変更 | SC-03: HX 断片を廃止（machine 警告ゲートと `?confirmed=1` は維持） |
| U12 | GET …/:id/status-confirm | `testcase-detail.tsx` | `pages/projects/[pid]/testcases/[id]/status-confirm.*` | 変更 | SC-03: 不正 `to` の HX 204 を廃止（非 HX と同じく詳細へ 303） |
| U13 | GET …/:id/accept-fingerprint-confirm | `testcase-detail.tsx` | `pages/projects/[pid]/testcases/[id]/accept-fingerprint-confirm.*` | 変更 | SC-03: HX 204 / 断片を廃止 |
| U14 | GET /projects/:pid/tokens | `tokens-pages.tsx` | `pages/projects/[pid]/tokens/index.*` | 維持 | |
| U15 | GET /projects/:pid/tokens/new | `tokens-pages.tsx` | `pages/projects/[pid]/tokens/new.*` | 変更 | SC-03: HX ダイアログ断片を廃止 |
| U16 | GET /projects/:pid/tokens/:id/revoke-confirm | `tokens-pages.tsx` | `pages/projects/[pid]/tokens/[id]/revoke-confirm.*` | 変更 | SC-03: HX 204 / 断片を廃止 |
| U17 | GET /admin/users | `users-pages.tsx` | `pages/admin/users/index.*` | 維持 | |
| U18 | GET /admin/users/new | `users-pages.tsx` | `pages/admin/users/new.*` | 変更 | SC-03: HX ダイアログ断片を廃止 |
| U19 | GET /admin/users/:id/edit | `users-pages.tsx` | `pages/admin/users/[id]/edit.*` | 変更 | SC-03: HX ダイアログ断片を廃止 |
| U20 | GET /profile | `profile-page.tsx` | `pages/profile.*` | 維持 | |

#### POST（15）→ ページの名前付きアクション（SC-04）

旧 URL への POST は受け付けない（4xx、副作用なし）。新 URL は `<form method="post" action="<ページ URL>?<アクション名>">`（ADR-0002）。
成功時のリダイレクト先（303）とフラッシュキーは旧と同じ（例外: SC-16 で動的フラッシュの `name`/`role` が `id` に変わる）。検証エラー時は**新 URL のまま** 200 で再描画する（Void の仕様: `void-research.md` 4b）。フォームの `_csrf` 隠しフィールドは廃止（SC-02）。その他のフィールド名（`param_name[]`、`version`、`to` など）は維持する。
本表のアクション名を正とする（Frontend が変える場合は本書を更新すること）。

| # | 旧 POST URL | 新 POST URL | 新アクション定義 | 成功時（旧と同じ） | 状態 |
|---|---|---|---|---|---|
| U21 | POST /setup | POST /setup?setup | `pages/setup.server.ts` `actions.setup` | 303 `/login?flash=setup_complete`（既存 org → `?flash=setup_already_complete`） | 変更 |
| U22 | POST /login | POST /login?login | `pages/login.server.ts` `actions.login` | 303 `/projects` + `Set-Cookie: session`（`csrf` は発行しない） | 変更 |
| U23 | POST /logout | POST /logout?logout | `pages/logout.server.ts` `actions.logout` | 303 `/login` | 変更 |
| U24 | POST /projects | POST /projects/new?create | `pages/projects/new.server.ts` `actions.create` | 303 `/projects?flash=project_created` | 変更 |
| U25 | POST /projects/:pid/testcases | POST /projects/:pid/testcases/new?create | `pages/projects/[pid]/testcases/new.server.ts` `actions.create` | 303 `/projects/:pid/testcases/:id?flash=testcase_created` | 変更 |
| U26 | POST /projects/:pid/testcases/bulk-ui | POST /projects/:pid/testcases/bulk-confirm?execute | `…/testcases/bulk-confirm.server.ts` `actions.execute` | 303 `/projects/:pid/testcases?flash=bulk_result&action=&updated=&skipped=&errors=` | 変更 |
| U27 | POST /projects/:pid/testcases/:id/edit | POST /projects/:pid/testcases/:id/edit?save | `…/[id]/edit.server.ts` `actions.save` | 303 詳細 `?flash=testcase_updated` / `testcase_ownership_transitioned`、競合は 200 再描画 + `occ-conflict-banner` | 変更 |
| U28 | POST /projects/:pid/testcases/:id/status | POST /projects/:pid/testcases/:id/status-confirm?changeStatus | `…/[id]/status-confirm.server.ts` `actions.changeStatus` | 303 詳細 `?flash=testcase_status_*` / `occ_conflict` / `testcase_status_invalid` | 変更 |
| U29 | POST /projects/:pid/testcases/:id/accept-fingerprint | POST /projects/:pid/testcases/:id/accept-fingerprint-confirm?accept | `…/[id]/accept-fingerprint-confirm.server.ts` `actions.accept` | 303 詳細 `?tab=diff&flash=testcase_drift_accepted` / `testcase_no_drift` / `occ_conflict` | 変更 |
| U30 | POST /projects/:pid/tokens | POST /projects/:pid/tokens/new?issue | `…/tokens/new.server.ts` `actions.issue` | **200 で結果ダイアログを直接描画**（PRG しない、`Cache-Control: no-store`）。URL は `/projects/:pid/tokens/new?issue` | 変更 |
| U31 | POST /projects/:pid/tokens/:id/revoke | POST /projects/:pid/tokens/:id/revoke-confirm?revoke | `…/tokens/[id]/revoke-confirm.server.ts` `actions.revoke` | 303 `/projects/:pid/tokens?flash=token_revoked&id=<tokenId>`（SC-16） | 変更 |
| U32 | POST /admin/users/new | POST /admin/users/new?create | `pages/admin/users/new.server.ts` `actions.create` | 303 `/admin/users?flash=user_created&id=<userId>`（SC-16） | 変更 |
| U33 | POST /admin/users/:id/edit | POST /admin/users/:id/edit?save | `pages/admin/users/[id]/edit.server.ts` `actions.save` | 最終 admin → 303 `/admin/users/:id/edit?flash=user_last_admin_blocked`、role 変更 → 303 `/admin/users?flash=user_role_changed&id=<userId>`（SC-16）、他 → `?flash=user_updated` | 変更 |
| U34 | POST /admin/users/:id/reset-password | POST /admin/users/:id/edit?resetPassword | `pages/admin/users/[id]/edit.server.ts` `actions.resetPassword` | 303 `/admin/users/:id/edit?flash=user_password_reset&id=<userId>`（SC-16） | 変更 |
| U35 | POST /profile | POST /profile?changePassword | `pages/profile.server.ts` `actions.changePassword` | 303 `/profile?flash=profile_password_changed` | 変更 |

#### 静的配信・UI 横断

| # | 項目 | 旧 | 新 | 状態 | 備考 |
|---|---|---|---|---|---|
| U36 | 静的ファイル（`/app.css`, `/logo.svg`） | Workers: ASSETS binding / Node: `serveStatic`（`public/`） | Void の静的配信（`public/**`、担当 F1） | 維持 | `/htmx.min.js` と postinstall コピーは廃止（ADR-0002）。Docker ヘルスチェックは `/app.css` → `/api/v1/health`（SC-09） |
| — | 未定義の UI パス | `app.notFound` → **404 JSON 封筒** | `pages/_not-found.tsx`（404 HTML、`page-404-title`） | 変更 | SC-05 |
| — | UI の 5xx・CSRF 失敗 | JSON 封筒（`csrf token mismatch` 403 / `INTERNAL` 500） | `pages/_error.tsx`（HTML）。クロスオリジンのアクションは Void 標準の 403 | 変更 | SC-05, SC-02 |
| — | 未認証 → `302 /login?flash=session_expired`、ロール不足 → 403 HTML、不存在 → 404 HTML | `middleware/page-auth.ts` | `src/server/auth/guards.ts` `requirePageUser` | 維持 | M3 |
| — | フラッシュ（固定キー 20 種 + 動的 5 種） | `ui/flash.ts`, `users-pages.tsx` | `src/ui/**`（フラッシュ表示）+ 各 loader | 維持（動的 4 種は SC-16） | 文言は全て維持 |
| — | クライアントスクリプト（FORM_ENHANCE_SCRIPT、ダイアログ close、コピー、パラメータ行追加） | 手書き IIFE（4+2 箇所の重複） | React state（`src/ui/**`） | 維持 | 挙動互換。SSR は入力欄を既定数描画し JS 無しでも送信可 |

集計（UI 36 行 = ルート 35 + 静的 1）: 維持 9 / 変更 26 / 廃止 1 / 新規 0（POST 15 は新 URL への移設として「変更」）。

### 1.3 モジュール・運用物

| 旧（`845a083`） | 新 | 状態 | 備考 |
|---|---|---|---|
| `src/http/app.ts`（Hono 組み立て、ルート登録、onError/notFound） | Void のファイルベースルーティング + `middleware/01..05` | 変更 | 順序は target-architecture §7「ミドルウェア順序」 |
| `src/http/errors.ts`, `middleware/error.ts`（zodHook） | `src/server/errors.ts`（`ApiError`）, `src/server/validation.ts`（`parseInput`, JSON 読取）, `middleware/02.api-errors.ts`, `src/schemas/errors.ts` | 維持（SC-08 を除く） | ERROR_CODES は 13 種のまま |
| `src/http/middleware/authn.ts`, `scope.ts` | `middleware/04.session.ts`, `src/server/auth/guards.ts`, `src/server/auth/rbac.ts` | 維持 | ロール表は 1 か所 |
| `src/http/middleware/csrf.ts`（二重送信） | `middleware/03.api-origin.ts`（API）+ Void のページアクション Origin 検査 | 変更 | SC-02 |
| `src/http/middleware/page-auth.ts` | `src/server/auth/guards.ts`（`requirePageUser`） | 維持 | |
| `src/http/config.ts` | `env.ts`, `src/server/config.ts` | 変更 | SC-20（B-28 fail-closed） |
| `src/auth/*`（PBKDF2 PHC、HMAC 署名、トークン） | `src/server/auth/**` | 維持 | ADR-0005。形式互換 |
| `src/domain/*`（状態機械、gherkin、diff、history-delta、cursor、sync-commit） | `src/domain/**`（純粋関数） | 維持（SC-21, SC-22 を除く） | |
| `src/schemas/*` | `src/schemas/**` | 維持 | Zod strip（未知キー無視）を維持 |
| `src/storage/*`（Storage IF + 3 アダプタ + 共有実装） | `src/server/{users,projects,tokens,setup,testcases,history,serializers}.ts`, `src/server/sync/**`（`void/db` 直接） | 廃止（抽象層） | ADR-0003。SQL の意味論（バッチ、bind 上限、自己除外述語）は維持 |
| `src/storage/migrations-loader.ts`（Node で全 SQL 再実行） | なし（`void.config.ts` `migrations_table: 'd1_migrations'`） | 廃止 | B-01 は Node 消滅で解消（SC-01） |
| `migrations/0000..0002` + `meta/` | `db/migrations/`（内容不変で移動済み） | 維持 | |
| `src/storage/schema.ts` | `db/schema.ts` | 維持 | |
| `src/ratelimit/memory.ts`（isolate 内メモリ） | `durable-objects/rate-limiter.ts` + `src/server/rate-limit.ts` | 変更 | SC-07 |
| `src/maintenance/*` + `src/entry/workers.ts` の `scheduled` | `crons/maintenance.ts` → `src/server/maintenance.ts` | 維持（SC-18 を除く） | cron `0 * * * *`、手順順序・ログ形式を維持 |
| `src/entry/maintenance-cli.ts`（+ `PRAGMA incremental_vacuum`） | なし | 廃止 | SC-11 |
| `src/entry/node.ts`, `node-ts-loader.mjs`, `Dockerfile`, `compose.yaml`（web + maintenance）, `scripts/docker-smoke.sh` | なし（Docker はローカル開発用に置換: ADR-0011） | 廃止 | SC-01 |
| `src/entry/workers.ts`, `wrangler.jsonc` | Void のエントリ生成, `void.config.ts` | 維持 | D1 binding `DB` |
| `public/htmx.min.js`（postinstall コピー） | なし | 廃止 | SC-03 |
| UI ビュー（Hono JSX + HTMX、`src/http/ui/*.tsx`） | `pages/**`（React）, `src/ui/**` | 変更 | ADR-0002 |

---

## 2. 意図的な仕様変更一覧（SC）

「影響」は利用者（ブラウザ）・API クライアント（衛星エージェント、CLI、スクリプト）・運用者に分けて書く。AC 欄の詳細は §3。

### SC-01 オンプレ Node ランタイムの廃止
- 内容: `npm run start:node` / `maintenance:node`、オンプレ用 Dockerfile・compose（web + maintenance）、`@hono/node-server`・`better-sqlite3`・`@libsql/client` を削除。実行環境は Cloudflare Workers（直接デプロイ、または利用者の Cloudflare アカウント上の自己ホスト Void Platform）のみ。環境変数 `TMS_DB_PATH`・`PORT`・`MAINTENANCE_INTERVAL_SECONDS` は不要になる。B-01（Node 再起動時のマイグレーション再実行失敗）は対象ごと消える。
- 理由: ADR-0004（Void の `target: 'node'` は `void/db`・`void/env`・Durable State を使うアプリをビルドできない。両立には抽象層と二重ビルドが必要）。
- 影響: **インターネットから隔離された（air-gapped）環境では運用できなくなる。** オンプレ SQLite の利用者は `docs/data-migration.md`（P0 が作成）の手順で D1 へ移行が必要（§4）。Docker はローカル開発専用になる。
- **承認状況: プロダクトオーナーの事後確認対象**（feature-inventory §10 では「維持必須・撤去は PO 判断」としていた。ADR-0004「承認状況」）。移行完了報告で明示すること。撤回時は dual-target 案（`void-research.md` §5）を再検討。
- AC: AC-172 廃止（置換 AC-195）、AC-173 変更。

### SC-02 CSRF 対策: 二重送信トークン → Origin 検査
- 内容（ADR-0006）:
  - `csrf` Cookie は**発行しない**（ログイン API・UI ログイン・各ページの `ensureCsrfCookie` すべて）。フォームの `_csrf`、`<body hx-headers>` も廃止。
  - Cookie 認証（＝ Bearer ヘッダの無い）`/api/*` の POST/PUT/PATCH/DELETE は、`Origin` が自オリジンと不一致（`Origin: null` を含む）、または `Sec-Fetch-Site` が `same-origin`/`none` 以外（`cross-site`、`same-site`）なら **403**。`Origin` も `Sec-Fetch-Site` も無い要求（curl、サーバ間呼び出し）は**許可**。
  - 未認証の `POST /api/v1/auth/login`・`POST /api/v1/setup` も対象（**ログイン CSRF を新たに防ぐ**。旧はこれらを検査していなかった: `csrfProtect()` は actor が user のときだけ動く）。検査はセッション検証より前（`middleware/03` → `04`）なので、クロスオリジンの未認証要求は 401 ではなく 403。
  - `X-CSRF-Token` ヘッダは**無視して受理**（値が不一致でも、Cookie が無くても可）。
  - Bearer トークン要求は対象外（クロスオリジンでも可）。
  - ページのアクション（UI の全 POST、`/login`・`/setup` を含む）は Void の Origin 検査（同じ条件で 403）。
  - 403 の封筒（API）: `{"error":{"code":"FORBIDDEN","message":"cross-origin request rejected","retryable":false}}`。**`code` は `FORBIDDEN` のまま**（ERROR_CODES 13 種を維持。§5 の指摘 1 を参照）。UI アクションの 403 は Void 標準応答（JSON 封筒ではない）。
- 理由: ADR-0006、target-architecture §7 H1。
- 影響: ブラウザ利用者は変化なし。API クライアントは `X-CSRF-Token` の送付が不要（送っても害なし）。ブラウザから別オリジンの画面がこの API を Cookie 付きで呼ぶ構成（未確認だが存在すれば）は 403 になる。`Secure` Cookie `csrf` を読んでいたスクリプトは値を得られなくなる。
- AC: AC-011, AC-025, AC-026, AC-139 変更。新規 AC-175〜AC-178。

### SC-03 HTMX 断片エンドポイントと `HX-Request` 分岐の廃止
- 内容: `GET /projects/:pid/testcases/:id/tabs/:tabName` を削除（`?tab=` で同じ内容）。`HX-Request` ヘッダを見て断片・`204` を返す分岐（U05, U06, U08, U09, U11–U13, U15, U16, U18, U19 と POST 側）を全廃。不正入力時の `204`（bulk-confirm、status-confirm、accept-fingerprint-confirm、revoke-confirm）は廃止し、旧の非 HX 挙動（303）に統一。JS 有効時のダイアログ・タブ・フィルタは Void のクライアントルータによるページ遷移（URL がアドレスバーに反映される）。`hx-*` 属性・`#dialog-root`・`public/htmx.min.js` も廃止。
- 理由: ADR-0002（React ページ + プレーンフォーム PRG）。回帰スイートは HTMX を契約にしていない（README「Legacy implementation details」）。
- 影響: 断片 URL を直接呼ぶ外部利用は無い想定（HTMX 内部用）。ブックマークされた `/tabs/:name` URL は 404 HTML になる。
- AC: AC-141, AC-143（廃止）, AC-146, AC-150 変更。新規 AC-194。

### SC-04 UI の POST 先をページの名前付きアクション URL に移設
- 内容: §1.2 U21–U35 の表のとおり。旧 POST URL は受け付けない。検証エラー時の再描画は新 URL（`?<action>` 付き）で行われる（旧は旧 POST URL のまま）。成功時の 303 先とフラッシュは維持。
- 理由: ADR-0002（`<form method="post" action="?name">`）、`void-research.md` 4b（アクションが値を返さない場合は `?action` URL で 200 描画）。
- 影響: 利用者には見えない（リダイレクト後の URL は同じ）。ただし**検証エラー後のアドレスバーが `…?create` 等になる**。旧 POST URL へ直接フォーム送信する外部ツール（想定なし）は動かなくなる。
- AC: AC-136, AC-137, AC-141, AC-146, AC-147, AC-149, AC-152, AC-153, AC-155, AC-160, AC-164, AC-165 変更（POST 先のみ。期待結果は維持）。新規 AC-199（旧 POST URL は副作用なしで拒否）。

### SC-05 UI のエラー応答を JSON から HTML へ（B-14）
- 内容: UI パスでの 5xx は `pages/_error.tsx`（HTML）、未定義 UI パスは `pages/_not-found.tsx`（HTML、`page-404-title`）。UI アクションのクロスオリジン拒否は Void 標準の 403。`/api/*` は従来どおり JSON 封筒（未定義 API も 404 JSON、target-architecture §7 H6）。
- 理由: feature-inventory B-14 は「KEEP（UX 改善は任意）」だったが、CSRF トークン方式自体が無くなり（SC-02）、Void ページのエラー境界が標準で HTML を返すため、JSON を維持する理由が無い。
- 影響: ブラウザ利用者は JSON ではなく画面が見える（改善）。UI パスの JSON を解析する外部利用は想定なし。
- AC: AC-139 変更。新規 AC-187。

### SC-06 フォームの `_csrf` 隠しフィールド・`csrf` Cookie の削除に伴う UI 変更
- 内容: SC-02 の UI 側。フォーム HTML から `_csrf` が消え、ページ GET で `Set-Cookie: csrf` を出さない。
- 理由: ADR-0006。
- 影響: なし（利用者に不可視）。回帰スイートの UI シード用ヘルパ（`ui/helpers/api.ts` の `csrfOf`）は `csrf` Cookie 前提のため修正が必要（§3.2）。
- AC: AC-139。

### SC-07 レート制限を全 isolate 共有（Durable Object）にし、パスワード変更にも適用（B-07, B-20）
- 内容（ADR-0008）: `durable-objects/rate-limiter.ts` でキーごとの固定窓カウンタ。閾値・窓・環境変数名・キー（`login:${email}:${ip}`、`sync:${apiTokenId}`）・応答（429 `RATE_LIMITED` + `Retry-After`）は旧と同じ。新たに**現パスワード検証**（`PATCH /api/v1/auth/password` と S-20 `/profile?changePassword`）に「ユーザーごとに失敗 5 回 / 15 分」を適用（失敗のみ計上、成功は消費しない、超過時 API は 429 + `Retry-After`、UI は 200 再描画で `password-current-error` に上限文言）。窓の終了時に DO のアラームで状態を消去（B-07 のメモリリーク解消）。DO 呼び出し失敗時は **fail-open + エラーログ**。
- 理由: ADR-0008、B-07（isolate 局所・バケット未削除）、B-20（現パスワードの総当たりが無制限）。
- 影響: 複数 isolate に分散した総当たりも 5 回で止まる（旧は isolate ごとに 5 回）。パスワード変更を 5 回誤ると 15 分待ちになる。ログイン・同期要求ごとに DO へのサブリクエストが 1 回増える。DO クラス追加はロールバック不可のデプロイ（`docs/deployment.md`）。
- UI 文言（新規）: 「試行回数の上限に達しました。しばらくしてから再度お試しください」（ログインの上限文言から「ログイン」を除いたもの。F1 が最終確定）。
- AC: AC-015, AC-130 は期待値不変（範囲のみ拡大）。新規 AC-182, AC-196, AC-198。

### SC-08 不正 JSON ボディ → 422 VALIDATION_FAILED（旧 500 INTERNAL）
- 内容: JSON 系 Content-Type で本文が空・構文不正のとき `422 {"error":{"code":"VALIDATION_FAILED","message":"validation failed","details":[{"path":"","msg":"malformed JSON body"}],"retryable":false}}`。非 JSON の Content-Type は従来どおり `{}` として検証され 422（既存テスト「wrong content-type → 422」を維持）。実装は `src/server/validation.ts`（P0 で実装済みであることを確認）。
- 理由: 旧は Hono の JSON パース失敗（`HTTPException`）が `AppError` でないため 500 `INTERNAL`（`retryable:true`）になっていた。クライアントに「再試行せよ」と誤って伝える。feature-inventory §1.1.3 は「JSON 不正 → 422 で統一（SHOULD）」と既に記載。回帰スイートで `[legacy-bug?]` として検出。
- 影響: 壊れた JSON を送るクライアントは 500 の再試行ループをしなくなる（改善）。
- AC: AC-003 変更（追記）。新規 AC-180。

### SC-09 `GET /api/v1/health` の新設
- 内容: 認証不要、`200 application/json`。DB・署名鍵に依存しない（`SESSION_SIGNING_KEYS` 未設定でも 200）。本文は `{"status":"ok"}`（形状を変える場合は `docs/api-reference.md` に記載すること: target-architecture §7 L5）。Docker（ADR-0011）とデプロイ後の確認に使う。
- 理由: ADR-0011。旧の Docker ヘルスチェックは `GET /app.css` だった。
- 影響: 旧で 404 だった URL が 200 になる（追加のみ）。
- AC: 新規 AC-185。

### SC-10 セキュリティヘッダ・CSP・キャッシュ制御の付与
- 内容（target-architecture §3.6, §7 M2）: 全応答に `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy`（`self` 基本、Void のハイドレーションに必要な範囲のみ）。`x-powered-by` を出さない。認証済みの HTML・API 応答に `Cache-Control: private, no-store`（旧は トークン発行の 2 か所のみ `no-store`）。
- 理由: 旧には一切のセキュリティヘッダが無い（`845a083` を grep して確認）。
- 影響: 他サイトの iframe に埋め込めなくなる。認証済みページはブラウザの戻る操作で再取得される。インラインスクリプト・外部オリジンのリソースを足す改修は CSP 違反になる（本番ビルドで違反ゼロを Playwright で確認）。
- AC: 新規 AC-186。

### SC-11 maintenance CLI と `PRAGMA incremental_vacuum` の廃止
- 内容: `src/entry/maintenance-cli.ts`（Node / compose の maintenance サービス）と、その最後の `incremental_vacuum` を削除。定期処理は `crons/maintenance.ts`（`0 * * * *`）のみ。手順（purge → sweep → UI セッション削除 → 作業データ削除 → 件数ログ）と `maintenance_run` ログは維持。ローカル手動実行は開発サーバの `/__void/scheduled`。
- 理由: ADR-0009（D1 のストレージ管理はプラットフォームが行う）、SC-01。
- 影響: オンプレ運用者向けの手動メンテナンス手段が無くなる（Workers の cron のみ）。`maintenance_cli_failed` ログは出なくなる。
- AC: AC-167〜171, AC-174 は維持（cron で検証）。新規 AC-197。

### SC-12 setup の同時実行ガード（B-02 FIX）
- 内容: org 作成を「org が 0 件のときだけ INSERT」の原子的な条件付き書き込みにする。同時 2 要求のうち 1 つだけ 201、他は 409 `SETUP_ALREADY_COMPLETE`（UI は 303 `/login?flash=setup_already_complete`）。
- 理由: 旧は `count` → `batch insert` の間に競合窓があり 2 org ができうる（`drizzle-storage.ts` で確認）。
- 影響: なし（初期化時のみ）。
- AC: 新規 AC-188。

### SC-13 S-11 編集の往復をロスレスに（B-08 FIX）
- 内容: 無編集で保存しても差分ゼロ（version・ownership・history 不変、machine→human 遷移しない）。metadata の `tags` 以外のキーを保持。parameters の `[]` と null を区別しない比較、非文字列 `expected` は元の型を保持。
- 理由: feature-inventory B-08。
- 影響: 無編集保存で machine 所有が人間所有に変わる事故が無くなる（改善）。
- AC: AC-154（既に FIX 後の期待値で記載）。

### SC-14 Gherkin 画面の Examples 表の列構成をテキストと揃える（B-15 FIX）
- 内容: S-13 の DOM の Examples 表を、コピー用テキスト／API `?format=gherkin` と同じ列（`name`（いずれかの行にあれば）, inputs のキー和集合（オブジェクトのとき）または inputs 生 JSON 1 列, `expected`）にする。testid（`gherkin-examples` 等）は維持。
- 理由: feature-inventory B-15（画面とコピー結果が食い違う）。
- 影響: 画面の表の見た目が変わる。
- AC: 新規 AC-190。

### SC-15 一括操作に競合ガード（B-09 FIX）
- 内容: 各行の UPDATE を `version = version + 1`（SQL 側）、`WHERE id=? AND status=<読んだ status> AND version=<読んだ version>` とし、history INSERT は `changes()>0` のときだけ。ガードで 0 行になった行（読み取り後に他者が変更）は **`skipped` に計上**（`errors` のコード集合・応答形状は不変）。
- 理由: 旧は `row.version + 1` をアプリで計算し WHERE に条件が無いため、並行編集で version が逆行・履歴が重複しうる。
- 影響: 並行時のみ件数の内訳が変わりうる。逐次実行の結果は旧と同一（AC-090〜095 不変）。
- AC: AC-095 変更（追記）。新規 AC-191。

### SC-16 動的フラッシュの名前をサーバ側で解決（B-19 FIX）
- 内容: `token_revoked`、`user_created`、`user_role_changed`、`user_password_reset` のリダイレクトを `?flash=<key>&id=<対象 ID>` に変え、表示する名前・ロールはローダが DB から引く（スコープ外 ID・不存在はトーストを出さない）。旧の `name=`・`role=` クエリは無視する。文言テンプレートは維持。`bulk_result` は数値のみなので維持（数値以外は 0 として扱う）。
- 理由: ADR-0002、target-architecture §7 H3、B-19（クエリ値をそのまま表示＝内容偽装可能）。
- 影響: リダイレクト URL のクエリが変わる（回帰スイートは URL のクエリを検査していない）。共有された旧形式 URL のトーストは出ない。
- AC: AC-159 変更。新規 AC-189。

### SC-17 プロフィール画面の文言修正（B-21 FIX）
- 内容: S-20 で新パスワードが 128 文字超のとき「パスワードは128文字以内で入力してください」（旧は「8文字以上で入力してください」）。
- 理由: B-21。
- 影響: 文言のみ。
- AC: 新規 AC-184。

### SC-18 パージ処理の性能改善（B-25 FIX）
- 内容: `purgeObservations` の反復ごとの ROW_NUMBER 全再計算をやめる。削除対象・保持対象（(test_case_id, origin) ごとの最新 1 件）は同一。
- 理由: B-25。影響: 性能のみ。AC: AC-167 不変。

### SC-19 commit 工程 0–2 のウィンドウ化（B-24 FIX）
- 内容: 新規 ref の staging・canonical・identity 作成も `SYNC_COMMIT_WINDOW_LIMIT` 単位で分割し、上限に達したら 202 `{status:"in_progress",more:true}`。最終 200 の `mappings`・件数・DB 状態は一括実行時と同一。
- 理由: B-24（大量新規 ref で CPU 時間超過の恐れ）。
- 影響: 大量の新規 ref を含む commit で 202 の往復回数が増えうる（202 再送はプロトコル契約どおり。クライアント変更不要）。
- AC: AC-118 不変。

### SC-20 `SESSION_SIGNING_KEYS` 未設定時は fail-closed（B-28 FIX）
- 内容: 未設定・不正時に開発用鍵 `{"dev":"dev-insecure-key"}` へフォールバックしない。セッション Cookie の署名・検証を伴う要求は 500 `INTERNAL` 封筒（API）／エラー画面（UI）。`GET /api/v1/health`・cron・Bearer トークンの API は鍵なしでも動く（`src/server/config.ts` `getSigningKeys()` で確認）。開発用の鍵は compose の既定値で与える（ADR-0011）。
- 理由: B-28、ADR-0005。
- 影響: 本番で鍵を設定し忘れると起動時に気づく（ログインできない）。
- AC: AC-034 変更（範囲の明確化）。新規 AC-192。

### SC-21 カーソルページングの述語の括弧欠落を修正（セキュリティ FIX）
- 内容: 述語を `(<スコープ・フィルタ条件>) AND ((created_at < c) OR (created_at = c AND id < cid))` にする。テストケース一覧（E17）・履歴（E20）・観測（E26）・UI 一覧・UI 履歴の全箇所。
- 理由: 旧 `drizzle-storage.ts` `cursorPredicate()` は `sql\`(a < X) OR (a = X AND id < Y)\`` を外側の括弧なしで `and(whereBase, …)` に渡しており、`created_at` が同じミリ秒の行が**プロジェクト・org・フィルタを越えて**ページに混入する（回帰スイート `api/cursor.test.ts` で再現: 別プロジェクトに A のカーソルを渡すと `total:0` なのに A の 9 行が返る）。**テナント分離違反（情報漏えい）**。
- 影響: 別プロジェクト・他 org の行が見えていた不具合が無くなる。正しく使っているクライアントの結果は不変。回帰スイートの API ファイル並列実行も可能になる（README「Why sequential」）。
- AC: AC-064 は不変。新規 AC-179。

### SC-22 Gherkin 出力: 複数行ステップの継続行を字下げ（FIX）
- 内容: `given`/`when`/`then` が改行を含むとき、2 行目以降の各行の先頭に 6 空白（ステップ行の字下げ 4 + 2）を付ける。例 `given: 'line1\nline2'` → `    Given line1\n      line2`。改行コードは `\n`、末尾改行なしは旧と同じ。1 行のステップ・Feature/Scenario 行・Examples 表は不変。API `?format=gherkin`、S-13 の `data-raw`、表示（`gherkin-given` 等）は同じ関数を使う（AC-156 の一致は維持）。
- 理由: 旧は継続行を 0 桁目に出し、出力が Scenario の構造から外れて読めない（回帰スイート `[legacy-bug?]`）。改行を含むステップは UI の textarea から普通に作れる。
- 影響: 改行を含むテストケースの Gherkin テキストが変わる（既存のエクスポート結果と差分が出る）。1 行ステップのみのケースは不変。厳密な Gherkin パーサでも継続行は依然として不正である点は旧と同じ（DocString 化は意味が変わるため行わない）。
- AC: AC-072 変更（追記）。新規 AC-181。

### SC-23 accept-fingerprint の履歴 action は `status_changed` のまま（判断: KEEP）
- 内容: 変更しない。回帰テストの `[legacy-bug?]` タグだけ外す。
- 理由: `docs/data-model.md` の `TestCaseHistory.action` は `created/updated/status_changed/imported` の 4 値で **DB の CHECK 制約**。新しい値（例 `fingerprint_accepted`）を足すには SQLite のテーブル再作成マイグレーションが要り、履歴を読むクライアントの列挙にも影響する。さらに `docs/apis/testcases.md` の accept-fingerprint 節（手順 5）が「TestCaseHistory に `status_changed` として記録する」と**明記**しており、旧挙動は文書化された仕様である。delta（`drift`/`fingerprint`）で操作は判別できる。
- 影響: なし。

### SC-24 解析不能なカーソルは先頭ページ（判断: KEEP）
- 内容: 変更しない（422 にしない）。回帰テストの `[legacy-bug?]` タグだけ外す。
- 理由: 旧文書 `docs/HANDOVER.md`（B3）が「不正 cursor は 422 でなく先頭ページへフォールバック＝domain/cursor の decode-null 仕様を固定」と決定済み。feature-inventory §1.1.7・AC-065 も同じ。クライアントの互換性を優先。
- 影響: なし。

### SC-25 レスポンシブ: 390px 幅での横はみ出しを修正（FIX）
- 内容: プロジェクト一覧（旧 ~450px）、テストケース一覧（~1076px）、テストケース詳細（~702px）、ユーザー一覧（~540px）を、390×844 で `document.documentElement.scrollWidth <= innerWidth + 1` にする（表は横スクロール用のラッパに入れる等。手段は F1）。
- 理由: 回帰スイート `ui/50-responsive.spec.ts` の `[known-gap]`。README「Contract」はモバイルではみ出さないことを契約としている。
- 影響: モバイルでの表示が変わる（改善）。
- AC: 新規 AC-193。

### SC-26 プロフィールのパスワード確認をサーバ側でも検証（FIX）
- 内容: `/profile?changePassword` で `password_confirm` が空なら「確認用パスワードを入力してください」、`new_password` と不一致なら「パスワードが一致しません」を `password-confirm-error` に出して 200 再描画し、パスワードは変えない。この検証は現パスワードの検証（PBKDF2・レート制限の計上）より**前**に行う。API `PATCH /api/v1/auth/password` は確認欄を持たないので不変。
- 理由: 旧 `profile-page.tsx` はクライアント側だけで検証し、サーバは `password_confirm` を読まない（コメントで明記）。JS 無効時に打ち間違いのままパスワードが変わる。S-01 setup はサーバ側で検証しており不整合。
- 影響: JS 無効の利用者が誤入力から守られる。
- AC: 新規 AC-183。

### SC-27 リクエスト本文のサイズ上限（セキュリティ FIX、SEC-03）
- 内容: `/api/*` の POST/PUT/PATCH/DELETE の本文に上限を設ける（`middleware/03.body-limit.ts`）。`/api/v1/auth/*`・`/api/v1/setup` は 64 KiB、
  同期 chunk（`/api/v1/projects/:pid/sync/:token/chunk`）は **10 MiB**、その他は 1 MiB。超過は **413**、封筒は `code: VALIDATION_FAILED`（`retryable:false`）、
  `message: "request body too large"`、`details: [{path:"", msg:"request body exceeds <N> bytes"}]`。`Content-Length` が上限超なら本文を読まずに拒否し、
  `Content-Length` の無い（chunked）本文は読みながら数えて上限を超えた時点で拒否する。ページアクション（`/api` 以外）は `Content-Length` が 1 MiB 超なら素の 413。
- エラーコードの選択: 新しいコード（例 `PAYLOAD_TOO_LARGE`）は足さない。`ERROR_CODES` は契約上の列挙で、クライアントが `code` で分岐しているため。
  「入力が受け付けられない・再試行しても無駄」という意味は `VALIDATION_FAILED` と同じで、HTTP ステータス 413 と `details` で理由を示す。
- 上限の根拠: 旧スキーマ上の chunk の最大は 500 観測 × observed 256 KiB = 125 MiB で、Worker isolate のメモリ 128 MB（文字列 + パース結果）に収まらず、
  1 要求で isolate ごと落とせた（SEC-03）。10 MiB は 500 観測なら平均約 20 KiB / 観測（実際の観測は title・GWT・数行の parameters で数 KiB）。
  テストケース作成の最大（title 200・GWT 各 10,000 文字・parameters 100 KiB・metadata 10 KiB・source_ref 10 KiB）はエスケープ込みでも 1 MiB に十分収まる。
  回帰スイートの上限系テスト（parameters 100 KiB、observed 256 KiB など）はすべて通る。
- 影響: 1 chunk が 10 MiB を超える衛星は 413 になる。`max_chunk_size`（500）は変えないので、大きい観測を送る衛星は 1 chunk の件数を減らす。`docs/sync-protocol.md` に追記。
- AC: 新規 AC-200。

### SC-28 ログインに account 単位の失敗上限を追加（セキュリティ強化、SEC-04）
- 内容: `(email, IP)` ごとの失敗 5 回 / 15 分（旧仕様、維持）に加え、**email ごと・全 IP 合算**の失敗 `LOGIN_RATE_LIMIT_ACCOUNT_MAX`（既定 20）回 /
  `LOGIN_RATE_LIMIT_WINDOW_MS`（既定 15 分）。超えるとその email へのログインは全 IP から 429 `RATE_LIMITED` + `Retry-After`（正しいパスワードでも）。
  成功は計上しない。どちらかの上限で拒否された要求はもう一方にも計上しない。あわせて、試行はパスワード検証前に予約する（SEC-02、ADR-0008 補足 2）。
- 理由: IP を変えながら（IPv6 /64、ボットネット）1 アカウントを総当たりすると、旧仕様では天井が無かった。
- 影響: 旧実装より厳しい。第三者が 15 分に 20 回失敗させると、その間は正規ユーザーもログインできない（窓 1 つ分）。閾値は環境変数で調整できる。
- AC: AC-015 は不変。新規 AC-201。

### SC-29 入力の長さ・サイズ上限の追加（セキュリティ FIX、SEC-05）
- 内容: `PATCH /api/v1/auth/password` の `current_password` を 1〜128 文字（他のパスワード欄と同じ）。`source_ref`（テストケース作成・同期の observed とトップレベル）を
  JSON で 10 KiB（10,240 バイト。metadata と同じ）以内。bulk の `ids` の各要素を 1〜64 文字（ID は UUID の 36 文字。件数上限 100 は旧仕様のまま）。違反は 422 `VALIDATION_FAILED`。
- 理由: 旧スキーマは無制限で、20 MB の `current_password` がハッシュされ（失敗として計上）、5 MB の `source_ref` が保存され（本番 D1 では 2 MB の値上限で 500）、
  1 MB × 100 個の id が `errors[]` にそのまま返された（約 100 MB の応答）。
- 影響: 既存データ・正規のクライアントには影響しない（パスワードは設定時から 128 文字以内、ID は UUID、source_ref は file/line/commit 程度）。
  上限を超える `source_ref` を送っていた衛星は 422 になる。ログイン**画面**の入力上限は UI 側（Frontend）の担当。
- AC: 新規 AC-202。

### SC-30 初期セットアップに一度きりの秘密 `SETUP_TOKEN` を要求（セキュリティ FIX、SEC-10 / C3-01、2026-12-05 改善サイクル 3）
- 内容: 組織 0 件の間、`POST /api/v1/setup` はヘッダ `X-Setup-Token` に Worker secret `SETUP_TOKEN` と同じ値を要求する。無い・不一致・サーバ側未設定
  （未設定・空白・32 バイト未満）はいずれも 403 `FORBIDDEN`（`retryable:false`、`details` なし）で、本文の検証（422）より先に判定する。
  `/setup` 画面には「セットアップトークン」欄（`setup-token`、補足 `setup-token-hint`、エラー `setup-token-error`）を追加し、未入力・不一致・未設定は
  その欄のエラーとして 200 再描画する（値は再表示しない）。組織が既にあるときの応答（409 / 302 / 303）はトークンの有無に関係なく旧仕様のまま。
  比較は SHA-256 後の定数時間比較。開発用のフォールバックは無く、compose・回帰スイート・プローブが専用の値を渡す（ADR-0012）。
- 理由: 旧仕様では公開直後のインスタンスを最初にセットアップした者が管理者になる（SEC-10）。GitHub Actions からの配備で公開 URL ができるため、
  手順の順序に頼らずに先取りを防ぐ。新しいエラーコードは足さない（ADR-0007）。
- 影響: セットアップを行うクライアント（運用者の curl、ブラウザ）は `SETUP_TOKEN` を知っている必要がある。運用者は配備後・セットアップ前に
  `void secret put SETUP_TOKEN` を行う（`docs/deployment.md`）。衛星クライアントはセットアップを呼ばないので影響なし。
- AC: AC-009・AC-136 変更（正しい `SETUP_TOKEN` を提示した場合の期待値になる）。新規 AC-203。

### SC-31 PBKDF2 の反復回数の既定・上限を 100,000 に（本番障害の修正、2026-12-05）
- 内容: `PBKDF2_ITERATIONS` の既定を 600,000 から 100,000 に下げ、1〜100,000 の整数以外は既定値に戻す。100,000 を超える反復回数の
  保存済みハッシュは検証できないので、ログインは通常の失敗（401 `UNAUTHORIZED`）とし、ログに `password_hash_unsupported` を出す（ADR-0013）。
- 理由: Cloudflare Workers の本番ランタイムは 100,000 を超える PBKDF2 を `NotSupportedError` で拒否する。本番の初回セットアップと
  すべてのログインが 500 になった（`docs/deployment.md` §9.1）。
- 影響: 新しいハッシュは `i=100000`。旧オンプレから移した 600,000 回のハッシュの利用者は、パスワードのリセットが必要（`docs/data-migration.md` §3.3）。
  PHC 形式と旧実装とのバイト互換は変わらない。API の形は変わらない。
- AC: 変更なし（ログイン失敗の応答は旧仕様と同じ 401）。

### 2.1 既知バグ（feature-inventory §7.2）の扱いの最終決定

| ID | 決定 | SC |
|---|---|---|
| B-01 | 解消（対象の Node ランタイムを廃止） | SC-01 |
| B-02 | FIX | SC-12 |
| B-03〜B-06 | KEEP | — |
| B-07 | FIX | SC-07 |
| B-08 | FIX | SC-13 |
| B-09 | FIX | SC-15 |
| B-10〜B-13 | KEEP | — |
| B-14 | **方針変更: FIX**（inventory は KEEP 推奨） | SC-05 |
| B-15 | FIX | SC-14 |
| B-16〜B-18 | KEEP | — |
| B-19 | FIX | SC-16 |
| B-20 | FIX | SC-07 |
| B-21 | FIX | SC-17 |
| B-22, B-23 | KEEP | — |
| B-24 | FIX | SC-19 |
| B-25 | FIX | SC-18 |
| B-26, B-27 | KEEP | — |
| B-28 | FIX | SC-20 |
| B-29, B-30 | KEEP | — |

---

## 3. AC 差分表と回帰テストの変更点

### 3.1 AC 差分（期待値が変わる／廃止になる AC のみ）

**ここに載っていない AC-001〜AC-174 はすべて「維持」（期待値は feature-inventory §8 のまま）。** AC-015・AC-130（レート制限）、AC-118（commit ウィンドウ）、AC-167（パージ）は実装が変わるが期待値は不変のため載せない。

| AC | 旧の期待値 | 新の期待値 | 理由 |
|---|---|---|---|
| AC-003 | Zod 検証失敗 → 422、`details` は `[{path,msg}]` | 同左。加えて **JSON 構文不正・空本文も 422 VALIDATION_FAILED**（`details:[{path:"",msg:"malformed JSON body"}]`, `retryable:false`）。旧は 500 INTERNAL | SC-08 |
| AC-009 | org 無しで POST /api/v1/setup → 201、user.role=admin | org 無しで **`X-Setup-Token` が正しい** POST /api/v1/setup → 201、user.role=admin（無い・誤りは 403、AC-203） | SC-30 |
| AC-011 | ログイン 200、Set-Cookie に `session` と `csrf`（両方 HttpOnly; Secure; SameSite=Lax; Path=/） | ログイン 200、Set-Cookie は **`session` のみ**（属性同じ）。`csrf` Cookie は発行されない | SC-02 |
| AC-025 | logout → 204、セッション行削除、Cookie 削除ヘッダ | 204、セッション行削除、**`session`** の削除ヘッダ（`csrf` の削除ヘッダは出さなくてよい） | SC-02 |
| AC-026 | POST /auth/logout に `X-CSRF-Token` 無し → 403 FORBIDDEN "csrf token mismatch" | `X-CSRF-Token` 無し・`Origin` 無し → **204**。`Origin: <他オリジン>`／`Origin: null`／`Sec-Fetch-Site: cross-site` → **403 FORBIDDEN**（セッションは残る） | SC-02 |
| AC-034 | 2 鍵で `SESSION_ACTIVE_KEY_ID` 未設定 → 初回リクエストがエラー封筒で失敗 | 同条件で**セッションを扱う要求**（ログイン、Cookie 付き API、UI）が 500 INTERNAL 封筒／エラー画面で失敗。`/api/v1/health`・cron・Bearer API は動作 | SC-20 |
| AC-072 | `?format=gherkin` → text/plain、ETag 無し、本文は §3.5 形式 | 同左。ただし複数行ステップの継続行は 6 空白で字下げ（AC-181） | SC-22 |
| AC-095 | 更新行ごとに version+1 と history status_changed 1 件 | 同左。加えて、読み取り後に他者が変更した行は更新せず `skipped` に計上（version 逆行・履歴重複なし） | SC-15 |
| AC-136 | S-01 POST 成功 → 303 `/login?flash=setup_complete`、確認不一致 → 200「パスワードが一致しません」 | POST 先は **`/setup?setup`**。成功 303 先は同じ（正しいセットアップトークンが必要。SC-30）。確認不一致は 200 で `/setup?setup` に再描画 | SC-04, SC-30 |
| AC-137 | S-02 誤パスワード → 200 + login-error。6 回目 → 上限文言 | POST 先は **`/login?login`**、再描画も同 URL。文言・回数は同じ（回数は全 isolate 共有） | SC-04, SC-07 |
| AC-139 | UI フォーム POST で `_csrf` 欠落 → 403 JSON | `_csrf` は存在しない。同一オリジン（または Origin 無し）の POST は成功。**`Origin` が他オリジン／`null`、`Sec-Fetch-Site: cross-site` → 403（Void 標準応答、JSON 封筒ではない）、副作用なし**。`/login`・`/setup` のアクションも対象 | SC-02, SC-05 |
| AC-141 | S-07 HX-Request 有りでダイアログ断片のみ、無しでフルページ。成功 → 303 `/projects?flash=project_created` | `/projects/new` は常にフルページ（一覧 + ダイアログ）。POST 先 **`/projects/new?create`**、成功 303 先は同じ | SC-03, SC-04 |
| AC-143 | S-08 HX-Request でフィルタ変更 → `#testcase-list-section` 断片のみ | **廃止**。フィルタ変更はクエリ付き URL へのページ遷移（JS 有無とも）。置換: AC-194 | SC-03 |
| AC-146 | S-15 bulk-confirm 不正 action → HX 204 / 非 HX 303。実行 → 303 bulk_result | 不正 action → **常に 303**（一覧へ）。実行の POST 先 **`/projects/:pid/testcases/bulk-confirm?execute`**、303 先・トースト文言は同じ | SC-03, SC-04 |
| AC-147 | S-09 param_inputs が JSON でない → error-param-inputs-{i}、200。成功 → 303 詳細 | POST 先 **`/projects/:pid/testcases/new?create`**（再描画も同 URL）。他は同じ | SC-04 |
| AC-149 | S-10 status 変更 POST で古い version → 303 `?flash=occ_conflict` | POST 先 **`…/:id/status-confirm?changeStatus`**。303 先は同じ | SC-04 |
| AC-150 | S-10 タブ 5 種の `?tab=` 直リンクとタブ断片 GET が同じ内容 | `?tab=` 直リンク（JS 有無とも）で 5 種のタブが表示される。断片 GET `/tabs/:tabName` は**存在しない**（404 HTML） | SC-03 |
| AC-152 | S-11 古い version で保存 → 200 + occ-conflict-banner | POST 先 **`…/:id/edit?save`**、200 再描画（入力保持）+ banner | SC-04 |
| AC-153 | S-11 machine 行を値変更で保存 → 303 `testcase_ownership_transitioned` | POST 先 **`…/:id/edit?save`**。303 先は同じ | SC-04 |
| AC-155 | S-12 実行 → 303 `?tab=diff&flash=testcase_drift_accepted` | POST 先 **`…/:id/accept-fingerprint-confirm?accept`**。303 先は同じ | SC-04 |
| AC-159 | S-16 revoke → 303 `?flash=token_revoked&name=<name>` | POST 先 **`…/tokens/:id/revoke-confirm?revoke`**、303 `/projects/:pid/tokens?flash=token_revoked&id=<tokenId>`、トースト「トークン「{DB 上の名前}」を失効しました」 | SC-04, SC-16 |
| AC-160 | S-17 発行 POST は 200 で平文表示、`Cache-Control: no-store` | POST 先 **`/projects/:pid/tokens/new?issue`**、200 で平文表示（URL は同 URL のまま）、`no-store` | SC-04 |
| AC-164 | S-19 最終 admin 降格 → 303 edit `?flash=user_last_admin_blocked` | POST 先 **`/admin/users/:id/edit?save`**。303 先は同じ | SC-04 |
| AC-165 | S-20 成功 → 303 `/profile?flash=profile_password_changed`、別ブラウザのセッションは 302 /login | POST 先 **`/profile?changePassword`**。他は同じ | SC-04 |
| AC-172 | Node モードで同じ DB ファイルを使って 2 回起動できる（B-01 FIX） | **廃止**（Node モードなし）。置換: AC-195 | SC-01 |
| AC-173 | 旧実装の D1 / SQLite ファイルを新実装がスキーマ変更なしで読み書き | 旧 **D1** をスキーマ変更・データ移行なしで読み書き（`d1_migrations` 履歴を引き継ぐ）。旧 **SQLite** は `docs/data-migration.md` の手順で D1 に投入した後に読み書きできる | SC-01 |

#### 新規 AC（AC-175 以降）

| AC | 期待値 | SC |
|---|---|---|
| AC-175 | Cookie 認証の POST/PATCH/PUT/DELETE（`/api/*`）: `Origin` が自オリジン、または `Origin`・`Sec-Fetch-Site` とも無し → 通常処理（`X-CSRF-Token` の有無・値は無関係）。`Origin: https://evil.example`／`Origin: null`／`Sec-Fetch-Site: cross-site`／`Sec-Fetch-Site: same-site` → 403 `FORBIDDEN`（`retryable:false`）、副作用なし。GET はどれでも 200 | SC-02 |
| AC-176 | 未認証の `POST /api/v1/auth/login`・`POST /api/v1/setup` にクロスオリジン `Origin` → 403 FORBIDDEN（ログインは成立せず Cookie も出ない）。クロスオリジンの未認証 `POST /api/v1/projects` は 401 ではなく 403 | SC-02 |
| AC-177 | UI の全アクション（U21–U35）にクロスオリジン `Origin`・`Origin: null`・`Sec-Fetch-Site: cross-site` → 403、副作用なし | SC-02 |
| AC-178 | Bearer トークン要求はクロスオリジン `Origin` 付きでも検査対象外（例: sync/start 201） | SC-02 |
| AC-179 | 一覧・履歴・観測のカーソルは発行元のスコープとフィルタの中でのみ効く: プロジェクト A のカーソルをプロジェクト B に渡すと B の行だけ（空なら `items:[]`）。`status=approved` + カーソルで draft 行は返らない。同一 `created_at` の行の走査は重複・欠落なし（AC-064） | SC-21 |
| AC-180 | `Content-Type: application/json` で本文 `{"name":` → 422 VALIDATION_FAILED、`retryable:false`、内部情報を含まない | SC-08 |
| AC-181 | `given:'line1\nline2'` の `?format=gherkin` 本文が `Feature: ML\n\n  Scenario: ML\n    Given line1\n      line2\n    When w\n    Then t`。S-13 `data-raw` も同じ | SC-22 |
| AC-182 | `PATCH /api/v1/auth/password` で現パスワード誤り 5 回の後、6 回目は（正しい現パスワードでも）429 RATE_LIMITED + `Retry-After`、パスワード不変。成功は回数を消費しない。キーはユーザー単位（同じユーザーの UI `/profile` と共通）。UI は 200 再描画で `password-current-error` に上限文言 | SC-07 |
| AC-183 | JS 無効の S-20 で確認欄の不一致 → 200、`password-confirm-error`「パスワードが一致しません」、パスワード不変、レート制限を消費しない。確認欄が空 →「確認用パスワードを入力してください」 | SC-26 |
| AC-184 | S-20 で 129 文字の新パスワード → `password-new-error`「パスワードは128文字以内で入力してください」 | SC-17 |
| AC-185 | `GET /api/v1/health`（認証なし）→ 200 JSON `{"status":"ok"}`。`SESSION_SIGNING_KEYS` 未設定でも 200 | SC-09 |
| AC-186 | 任意の応答に `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`, `Content-Security-Policy` があり、`x-powered-by` が無い。認証済みの HTML と `/api/*` 応答に `Cache-Control: private, no-store`。本番ビルドで主要画面の CSP 違反ゼロ | SC-10 |
| AC-187 | 未定義の UI パス（例 `/no-such-page`）→ 404 HTML（`page-404-title`）。UI での未捕捉例外 → `_error` の HTML。未定義の `/api/*` は 404 JSON 封筒のまま、API の例外は 500 INTERNAL 封筒のまま | SC-05 |
| AC-188 | org 無しの状態で `POST /api/v1/setup` を同時に 2 本 → ちょうど 1 本が 201、他は 409 SETUP_ALREADY_COMPLETE、organizations は 1 行（DB テストで検証） | SC-12 |
| AC-189 | `/projects/:pid/tokens?flash=token_revoked&name=<任意文字列>` を開いても任意文字列は表示されない。`&id=<同プロジェクトのトークン ID>` なら DB の名前で表示。他プロジェクト・不存在の ID はトースト無し。`user_created`/`user_role_changed`/`user_password_reset` も同様（role は DB の現在値の表示ラベル） | SC-16 |
| AC-190 | parameters が `[{name:'a', inputs:{x:1,y:2}, expected:'ok'}]` のとき S-13 の Examples 表の列は `name, x, y, expected`（API テキストと同じ） | SC-14 |
| AC-191 | 一括操作の対象行を、読み取り後・更新前に別要求が変更した場合、その行は上書きされず `skipped` に計上、version は単調増加、history は重複しない（DB テストで検証） | SC-15 |
| AC-192 | `SESSION_SIGNING_KEYS` 未設定で起動 → ログイン・Cookie 付き要求は失敗（API は 500 INTERNAL 封筒）、開発用鍵では署名されない。health・cron・Bearer API は動作 | SC-20 |
| AC-193 | 390×844 でログイン、プロジェクト一覧、テストケース一覧、テストケース詳細、テストケース作成、API トークン、ユーザー一覧、プロフィールのすべてで横はみ出しなし | SC-25 |
| AC-194 | S-08 フィルタ・S-10 タブ・各ダイアログは JS 有効でも無効でも URL（クエリ）で状態が決まり、直リンクで同じ表示になる。`/projects/:pid/testcases/:id/tabs/basic-info` は 404 HTML | SC-03 |
| AC-195 | 開発サーバ／デプロイを同じ D1 に対して 2 回起動・2 回マイグレーション適用しても失敗しない（`d1_migrations` で適用済みを管理） | SC-01 |
| AC-196 | レート制限のカウンタは全 isolate で共有される（ステージングで、複数接続から計 6 回の失敗ログイン → 6 回目 429）。DO 障害時は fail-open でエラーログを出す | SC-07 |
| AC-197 | cron（`/__void/scheduled` で手動起動）が AC-167〜171 の処理を行い、`incremental_vacuum` は実行しない。maintenance CLI は存在しない | SC-11 |
| AC-198 | レート制限の窓が終わったキーの DO ストレージは消去される（DB/DO テストで検証） | SC-07 |
| AC-199 | 旧 UI POST URL（例 `POST /projects`、`POST /projects/:pid/testcases/:id/status`、`POST /profile`）は 4xx で、データは変わらない | SC-04 |
| AC-200 | 20 MB の本文の `POST /api/v1/auth/login`（`Content-Length` 付き・chunked とも）→ 413、封筒 `VALIDATION_FAILED`、`retryable:false`。テストケース作成の上限ぎりぎりの本文（parameters 100 KiB 等）は従来どおり 201/422。10 MiB 超の sync chunk → 413 | SC-27 |
| AC-201 | 1 つの email に 5 つの IP から計 20 回失敗した後、別の IP からの試行は（正しいパスワードでも）429 `RATE_LIMITED` + `Retry-After`。別の email は影響なし。同時に 40 本送った失敗ログインのうちパスワードが評価されるのは 5 本以下 | SC-28 |
| AC-202 | `current_password` 129 文字 → 422。`source_ref` 10,241 バイト → 422。bulk の id 65 文字 → 422（入力は応答に含まれない） | SC-29 |
| AC-203 | 組織 0 件で `X-Setup-Token` 無し・誤りの `POST /api/v1/setup` → 403 `FORBIDDEN` で組織は作られない。正しい値なら 201。`/setup` で誤ったトークン → `setup-token-error` 付きで 200 再描画、組織は作られない。セットアップ後は正しいトークンでも 409 | SC-30 |

#### 判断のみで期待値が変わらない AC
- AC-065（不正 cursor → 先頭ページ）: KEEP（SC-24）。
- AC-097（accept-fingerprint の history delta）: action `status_changed` を KEEP（SC-23）。
- AC-064, AC-063: 不変（SC-21 で「スコープ内では」が厳密になるだけ）。

### 3.2 回帰スイート（`tests/regression/`）で変更が必要なテスト

#### API（`tests/regression/api/`）

| # | ファイル | テスト名（現行） | 必要な新しいアサーション | SC |
|---|---|---|---|---|
| R01 | `csrf.test.ts` | `login issues a csrf cookie distinct from the session cookie` | `admin.cookie('csrf')` が **undefined**（ログイン応答に `csrf` の Set-Cookie が無い）。テスト名も変更（例 `login does not issue a csrf cookie`） | SC-02 |
| R02 | `csrf.test.ts` | `POST without X-CSRF-Token → 403 FORBIDDEN (nothing created)` | `{csrf:false}`（Origin 無し）→ **201** で作成される。加えて `headers:{origin:'https://evil.example'}` → 403 FORBIDDEN、`retryable:false`、作成されない | SC-02 |
| R03 | `csrf.test.ts` | `POST with a mismatching X-CSRF-Token → 403 FORBIDDEN` | `x-csrf-token: not-the-cookie-value` → **201**（ヘッダは無視） | SC-02 |
| R04 | `csrf.test.ts` | `header present but csrf cookie absent → 403 FORBIDDEN` | **201**（`csrf` Cookie の有無は無関係） | SC-02 |
| R05 | `csrf.test.ts` | `PATCH and DELETE are protected too` | `csrf:false` ではなく `origin: https://evil.example`（PATCH）と `sec-fetch-site: cross-site`（DELETE）で 403 FORBIDDEN、テストケースは不変 | SC-02 |
| R06 | `csrf.test.ts` | `POST with matching X-CSRF-Token succeeds` / `safe methods (GET) need no CSRF token` / `bearer-token (satellite) requests need no CSRF token` / `an unauthenticated mutating request is 401 (authn is checked before CSRF)` | アサーションは変更不要（`csrf` Cookie が無いので自動ヘッダは付かない）。ファイル冒頭コメントと describe 名を「Origin 検査」に書き換え。Bearer のテストに `origin: https://evil.example` を足しても 201 であることを追加推奨 | SC-02 |
| R07 | `auth.test.ts` | `200 with {user:{id,email,display_name,role}} and session + csrf cookies` | `setCookieFor(r.headers,'csrf')` が **falsy**。属性検査（httponly/secure/samesite=lax/path=/）は `session` のみに対して行う | SC-02 |
| R08 | `auth.test.ts` | `401 without a session; 403 FORBIDDEN without CSRF token` | 401 部分は同じ。`{csrf:false}` → **200**（パスワード変更成功）に変え、403 は `headers:{origin:'https://evil.example'}` で確認（パスワード不変） | SC-02 |
| R09 | `limits-errors.test.ts` | `every documented error class uses {error:{code,message,retryable[,details]}}` | 403 の例を `{csrf:false}` から `headers:{origin:'https://evil.example'}` に変更（期待値 403 FORBIDDEN, `retryable:false` は同じ） | SC-02 |
| R10 | `limits-errors.test.ts` | `[legacy-bug?] malformed JSON body → 500 INTERNAL (expected 400/422), still a safe envelope without internals` | `expectError(r, 422, 'VALIDATION_FAILED', { retryable: false })`、本文に内部情報なし。タグを外し名前を `malformed JSON body → 422 VALIDATION_FAILED` に | SC-08 |
| R11 | `cursor.test.ts` | `[legacy-bug?] a cursor applied to ANOTHER project returns rows of the first project (total 0 but items > 0)` | `status 200`, `total 0`, **`items.length 0`**。タグを外し名前を `a cursor applied to another project does not leak rows` に | SC-21 |
| R12 | `cursor.test.ts` | `[legacy-bug?] a cursor makes rows that do not match the filter appear (status=approved returns drafts)` | `total 0`, **`items.length 0`**（draft は返らない）。タグを外す | SC-21 |
| R13 | `testcases-list.test.ts` | `[legacy-bug?] an unparseable cursor is silently ignored (200, first page) instead of 422` | アサーション不変（200・先頭ページ）。**タグを外し**名前を `an unparseable cursor falls back to the first page (documented)` に | SC-24 |
| R14 | `testcases.test.ts` | `[legacy-bug?] gherkin: continuation lines of a multi-line step are not indented` | `expect(r.text).toBe('Feature: ML\n\n  Scenario: ML\n    Given line1\n      line2\n    When w\n    Then t')`。タグを外す | SC-22 |
| R15 | `sync-drift.test.ts` | `[legacy-bug?] accept-fingerprint is recorded in history as action "status_changed" (delta drift/fingerprint)` | アサーション不変。**タグを外す**（docs/apis/testcases.md の仕様） | SC-23 |
| R22 | `setup.test.ts`・`global-setup.ts` | （新規）`before setup, a request without / with a wrong X-Setup-Token is refused with 403 FORBIDDEN`、`after setup, the right X-Setup-Token does not reopen it` | global setup は新しいインスタンスにまず `X-Setup-Token` 無し・誤りで送り（403 を期待、組織は作られない）、続けて `TMS_SETUP_TOKEN` 付きで 201。`TMS_SETUP_TOKEN` 未設定（旧実装）なら拒否の検査は skip（2026-12-05 改善サイクル 3） | SC-30 |

#### UI（`tests/regression/ui/`）

| # | ファイル | テスト名（現行） | 必要な新しいアサーション | SC |
|---|---|---|---|---|
| R16 | `00-setup.spec.ts` | `setup form without JavaScript: server-side validation re-renders with field errors` | 送信後の `toHaveURL(/\/setup$/)` を `toHaveURL(/\/setup(\?setup)?$/)` に（再描画は `/setup?setup`）。エラー表示・値保持のアサーションは同じ | SC-04 |
| R17 | `50-responsive.spec.ts` | `[known-gap] project list overflows horizontally at 390px` | `KNOWN_GAPS` から外す → `project list has no horizontal overflow at 390px`（`scrollWidth <= innerWidth + 1`） | SC-25 |
| R18 | `50-responsive.spec.ts` | `[known-gap] test case list overflows horizontally at 390px` | 同上（`test case list has no horizontal overflow at 390px`） | SC-25 |
| R19 | `50-responsive.spec.ts` | `[known-gap] test case detail overflows horizontally at 390px` | 同上 | SC-25 |
| R20 | `50-responsive.spec.ts` | `[known-gap] admin users overflows horizontally at 390px` | 同上（`KNOWN_GAPS` は空集合になる） | SC-25 |
| R21 | `00-setup.spec.ts` | `fresh instance: every page redirects to /setup` ほか 2 件 | 要素一覧に `setup-token` を追加。JS 無効の検証テストで `setup-token-error` が空でないこと、JS 有効の成功テストで `setup-token` に `TMS_SETUP_TOKEN` を入力。新規テスト「誤ったトークンでは組織が作られない」を追加（2026-12-05 改善サイクル 3） | SC-30 |

#### ヘルパと README（テストではないが変更必須）
- `ui/helpers/api.ts` の `csrfOf()` は `csrf` Cookie が無いと例外を投げ、**全 UI シード処理が失敗する**。`authHeaders()` で `csrf` Cookie がある場合だけ `x-csrf-token` を付けるよう変更（旧アプリでも新アプリでも通る）。`10-journey.spec.ts` などの「establish csrf cookie」コメントは不要になる（処理は無害）。
- `api/helpers/http.ts` の自動 CSRF は「`csrf` Cookie があるときだけ」付けるので変更不要。Node の fetch は `Origin` を付けないため、既存の Cookie 認証テストは Origin 検査を通る。
- `README.md`: 「Contract」の「CSRF double-submit」を「Origin 検査（ADR-0006）」に、`[legacy-bug?]` 表と「Known gaps」を本書の決定（FIX/KEEP）に、「Other observations」のプロフィール確認欄の項を更新。「Why sequential」はカーソル修正後は必須でなくなる旨を追記。

#### 追加が必要なテスト（新規 AC 用）
| 新 AC | 置き場所（案） |
|---|---|
| AC-175, AC-176, AC-178 | `api/csrf.test.ts`（`Origin: null`、`sec-fetch-site: same-site`、同一オリジン `Origin` で 201、未認証ログイン・setup のクロスオリジン 403） |
| AC-177 | `ui/` 新規 spec（`page.request.post('/projects/new?create', {headers:{origin:'https://evil.example'}, form:{…}})` → 403、プロジェクト未作成） |
| AC-179 | R11/R12 で充足。履歴・観測のカーソルにも同型テストを追加 |
| AC-180 | R10 で充足 |
| AC-181 | R14 で充足 |
| AC-182 | `api/` 新規（専用ユーザーで PATCH /auth/password の失敗 5 回 → 429 + Retry-After） |
| AC-183, AC-184 | `ui/40-nojs.spec.ts` に追加（JS 無効で確認欄不一致 → エラー、新パスワードでログインできない） |
| AC-185, AC-186 | `api/` 新規（health、ヘッダ。CSP 違反ゼロは本番ビルド対象の Playwright） |
| AC-187, AC-194, AC-199 | `ui/` 新規（未定義パス・`/tabs/:name` が 404 HTML、旧 POST URL が 4xx でデータ不変） |
| AC-188, AC-191, AC-198 | `tests/db/`（並行実行・DO の検証はブラック ボックスでは再現しにくい） |
| AC-189 | `ui/` 新規（偽装クエリの URL を開いて文言が出ないこと） |
| AC-190 | `ui/10-journey.spec.ts` の gherkin タブ（`gherkin-examples` の列見出し） |
| AC-192, AC-195, AC-196, AC-197 | デプロイ・設定の検証（`docs/deployment.md` のステージング手順、dev サーバの再起動、`/__void/scheduled`） |

集計: 期待値が変わる既存 AC 25 件（うち廃止 2 件: AC-143, AC-172）、新規 AC 25 件（AC-175〜AC-199）。変更が必要な回帰テスト 19 件（API 14: アサーション変更 12・タグ/名前のみ 2〔R13, R15〕／UI 5）+ ヘルパ 1（`ui/helpers/api.ts`）+ README。R06 の 4 件はコメント・describe 名の更新のみ（任意）。

---

## 4. データ保全（テーブル単位）

| テーブル | 区分 | 本番 D1（既存 Workers 環境） | オンプレ SQLite → D1（SC-01） |
|---|---|---|---|
| organizations | 維持 | 同じ D1 をそのまま使う（スキーマ・データとも不変） | `docs/data-migration.md` の手順で投入（外部キー順の先頭） |
| users | 維持 | 同上。`password_hash`（PHC）はそのまま有効（ADR-0005） | 投入。PHC そのまま＝再設定不要 |
| sessions | 維持（D1）／移行対象外（オンプレ） | 同上。同じ `SESSION_SIGNING_KEYS` を使えばログイン中の利用者は再ログイン不要（AC-012） | 移行しない（全員再ログイン）。移す場合は旧署名鍵も引き継ぐこと |
| projects | 維持 | 同上 | 投入 |
| api_tokens | 維持 | 同上。`token_hash` そのまま＝発行済みトークンは有効 | 投入。衛星側の設定変更は不要（接続先 URL のみ変更） |
| test_cases | 維持 | 同上 | 投入 |
| test_case_identities | 維持 | 同上 | 投入 |
| test_case_observations | 維持（保持期間付き） | 同上。cron のパージ規則は不変 | committed セッション由来のみ投入（active/expired セッションの観測は不要） |
| test_case_history | 維持 | 同上（追記専用、パージなし） | 投入 |
| sync_sessions | 維持（committed）／移行対象外（active） | 同上。切替時点の active セッションはそのまま期限切れ → cron で expired（衛星は 410 を受けて再 start） | committed のみ投入（sync/status の集計値）。active・expired は投入しない（ADR-0004） |
| sync_staging | 移行対象外（ephemeral） | 同じ D1 にあるが作業データ。cron の `purgeSyncWorkdata` で消える | 投入しない |
| sync_seen | 移行対象外（ephemeral） | 同上 | 投入しない |
| `d1_migrations`（wrangler の適用履歴） | 維持 | `void.config.ts` の `migrations_table: 'd1_migrations'` で引き継ぐ。0000–0002 は再適用されない | マイグレーション適用済みの新 D1 に**データのみ**投入（`sqlite3 .dump` の `BEGIN TRANSACTION`/`PRAGMA` 行は除去） |
| （旧）レート制限バケット（isolate メモリ） | 移行対象外 | 永続化されていない。切替で 0 から | 同左 |
| （新）`durable-objects/rate-limiter` のストレージ | 新規（ephemeral） | 窓の終了でアラームにより消去 | — |

- スキーマ変更: 本移行では**行わない**（db/migrations は 0000–0002 のみ、内容不変で移動済み）。今後の変更は 0003 以降の追加のみ。
- 時刻（epoch ms）、真偽（0/1）、JSON（TEXT）、ID（UUID 文字列）の表現は不変。カーソル形式も不変（AC-066）。
- オンプレ移行の検証（件数一致・ログイン可能・API トークン有効・sync/status の値一致）とロールバック手順は `docs/data-migration.md`（P0、target-architecture §7 C1）に記載する。

---

## 5. 他文書への指摘（要修正）

1. **ADR-0006 のエラーコード `CSRF_FAILED`**: ADR-0006 は 403 `CSRF_FAILED` と書くが、`src/schemas/errors.ts`（P0 実装済み）と target-architecture §3.1 は ERROR_CODES 13 種（`CSRF_FAILED` は無い）。旧の CSRF 失敗も `FORBIDDEN`。本書は **`FORBIDDEN` を維持**（コード一覧の互換を優先）として SC-02・AC-175 を書いた。ADR-0006 の該当語を `FORBIDDEN` に直すこと（`CSRF_FAILED` を採るなら 14 番目のコード追加という別の SC になり、`errorEnvelopeSchema` と feature-inventory §1.1.2 も更新が必要）。
2. feature-inventory §1.2 の見出し「全 37」は誤り（実ルート 31）。§2.0.2 の「36」は 35 ルート（+ 静的配信）。
3. feature-inventory B-14 の推奨は KEEP だが、本移行では FIX（SC-05）。§7.2 表を参照する場合は本書 §2.1 を正とする。
4. `docs/api-reference.md` に `GET /api/v1/health`（SC-09）、不正 JSON の 422（SC-08）、Origin 検査（SC-02）を追記すること（移行完了時、target-architecture §7 L5）。
5. `docs/apis/testcases.md` の Gherkin 例に複数行ステップの字下げ（SC-22）を追記すること。
