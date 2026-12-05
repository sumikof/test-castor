# ADR-0007 `/api/v1` はバイト互換を維持し、検証は Zod を直接使う

- 状態: Accepted（2026-12-05）

## 状況
衛星エージェント等の外部クライアントが `/api/v1` を使う。エラー封筒 `{error:{code,message,details?,retryable}}`、検証失敗 422 `VALIDATION_FAILED`、
ETag/If-Match（428/409）、カーソルページング、同期プロトコル（202 による再開）が契約。
Void の `defineHandler.withValidator()` は検証失敗を 400 と独自形式で返し、形式を変更できない（検証済み）。

## 決定
- API は `routes/api/v1/**` に置き、パス・メソッド・ステータス・JSON 形状を互換に保つ。
- 入力検証は `src/schemas/` の Zod スキーマを `parseInput(schema, value)` で直接適用し、失敗時は `ApiError(VALIDATION_FAILED)` を投げる。
  エラー封筒への変換は `middleware/` の単一のエラーハンドラで行う。
- `withValidator` は使わない（400 を 422 に書き換えるレスポンス改変は脆いため）。

## 理由
- 外部契約は変えられない。Void 標準の検証を書き換えるより、Zod を直接呼ぶ数行の関数の方が単純で確実。
- UI はローダ/アクションを使い、API を型付き fetch で呼ばないため、`withValidator` の型付き fetch 連携の利点は得られない。

## 影響
- ページアクションの検証は Void 標準どおり `ValidationError`（フィールド別エラー）を使う。
