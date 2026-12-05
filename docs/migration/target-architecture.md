# 目標アーキテクチャ（Void 移行設計書）— 設計記録

> **これは 2026-12-05 時点の移行設計の記録で、更新しない。** 現行の構成・横断方針・ミドルウェア順序・UI パターンの正本は
> [docs/architecture.md](../architecture.md)（本書 §1–§4、§7「ミドルウェア順序」、§8 を統合済み）。両者が食い違う場合は architecture.md が正。
> 本書に残す価値があるのは §5（意図的な仕様変更の要約）、§6（実装タスク分割）、§7（設計レビュー指摘 C1/H1–H6/M1–M7 と対応）で、
> 他の文書・コードコメントが「target-architecture §7 H5」のように参照している。
> 既知の差分: §8.2–8.4 の `c.set()` 方式は実装では `formState()`（`src/ui/server/page.ts`）になった。§3.2 の `requirePageUser(c, role?)` は
> 現行の署名と異なる場合がある（`src/server/auth/guards.ts` が正）。CSS は `public/app.css` ではなく `src/ui/app.css`。

正本: 判断理由は `docs/adr/`、業務仕様と受け入れ基準は `docs/migration/feature-inventory.md`、Void の検証結果は `docs/migration/void-research.md`。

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
| C1 | オンプレ廃止の PO 承認・データ移行手順 | ADR-0004 に承認状況（2026-12-05 に PO 承認済み）と air-gapped 不可を明記。`docs/data-migration.md` を作成しローカルで実演検証する（担当: Platform） |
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
| P0 Platform | ルート設定一式（package.json, vite/void config, tsconfig, env.ts, Docker）, `db/**`, `middleware/01-03,05`, `src/server/{config,errors,clock,db-utils,validation}.ts`, `src/schemas/errors.ts`, `tests/db/` ハーネス, `docs/data-migration.md`, 旧ファイル削除 |
| B1 Backend A | `src/server/auth/**`, `src/server/{users,projects,tokens,setup,rate-limit}.ts`, `durable-objects/**`, `middleware/04.session.ts`, `routes/api/v1/{health,setup,auth,users}/**`, `routes/api/v1/projects/index.ts`, `routes/api/v1/projects/[pid]/index.ts`, `routes/api/v1/projects/[pid]/tokens/**` |
| B2 Backend B | `src/domain/**`, `src/schemas/**`（errors.ts 以外）, `src/server/{testcases,history,serializers,maintenance}.ts`, `src/server/sync/**`, `routes/api/v1/projects/[pid]/{testcases,sync}/**`, `crons/**` |
| F1 Frontend | `pages/**`, `src/ui/**`, `public/**` |

## 8. UI パターン（検証済み）

P0 スパイク（2026-12-05、Void 1.13.1 / @void/react 1.13.1）で、リポジトリ外のスクラッチアプリを `vite dev` と `vite build && vite preview` で起動し、
curl と Playwright（JS 有効・無効の両方）で確認した結果。Frontend（`pages/**`）はこのパターンに従う。

### 8.0 前提（全パターン共通）
- 変更系フォームは**プレーンフォーム** `<form method="post" action="?<アクション名>">`。`useForm`/`<Form>` は JS 必須なので使わない。
- **JS 有効時もクライアントルータはプレーンフォームを横取りしない**（Playwright で POST は毎回 `document` 要求＝通常のページ遷移）。
  したがって JS 有効・無効で挙動は同一になり、テストも同じ期待値でよい。`<Link>` による GET 遷移のみクライアントルータが処理する。
- アクションが値を返さない（または例外 `ValidationError`）と、**同じ POST 要求の中でローダが再実行され**、ページが `200` で描画される。URL は `?<アクション名>` 付きのまま（再読み込みすると再送確認が出る）。
- ローダは POST の再描画でも呼ばれる（`c.req.method === 'POST'`）。**ローダは副作用を持たない**こと。
- アクション内で `c.set()` した値は、続くローダ再実行で `c.get()` できる（同一 Hono Context）。型は `declare module 'void' { interface CloudContextVariables { … } }` で宣言する（`user` は Void 予約済み）。
- アクション内の `c.header()`（例 `Cache-Control: no-store`）は再描画レスポンスに残る。
- 別オリジンからのページ POST は Void が `403` で拒否する（`Origin: https://evil.example` で確認）。

### 8.1 (a) 名前付きアクション + 303 PRG
```ts
// pages/projects/new.server.ts
export const actions = {
  create: defineHandler(async (c) => {
    // …検証・作成…
    return c.redirect('/projects?flash=project_created', 303);
  }),
};
```
```tsx
<form method="post" action="?create">…<button type="submit">作成</button></form>
```
`POST /projects/new?create` → `303 Location: /projects?flash=project_created`（JS 有無とも確認）。

### 8.2 (b) 検証エラー: フィールドエラー + 入力値の再表示
アクションは入力値を `c.set()` に積んでから `ValidationError` を投げる。ローダはそれを props に載せ、コンポーネントは `ErrorsContext` からエラーを読む。
```ts
// *.server.ts
import { defineHandler } from 'void';
import { ValidationError } from 'void/handler';

declare module 'void' {
  interface CloudContextVariables { formValues: Record<string, string> | undefined }
}

export const loader = defineHandler((c) => ({
  // …表示用データ…
  formValues: c.get('formValues') ?? null, // 検証エラー時だけ値が入る
}));

export const actions = {
  create: defineHandler(async (c) => {
    const body = await c.req.parseBody();
    const values = { name: String(body.name ?? ''), note: String(body.note ?? '') };
    if (values.name.trim() === '') {
      c.set('formValues', values);
      throw new ValidationError({ name: '名前を入力してください' });
    }
    // …作成…
    return c.redirect('/items?flash=created', 303);
  }),
};
```
```tsx
// *.tsx
import { ErrorsContext } from '@void/react';
import { useContext } from 'react';

const errors = useContext(ErrorsContext) ?? {}; // エラー無しは {}
const values = props.formValues ?? { name: '', note: '' };
<input name="name" defaultValue={values.name} />
{errors.name && <p data-testid="…-error">{errors.name}</p>}
```
結果: `200`、URL `/items?create`、エラー文言と入力値（`note=keepme` 等）が再表示される（JS 有無とも）。
ローダで `await c.req.parseBody()` を直接読んでも同じ値が取れることを確認したが、アクションが正規化した値を明示的に渡す `c.set` 方式を標準とする。
パスワード欄は再表示しない（`defaultValue` を渡さない）。

### 8.3 (c) 楽観ロック競合: 200 + バナー + 利用者の編集内容
```ts
export const actions = {
  save: defineHandler(async (c) => {
    const body = await c.req.parseBody();
    const result = await updateTestCase(/* …, expectedVersion: Number(body.version) */);
    if (result.kind === 'conflict') {
      c.set('conflict', { title: String(body.title), /* …編集中の全項目… */ });
      return; // ローダ再実行 → 200 で再描画
    }
    return c.redirect(`/projects/${pid}/testcases/${id}?flash=testcase_updated`, 303);
  }),
};
// loader: return { testCase, conflict: c.get('conflict') ?? null };
```
```tsx
{conflict && <div data-testid="occ-conflict-banner">…</div>}
<input type="hidden" name="version" value={testCase.version} />      {/* 最新 version */}
<input name="title" defaultValue={conflict?.title ?? testCase.title} /> {/* 利用者の編集を優先 */}
```
結果: `200`、バナー表示、入力欄は利用者の編集内容、hidden `version` はローダが読んだ最新値（再送すると意図的に上書きできる）。

### 8.4 (d) POST 応答での一回限りの秘密（平文トークン）
```ts
export const loader = defineHandler((c) => ({ issued: c.get('issuedToken') ?? null /* + 一覧等 */ }));
export const actions = {
  issue: defineHandler(async (c) => {
    const { plaintext } = await issueToken(/* … */);
    c.set('issuedToken', plaintext);
    c.header('Cache-Control', 'no-store');
    // return しない → 200 で同じページを描画（PRG しない）
  }),
};
```
結果: `POST /token?issue` → `200`、`Cache-Control: no-store`、平文が描画される。リダイレクトしないので平文は URL・履歴・フラッシュに残らない。
（`middleware/01.security.ts` はセッション Cookie 付きの HTML に `Cache-Control: private, no-store` を付けるので、どちらにせよ保存されない。）

### 8.5 (e) アクション専用ページ（`POST /logout`）
`.server.ts` だけ（コンポーネント無し）のページは**ルートとして登録されず 404**。コンポーネントが必要で、GET はローダで 404 にする:
```ts
// pages/logout.server.ts
import { deleteCookie } from 'hono/cookie';
export const loader = defineHandler((c) => c.notFound()); // GET /logout → 404
export const actions = {
  logout: defineHandler(async (c) => {
    // …セッション行削除…
    deleteCookie(c, 'session', { path: '/' });
    return c.redirect('/login', 303);
  }),
};
```
```tsx
// pages/logout.tsx
export default function Logout() {
  return null;
}
```
結果: `POST /logout?logout` → `303 /login` + `Set-Cookie: session=; Max-Age=0; Path=/`。`GET /logout` → 404。名前無し `POST /logout` → 404（`actions.default` を定義しない限り）。
ヘッダのログアウトフォームは `<form method="post" action="/logout?logout">`。

### 8.6 (f) アクションからの 403
- ローダで `throw new HTTPException(403, { message })` → `pages/_error.tsx` が `status 403` で描画される（`_error.server.ts` の `head()` でタイトル `アクセス拒否 - TMS` も確認）。
- **アクションで `HTTPException(403)` を投げると、エラーコンポーネントは使われず `403 text/plain`（本文はメッセージのみ）**になる（Void の仕様: エラーコンポーネントはページの GET/HEAD のみ）。グローバルミドルウェアから投げても POST は同じく text/plain。
- `c.status(403)` して何も返さないと、通常のページが 403 ステータスで描画される（エラーページではない）。

採用パターン: ページの権限ガードは**ローダとアクションの両方**で行い、アクションで権限不足を検出したら**同じページの GET へ 303** し、
GET 側のローダガードが `HTTPException(403)` を投げて 403 ページ（`page-403-title` / `page-403-message`）を出す:
```ts
save: defineHandler(async (c) => {
  if (!canEdit(c)) return c.redirect(`/projects/${pid}/testcases/${id}/edit`, 303); // → GET で 403 ページ
  // …
}),
```
通常の画面操作では GET 時点で 403 になるため、アクション側の分岐は「権限が途中で変わった」「手作りの POST」の場合だけ通る。

### 8.7 (g) まとめ: JS 有効時の挙動
| 操作 | JS 無効 | JS 有効 |
|---|---|---|
| プレーンフォーム POST | 通常遷移 | **同じく通常遷移**（ルータは介入しない） |
| `<Link>` | 通常遷移 | クライアント遷移（ローダデータのみ取得） |
| 検証エラー | 200 再描画（`?action` URL） | 同じ |

### 8.8 CSP（本番）
`vite build && vite preview` で、ハイドレーション・`<Link>` 遷移・プレーンフォーム POST を Playwright で操作し、`securitypolicyviolation` を収集した。
本番 HTML に実行可能なインラインスクリプトは無い（ページデータは `<script type="application/json">`）。Void のクライアントは `style` 属性を書き込むため、
`style-src-attr 'unsafe-inline'` のみ許可して違反 0 件。最終値は `middleware/01.security.ts` の `CONTENT_SECURITY_POLICY`（dev サーバでは送らない）。
Frontend はインライン `<script>`/`<style>` 要素と外部オリジンの資源を使わないこと（スタイルは `public/app.css` か Vite の CSS import）。
