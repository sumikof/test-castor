# ADR-0004 オンプレ Node.js ランタイムを廃止し、SQLite→D1 データ移行手順で代替

- 状態: Accepted（2026-12-05）

## 状況
旧構成は Workers に加え Node.js + better-sqlite3 で同一アプリを起動でき（`src/entry/node.ts`、Docker イメージ、maintenance CLI）、
docs/architecture.md は可搬性を設計原則としていた。これは業務機能ではなく配備形態の選択肢である。
なお旧オンプレ構成は既存 DB に対しマイグレーションを毎回再実行して再起動に失敗する不具合（B-01）を抱えていた。

## 決定
オンプレ Node ランタイムを廃止する。サポートする実行環境は Cloudflare Workers（直接デプロイ、または Cloudflare アカウント上の自己ホスト Void Platform）とする。
既存のオンプレ SQLite データは `docs/data-migration.md` の手順（SQLite ダンプ → D1 へインポート）で移行する。

## 理由
- Void の `target: 'node'` は `void/db`・`void/env`・Durable State を import するアプリをビルドできない。両立にはストレージ抽象・設定ファサード・二重ビルド・二重テストが必要で、
  「Void 標準機能と重複する独自実装を廃止し、不要なレイヤーを持たない」という方針と正面から衝突する。
- レート制限（Durable State）や cron など Workers 前提の標準機能を使えるようになる。
- 自己ホストの要件は「自社管理の Cloudflare アカウントで運用する」Void Platform で代替できる。

## 却下した代替案
- dual-target ビルド（Architect 推奨）: 上記のとおりレイヤーと検証面が倍になる。
- `vite preview`（Miniflare）を本番として常駐: 開発ツールであり本番ランタイムとしてサポートされない。

## 承認状況
feature-inventory §10 は本件を「プロダクトオーナー判断事項」としている。本決定は移行目標（「既存の実装方法ではなく業務仕様・機能・データ・外部インターフェースを引き継ぐ」）の委任範囲で Team Leader が行ったものであり、
プロダクトオーナーの事後確認対象としていた。

**2026-12-05 にプロダクトオーナーがオンプレ Node.js ランタイムの削除を承認した**（本番デプロイと初期セットアップの完了後）。本決定は確定とする。

## 制約の明記
Void Platform の自己ホストも利用者の Cloudflare アカウント上で動作する。**インターネットから隔離された（air-gapped）オンプレ環境では本製品を運用できなくなる。**

## 影響（意図的な仕様変更）
- `npm run start:node` / `maintenance:node`・オンプレ用 Dockerfile・`@hono/node-server`・`better-sqlite3`・`@libsql/client` の直接依存を削除。
- Docker は**ローカル開発**用途（ADR-0011）に変わる。
- オンプレ利用者は D1 へデータ移行が必要。移行手順とロールバック手順を `docs/data-migration.md` に記し、ローカルで検証する。
  手順はマイグレーション適用済みの D1 へ**データのみ**を外部キー順に投入する（`sqlite3 .dump` の `BEGIN TRANSACTION`/`PRAGMA` 行は D1 が拒否するため除去）。
  有効中の同期セッション（`sync_sessions` 等の作業データ）は移行しない。
