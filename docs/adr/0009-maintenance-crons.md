# ADR-0009 定期メンテナンスは `crons/` で実行

- 状態: Accepted（2026-12-05）

## 決定
`crons/maintenance.ts` に `cron = '0 * * * *'` と `defineScheduled` ハンドラを置き、観測パージ・失効同期セッション sweep・失効 UI セッション削除・同期作業データのパージを行う。
旧オンプレ専用の `PRAGMA incremental_vacuum` と maintenance CLI は廃止（D1 はストレージ管理をプラットフォームが行う）。
ローカルでは Void 開発サーバの `/__void/scheduled` で手動起動できる。

## 理由
Void が cron を検出してデプロイ時に Cron Trigger を登録する。`wrangler.jsonc` の手書き設定と `scheduled` エントリ配線が不要になる。
