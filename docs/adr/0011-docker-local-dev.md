# ADR-0011 ローカル開発は Docker Compose 上の Void 開発サーバ（workerd）

- 状態: Accepted（2026-12-05）

## 決定
- `docker compose up --build` のみで起動する。イメージは `node:24-bookworm-slim`（workerd は glibc 必須のため Alpine 不可）。
- コンテナ内で `vite dev --host 0.0.0.0` を実行。ソースはバインドマウント（ホットリロード）、`node_modules` はコンテナ側ボリューム、
  D1/Durable Object のローカル状態は名前付きボリューム（`voidPlugin({ persistTo })`）で永続化。
- マイグレーションは開発サーバ起動時に自動適用。開発用データ投入は冪等なシードを起動時に実行（`SEED_DEV_DATA=1` 既定、無効化可能）。
- ヘルスチェックは `GET /api/v1/health`。
- 開発用の `SESSION_SIGNING_KEYS` は compose.yaml の既定値で与える（本番は secret 必須）。`.env` は任意。Void はリポジトリ直下に `.env` 以外の `.env.*` があると開発サーバを起動しないため、`.env.example` は置かず、環境変数の正本は `env.ts`（型・既定値）とし、サンプル値は `docs/development.md` に記載する。
- テストもコンテナ内で実行できる（`docker compose run --rm app npm test`）。
- dev サーバーはソース（バインドマウント）の所有者の uid/gid で動き（`docker/entrypoint.sh`。依存の導入はイメージの非 root ユーザー `node`）、`node_modules`・`/app/.void`・`/state` は名前付きボリューム（ホストの `.void/` を書き換えない。C2-05 で追加）。

## 理由
ホストに Node.js や Cloudflare ログインを要求せず、本番と同じ workerd ランタイムで動かす。

## 影響
旧 `compose.yaml`（web + maintenance、オンプレ本番想定）と `scripts/docker-smoke.sh` は置き換える。
