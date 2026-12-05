# TMS Web Service API リファレンス

## このドキュメントについて

TMS Web Service が公開する REST API の仕様書。UI層・衛星サービスの両方がこの API を通じてテストケースを操作する。

衛星同期プロトコル（`/sync/*`）については [sync-protocol.md](./sync-protocol.md) を参照。
認証・認可の詳細については [auth-security.md](./auth-security.md) を参照。

---

## 共通仕様

### ベースパス

すべてのエンドポイントは `/api/v1/` 配下に配置する。

```
/api/v1/projects
/api/v1/projects/:pid/testcases
/api/v1/projects/:pid/testcases/:id
...
```

### リソース階層化（IDOR 防止）

すべてのリソースは `projects/:pid` 配下に階層化する。フラットパス（例: `/api/testcases/:id`）は提供しない。

各ルートは先頭で `requireApiActor`（認証・role）と `resolveProject`（`:pid` を呼び出し元の組織で解決）を呼び、以降の検索は解決済みのプロジェクト ID で絞る。
セッションのユーザーが他組織・存在しないプロジェクトを指定すると **404 `NOT_FOUND`**（存在隠蔽）、API トークンが自分のプロジェクト以外を指定すると **403 `CROSS_TENANT`**。
`:pid` 配下に無い ID（他プロジェクトのテストケース等）も 404。

### 日時表現

すべての日時値は JSON 上で **epoch ms（ミリ秒単位の整数）** として表現する。

```json
{ "created_at": 1719388800000, "updated_at": 1719392400000 }
```

### コレクション応答の統一構造

すべてのコレクション系レスポンスは `{ items, ... }` でラップする（将来のページング追加を非破壊化）。

```json
{
  "items": [...],
  "next_cursor": "eyJjcmVhdGVkX2F0IjoxNzE5...",
  "has_more": true
}
```

### カーソルベースページング

- タイブレーカー: `(created_at, id)` の安定ソート
- レスポンス: `{ items, next_cursor, has_more }`
- `total` は重い場合は任意/概算（必須ではない）
- `next_cursor` が `null` または `has_more: false` で末尾

### バージョニング規約

| 変更種別 | 扱い |
|---|---|
| 任意フィールドの追加 | 非破壊（同一バージョン `v1` 内） |
| 必須フィールドの追加・改名・削除 | 新バージョン（`v2`）でのみ |
| 未知フィールド | Zod `strip` で無視（エラーにしない） |

### リクエスト本文と入力検証

- JSON を受け取るエンドポイントは `Content-Type: application/json`（`application/*+json` も可）で送る。
- Content-Type が JSON で本文が空・不正な JSON の場合は **422 `VALIDATION_FAILED`**、`details: [{"path":"","msg":"malformed JSON body"}]`（旧実装の 500 から修正。SC-08）。
- Content-Type が JSON 以外（フォーム送信など）の場合は本文を `{}` として検証するので、必須項目の欠落として 422 になる。
- 検証失敗は 422 `VALIDATION_FAILED`、`details` はフィールドごとの `[{"path":"a.b.0","msg":"…"}]`。未知のキーは無視する。
- 本文サイズの上限は後述（413）。

### 認証と CSRF（Origin 検査）

- 認証はセッション Cookie（`POST /api/v1/auth/login` で発行）か `Authorization: Bearer <token>`（API トークン）。API トークンを受け付けるのはテストケースの参照系 GET（一覧・単体・Gherkin・history・identities・observations・diff）と `/sync/*`（start / chunk / commit はトークンのみ、status は両方）だけで、それ以外はセッション Cookie のみ（トークンで呼ぶと 403）。
  Bearer を送った要求は Cookie を見ない。不正なトークンは 401 `UNAUTHORIZED`（`invalid token`）。
- Bearer を伴わない POST / PUT / PATCH / DELETE（Cookie 認証と、未認証の login・setup）は Origin 検査の対象: `Origin` ヘッダが自オリジンと異なる（`null` を含む）か、
  `Sec-Fetch-Site` が `same-origin` / `none` 以外なら **403 `FORBIDDEN`**（`cross-origin request rejected`）。`Origin` も `Sec-Fetch-Site` も送らないクライアント（curl、サーバ間）は通る。
- CSRF トークンは無い。旧クライアントが送る `X-CSRF-Token` ヘッダは無視される（送っても害はない）。`csrf` Cookie は発行しない。
- レート制限（ログイン・パスワード変更・同期）を超えると 429 `RATE_LIMITED` + `Retry-After`。値は [auth-security.md](./auth-security.md#流量制御レート制限)。

### キャッシュ

`/api/*` の全応答に `Cache-Control: private, no-store` が付く。

---

## 統一エラースキーマ

すべてのエラーレスポンスは以下の統一構造で返す。

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "title is required",
    "details": [
      { "path": "title", "msg": "Required" }
    ],
    "retryable": false
  }
}
```

### 安定エラーコード

| code | HTTP | 意味 |
|---|---|---|
| `VALIDATION_FAILED` | 422 | 入力値バリデーションエラー |
| `OCC_CONFLICT` | 409 | 楽観的排他制御の競合（version不一致） |
| `DUPLICATE_SYNC_SESSION` | 409 | 同一 `(project_id, origin)` の能動セッションが既存 |
| `CROSS_TENANT` | 403 | API トークンで自分のプロジェクト以外の `:pid` を指定した（セッションのユーザーが他組織を指定した場合は存在隠蔽のため `NOT_FOUND` 404） |
| `NOT_FOUND` | 404 | リソースが存在しない |
| `SESSION_EXPIRED` | 410 | 同期セッションが失効済み |
| `RATE_LIMITED` | 429 | レート制限超過 |
| `UNAUTHORIZED` | 401 | 認証失敗 |
| `SETUP_ALREADY_COMPLETE` | 409 | 初期セットアップ済み |
| `PRECONDITION_REQUIRED` | 428 | If-Match ヘッダ未指定 |
| `NO_DRIFT` | 422 | drift 未発生のテストケースに accept-fingerprint を実行 |
| `FORBIDDEN` | 403 | role 超過（能力マトリクス上、認証は成功しているが権限が不足。[auth-security.md](./auth-security.md#到達面の分離)参照）。クロスオリジンの変更要求（ADR-0006）、初期セットアップの `X-Setup-Token` 不足・不一致（SC-30）にも使う |
| `INTERNAL` | 500 | 予期しないサーバーエラー。メッセージは固定文言のみを返し、詳細はサーバー側の構造化ログにのみ記録する |

リクエスト本文がサイズ上限を超えた場合は HTTP **413** で、`code` は `VALIDATION_FAILED` のまま（新しいコードは追加しない）、
`message` は `"request body too large"`、`details` は `[{"path":"","msg":"request body exceeds <上限> bytes"}]`。
上限は `/api/v1/auth/*`・`/api/v1/setup` が 64 KiB、同期 chunk が 10 MiB、その他の `/api/*` が 1 MiB（SC-27、`middleware/03.body-limit.ts`）。

`retryable` が `true` なのは `RATE_LIMITED` と `INTERNAL` だけ（`src/schemas/errors.ts`）。

409 の二義性（OCC vs 同期セッション重複）は `code` フィールドで分離する。衛星は `code` に基づいて自動回復分岐を実装できる。

---

## 楽観的排他制御（OCC）

テストケースの並行更新を防ぐ。

- **GET レスポンス:** 現在の `version` を弱 ETag で返す
  ```
  ETag: W/"3"
  ```
- **PATCH リクエスト:** `If-Match` ヘッダで version を指定
  ```
  If-Match: "3"
  ```
- **不一致時:** `409 OCC_CONFLICT` を返す

`version` は人間所有列（title, target, category, given, when, then, parameters, status, confidence, metadata）の更新時のみインクリメントされる。衛星同期によるシステム可変列の更新では bump しない。

---

## PATCH セマンティクス

| フィールドの状態 | 意味 |
|---|---|
| キーが存在し値を持つ | そのフィールドを更新 |
| キーが未指定 | そのフィールドは不変 |
| キーに明示的 `null` | そのフィールドをクリア |

```json
{
  "title": "新しいタイトル",
  "target": null,
  "given": "更新された事前条件"
}
```

上記の例: `title` と `given` を更新、`target` をクリア、他のフィールドは不変。

---

## エンドポイント一覧

各APIグループの詳細仕様は個別ドキュメントを参照。

### ヘルスチェック

| メソッド | パス | 用途 | 認証 |
|---|---|---|---|
| GET | `/api/v1/health` | 生存確認（Docker のヘルスチェック・デプロイ後の確認） | 不要 |

応答は常に `200 {"status":"ok"}`。DB にも署名鍵にも依存しない（`SESSION_SIGNING_KEYS` 未設定でも 200）。SC-09 で新設。

### 初期セットアップ

→ 詳細: [apis/setup.md](./apis/setup.md)

| メソッド | パス | 用途 | 認証 |
|---|---|---|---|
| POST | `/api/v1/setup` | 初回セットアップ | ユーザー認証不要。組織 0 件の間は `X-Setup-Token`（`SETUP_TOKEN`）必須、無い・誤りは 403（SC-30） |

### 認証

→ 詳細: [apis/auth.md](./apis/auth.md)

| メソッド | パス | 用途 | 認証 |
|---|---|---|---|
| POST | `/api/v1/auth/login` | ログイン | 不要 |
| POST | `/api/v1/auth/logout` | ログアウト | セッション Cookie |
| GET | `/api/v1/auth/me` | 現在のユーザー情報取得 | セッション Cookie |
| PATCH | `/api/v1/auth/password` | パスワード変更（本人） | セッション Cookie |
| POST | `/api/v1/auth/password-reset-request` | パスワードリセット要求 `[※未実装]` | 不要 |

### ユーザー管理

→ 詳細: [apis/users.md](./apis/users.md)

| メソッド | パス | 用途 | 最低 role |
|---|---|---|---|
| GET | `/api/v1/users` | ユーザー一覧 | admin |
| POST | `/api/v1/users` | ユーザー作成 | admin |
| GET | `/api/v1/users/:id` | ユーザー詳細 | admin |
| PATCH | `/api/v1/users/:id` | ユーザー更新（ロール変更等） | admin |
| POST | `/api/v1/users/:id/reset-password` | パスワードリセット（管理者操作） | admin |

### プロジェクト

→ 詳細: [apis/projects.md](./apis/projects.md)

| メソッド | パス | 用途 | 最低 role |
|---|---|---|---|
| GET | `/api/v1/projects` | プロジェクト一覧 | viewer |
| POST | `/api/v1/projects` | プロジェクト作成 | admin |
| PATCH | `/api/v1/projects/:pid` | プロジェクト更新 | admin |

### テストケース

→ 詳細: [apis/testcases.md](./apis/testcases.md)

| メソッド | パス | 用途 | 最低 role |
|---|---|---|---|
| GET | `/api/v1/projects/:pid/testcases` | テストケース一覧 | viewer |
| POST | `/api/v1/projects/:pid/testcases` | テストケース作成（手動） | editor |
| GET | `/api/v1/projects/:pid/testcases/:id` | 単体取得 | viewer |
| PATCH | `/api/v1/projects/:pid/testcases/:id` | 編集（status変更含む） | editor |
| DELETE | `/api/v1/projects/:pid/testcases/:id` | アーカイブ | editor |
| GET | `/api/v1/projects/:pid/testcases/:id/history` | 変更履歴 | viewer |
| GET | `/api/v1/projects/:pid/testcases/:id?format=gherkin` | Gherkin ビュー | viewer |
| POST | `/api/v1/projects/:pid/testcases/:id/accept-fingerprint` | drift 解消 | editor |
| GET | `/api/v1/projects/:pid/testcases/:id/identities` | Identity 情報 | viewer |
| GET | `/api/v1/projects/:pid/testcases/:id/observations` | 観測履歴 | viewer |
| GET | `/api/v1/projects/:pid/testcases/:id/diff` | 構造化 Diff | viewer |
| POST | `/api/v1/projects/:pid/testcases/bulk` | 一括操作 | editor |

### API トークン管理

→ 詳細: [apis/tokens.md](./apis/tokens.md)

| メソッド | パス | 用途 | 最低 role |
|---|---|---|---|
| POST | `/api/v1/projects/:pid/tokens` | トークン発行 | admin |
| GET | `/api/v1/projects/:pid/tokens` | トークン一覧 | admin |
| DELETE | `/api/v1/projects/:pid/tokens/:id` | トークン失効 | admin |

---

## 冪等性

### Idempotency-Key ヘッダ

同期プロトコルの `chunk`/`commit` エンドポイントでは `Idempotency-Key` ヘッダを受理する（スペック D-10）。

```
Idempotency-Key: "client-generated-unique-key"
```

**実装済みの事実:** 現状はヘッダを受理するのみで、値の読み取り・メモ化ストアへの保存のいずれも行わない（構造的冪等性のみに依拠する設計）。冪等性は一意制約（`(external_ref, origin, sync_token, fingerprint)` 等）+ `ON CONFLICT DO NOTHING`、および commit 全工程の冪等な WHERE 述語で保証されており、これのみで十分堅牢である。同一キーでの再送に対して前回と完全に同一のレスポンス（例: chunk の `outcome`）が返るとは限らない — たとえば1回目が `inserted`（新規変化点として記録）、再送時が `duplicate`（既存の指紋と一致のため記録省略）になるケースがあるが、これは意味論的に等価であり実害はない。短期メモ化によるレスポンスの完全な同一性保証は、将来の多重防御オプションとして据え置く（現時点では未実装）。

---

## origin 正規化規約

`origin` はテナント内で衛星を一意に識別する文字列。mirror 権威・stale 判定が完全一致に依存するため、以下のルールで正規化する。

| ルール | 説明 |
|---|---|
| 小文字 | 大文字は受け付けない（Zod で検証） |
| 許可文字 | `[a-z0-9\-_.]` のみ |
| 既知プレフィックス推奨 | `discovery-`, `testgen-`, `selfhealing-` など |
| 最大長 | 128文字 |

例: `discovery-v1`, `testgen-junit.prod`, `selfhealing-ci`

---

## 関連ドキュメント

- [sync-protocol.md](./sync-protocol.md) — 衛星同期プロトコル（start/chunk/commit）
- [auth-security.md](./auth-security.md) — 認証・認可・テナント境界
- [data-model.md](./data-model.md) — エンティティ定義・状態機械
- [architecture.md](./architecture.md) — 全体アーキテクチャ
- [usecase.md](./usecase.md) — ユースケース集
- [screens.md](./screens.md) — 画面一覧・画面遷移図
