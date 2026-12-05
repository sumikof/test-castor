# Architecture Decision Records

Void 移行（2026-12）で行った主要な設計判断。各 ADR は「状況 / 決定 / 理由 / 却下した代替案 / 影響」で記す。
状態が変わったら新しい ADR で置き換え、旧 ADR の状態を `Superseded by ADR-xxxx` に更新する（削除しない）。

| # | タイトル | 状態 |
|---|---|---|
| [0001](0001-adopt-void.md) | アプリケーション基盤に Void を採用する | Accepted |
| [0002](0002-ui-react-pages-plain-forms.md) | UI は Void Pages（React）+ プレーンフォーム PRG。Hono JSX / HTMX を廃止 | Accepted |
| [0003](0003-data-access-void-db.md) | データアクセスは `void/db`（Drizzle on D1）に一本化し、ストレージ抽象を廃止 | Accepted |
| [0004](0004-drop-onprem-node-runtime.md) | オンプレ Node.js ランタイムを廃止し、SQLite→D1 データ移行手順で代替 | Accepted |
| [0005](0005-keep-custom-auth.md) | 認証は既存方式（署名付きセッション Cookie・PBKDF2・API トークン）を維持し Better Auth は採用しない | Accepted |
| [0006](0006-csrf-origin-checks.md) | CSRF 対策を二重送信トークンから Origin 検査へ移行 | Accepted |
| [0007](0007-api-contract-and-validation.md) | `/api/v1` はバイト互換を維持。検証は Zod を直接使い独自エラー封筒を返す | Accepted |
| [0008](0008-rate-limiting-durable-state.md) | レート制限は Void Durable State で実装 | Accepted |
| [0009](0009-maintenance-crons.md) | 定期メンテナンスは `crons/` で実行 | Accepted |
| [0010](0010-toolchain-and-testing.md) | ツールチェーン（Node 24・素の Vite/Vitest・oxlint）とテスト戦略 | Accepted |
| [0011](0011-docker-local-dev.md) | ローカル開発は Docker Compose 上の Void 開発サーバ（workerd） | Accepted |
| [0012](0012-setup-token.md) | 初期セットアップを一度きりの秘密 `SETUP_TOKEN` で保護する | Accepted |
| [0013](0013-pbkdf2-workers-ceiling.md) | PBKDF2 の反復回数を Workers の上限 100,000 に合わせる | Accepted |
