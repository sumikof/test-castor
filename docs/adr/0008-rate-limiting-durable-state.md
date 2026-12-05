# ADR-0008 レート制限は Void Durable State で実装

- 状態: Accepted（2026-12-05）

## 状況
旧実装は isolate ローカルのメモリ（固定ウィンドウ）で、Workers の複数 isolate 間で共有されず、期限切れバケットが解放されない（B-07）。

## 決定
`durable-objects/rate-limiter.ts`（`defineDurableState`）でキーごとの固定ウィンドウカウンタを持つ。
- ログイン: `(email, IP)` ごとに失敗 5 回 / 15 分（失敗のみ計上、既存仕様）。
- 現パスワード検証（プロフィールのパスワード変更・`PATCH /api/v1/auth/password`）: ユーザーごとに同じ閾値（B-20 修正）。
- 衛星同期: トークンごとに 120 リクエスト / 分。
閾値・ウィンドウは環境変数で変更可能（既存の変数名を維持）。

## 理由
- 全 isolate で一貫した制限になり、状態は Durable Object のストレージで期限管理される。Void 標準機能で追加インフラ不要。
- Workers Rate Limiting バインディングは期間が 10/60 秒に限られ、「失敗のみ 15 分」を表現できない。

## 影響
- Durable Object へのサブリクエストが 1 回増える（ログイン・同期要求時のみ）。
