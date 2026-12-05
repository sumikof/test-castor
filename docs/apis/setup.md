# 初期セットアップ API

## 概要

初回デプロイ直後に組織と管理者アカウントを作成するAPI。Organization が0件のときのみ実行可能。ユーザー認証は不要だが、運用者が Worker secret に設定した一度きりの秘密 `SETUP_TOKEN` を `X-Setup-Token` ヘッダで提示する必要がある（SC-30、ADR-0012）。

## エンドポイント一覧

| メソッド | パス | 用途 | 認証 |
|---|---|---|---|
| POST | `/api/v1/setup` | 初回セットアップ | ユーザー認証不要・`X-Setup-Token` 必須 |

---

## POST /api/v1/setup

### 説明

初回デプロイ直後に組織と管理者アカウントを作成する。Organization テーブルが0件のときのみ実行可能。既にOrganizationが存在する場合は `409 SETUP_ALREADY_COMPLETE` を返す。

### 認証・認可

ユーザー認証は不要。Organization が未存在であることが前提条件となる。

Organization が未存在の間は、ヘッダ `X-Setup-Token: <SETUP_TOKEN の値>` が必須（SC-30、ADR-0012）。

| 状況 | 応答 |
|---|---|
| ヘッダが無い・値が一致しない | 403 `FORBIDDEN`（`message`: `invalid or missing setup token (X-Setup-Token)`） |
| サーバに `SETUP_TOKEN` が無い（未設定・空白・32 バイト未満） | 403 `FORBIDDEN`（`message`: `setup is disabled: SETUP_TOKEN is not configured on the server`） |
| 値が一致する | 本文の検証へ進む |

- 判定は本文の検証より前に行う（トークンが無ければ 422 にはならず 403）。比較は定数時間、前後の空白は無視する。
- Organization が既に存在するときはヘッダを見ない。本文が正しければ 409、本文が不正なら 422（どちらもトークンの有無に関係しない）。
- クロスオリジン（`Origin` 不一致）の要求はトークンより前に 403 `FORBIDDEN` で拒否される（ADR-0006）。

### リクエスト仕様

| フィールド | 型 | 必須 | 説明 |
|---|---|---|---|
| organization_name | string | yes | 組織名 |
| admin_email | string | yes | 管理者メールアドレス |
| admin_password | string | yes | 管理者パスワード |
| admin_display_name | string | yes | 管理者の表示名 |

### リクエスト例

```http
POST /api/v1/setup
Content-Type: application/json
X-Setup-Token: <SETUP_TOKEN の値>
```

```json
{
  "organization_name": "株式会社Example",
  "admin_email": "admin@example.com",
  "admin_password": "secure-password-here",
  "admin_display_name": "管理太郎"
}
```

### レスポンス仕様

**201 Created**

| フィールド | 型 | 説明 |
|---|---|---|
| organization.id | string (UUID) | 作成された組織のID |
| organization.name | string | 組織名 |
| organization.created_at | integer (epoch ms) | 作成日時 |
| user.id | string (UUID) | 作成された管理者ユーザーのID |
| user.email | string | 管理者メールアドレス |
| user.display_name | string | 管理者の表示名 |
| user.role | string | 常に `"admin"` |
| user.created_at | integer (epoch ms) | 作成日時 |

### レスポンス例

```json
{
  "organization": {
    "id": "uuid",
    "name": "株式会社Example",
    "created_at": 1719388800000
  },
  "user": {
    "id": "uuid",
    "email": "admin@example.com",
    "display_name": "管理太郎",
    "role": "admin",
    "created_at": 1719388800000
  }
}
```

### エラー

| エラーコード | HTTP | 条件 |
|---|---|---|
| `FORBIDDEN` | 403 | Organization 未存在で、`X-Setup-Token` が無い・一致しない、またはサーバに `SETUP_TOKEN` が設定されていない（SC-30）。クロスオリジン要求 |
| `SETUP_ALREADY_COMPLETE` | 409 | Organization が既に存在し、本文が正しい（`X-Setup-Token` の有無に関係なく） |
| `VALIDATION_FAILED` | 422 | 入力値バリデーションエラー。Organization 未存在ならトークンが正しいときのみ、既に存在するならトークンに関係なく |

### 業務ルール

- Organization が1件以上存在する場合、このエンドポイントは一切の操作を受け付けない
- Organization が0件の間は `SETUP_TOKEN` を知っている者（運用者）だけが実行できる。セットアップ後は secret を削除してよい
- 組織と管理者ユーザーは単一トランザクションで同時に作成される
- 作成された管理者は `admin` ロールを持つ

---

## 共通仕様

日時表現・エラースキーマ等の共通仕様は [api-reference.md](../api-reference.md) を参照。
