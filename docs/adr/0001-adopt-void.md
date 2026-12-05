# ADR-0001 アプリケーション基盤に Void を採用する

- 状態: Accepted（2026-12-05）

## 状況
旧構成は Cloudflare Workers + Hono（手組みのルータ・ミドルウェア・エントリ 3 種）+ Drizzle + Zod + Hono JSX SSR + HTMX。
ルーティング、エントリ、マイグレーション適用、cron 配線、環境変数読込、ローカル実行（wrangler / Node / Docker）をすべて自前で組み立てており、
フレームワークが提供すべき部分の独自実装が全体の約 4 割を占めていた。

## 決定
Void 1.13.x（`void` + `@void/react`、Vite 8）を基盤にする。規約ディレクトリで構成する:
`routes/`（REST API）、`pages/`（UI）、`middleware/`、`db/`（schema + migrations）、`crons/`、`durable-objects/`、`env.ts`、`void.config.ts`。
アプリ固有のコードは `src/` に置く。Node.js は 24 系を使う（void CLI の要件）。

## 理由
- ファイルベースルーティング・ローダ/アクション・型付きルート・環境変数スキーマ・D1 マイグレーション自動適用・cron 登録・デプロイまで標準化され、独自配線を削除できる。
- ルートハンドラは Hono の Context そのもので、既存の Hono 知識・ミドルウェア（`hono/cookie`, `HTTPException`）がそのまま使える。
- 開発サーバが workerd（Cloudflare ランタイム）上で動き、本番との差異が小さい。

## 却下した代替案
- Hono を素のまま継続: 独自配線が残り、目的（Void の能力活用）に反する。
- React Router / TanStack Start + Void: ルーティングを二重管理する。Void Pages で要件を満たせる。

## 影響
- Node 22 → 24。CI・Docker・開発環境を更新。
- `void` は 1.x で更新が速い。依存は lockfile で固定し、更新時は回帰スイートで確認する。
- 既知の上流不具合: `env.ts` で必須宣言したキーに `.env` の値があると dev が起動しない → `SESSION_SIGNING_KEYS` は optional 宣言 + 実行時必須チェックで回避（`src/server/config.ts`）。
