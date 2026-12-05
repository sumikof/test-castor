# TMS Web Service

Agentic QA プラットフォームのハブとなる、構造化テストケース管理 Web サービス。
テストケースの人手管理（作成・編集・承認・履歴）と、衛星エージェント（Discovery 等）からの同期取り込み
（start / chunk / commit）、drift / stale 検知、レビュー UI を提供する。

## 技術スタック

| 層 | 採用技術 |
|---|---|
| フレームワーク | [Void](https://void.cloud) 1.13.1（Vite 8、ルートハンドラは Hono の Context） |
| UI | `@void/react` + React 19 の SSR ページ（`pages/`）。変更はプレーンフォーム + 名前付きアクション（JS 無しでも動作） |
| API | `routes/api/v1/**`（REST・衛星同期プロトコル）。入力検証は Zod |
| DB | Cloudflare D1（`void/db` = Drizzle ORM）。スキーマ `db/schema.ts`、マイグレーション `db/migrations/` |
| レート制限 | Durable Object（`durable-objects/rate-limiter.ts`） |
| 定期処理 | Cron（`crons/maintenance.ts`、毎時） |
| 実行環境 | Cloudflare Workers。ローカルは Docker Compose 上の Void 開発サーバ（workerd） |

構成の詳細は [docs/architecture.md](docs/architecture.md)、設計判断は [docs/adr/](docs/adr/README.md)。

## クイックスタート（Docker）

ホストに必要なのは Docker だけ。

```sh
docker compose up --build
```

- http://127.0.0.1:5173 を開く（ループバックにだけ公開。ポートは `TMS_HOST_PORT=5174 docker compose up` で変更）。
- 起動時に `db/migrations` がローカル D1 に自動適用され、開発用シードが入る。
- dev サーバーはチェックアウトの所有者（ホストのユーザー）の uid/gid で動く（`docker/entrypoint.sh`）。`node_modules`・Void の生成物（`/app/.void`）・ローカル D1 は名前付きボリュームで、ホストの `.void/` は書き換えない。
  以前のイメージ（root で動作）のボリュームが残っていれば一度 `docker compose down -v`。

| 開発用シード | 値 |
|---|---|
| 管理者 | `admin@example.com` / `dev-admin-password` |
| 組織・プロジェクト | Dev Organization / Sample Project（テストケース 1 件） |

シード無しで `/setup` から始めるには `SEED_DEV_DATA=0 docker compose up --build`（既存データがあれば先に `docker compose down -v`）。
セットアップトークン欄には `compose.yaml` の既定値 `dev-only-setup-token-not-for-production` を入れる。
開発用の署名鍵とセットアップトークンは `compose.yaml` の既定値で与えられる（ローカル専用。本番では使わない）。
ヘルスチェックは `GET /api/v1/health`（`{"status":"ok"}`）。詳細は [docs/development.md §5](docs/development.md#5-docker-でのローカル開発)。

## ホストで直接動かす（Node 24）

Node.js **24.22 以上**が必要（void CLI の要件。`package.json` の `engines` が `>=24.22`。`.node-version` はメジャー版 `24` だけを指定するので、版管理ツールが古い 24.x を選んだら 24.22 以上に上げる）。

```sh
npm ci
echo 'SESSION_SIGNING_KEYS={"dev":"dev-only-signing-key-not-for-production"}' > .env   # ローカル専用の鍵
echo 'SETUP_TOKEN=dev-only-setup-token-not-for-production' >> .env                       # ローカル専用（/setup で入力）
npm run dev            # http://127.0.0.1:5173 。初回は /setup で組織と管理者を作る（トークン欄に上の値）
```

- `.env` は gitignore 済み。`.env.example` のような `.env.*` ファイルを置くと Void の dev サーバが起動しないので置かない（変数の正本は `env.ts`）。
- dev サーバは 1 チェックアウトにつき 1 つ（`.void/local-d1.json` を共有）。ポートは既定 5173 で `strictPort`（使用中なら起動失敗）、`VITE_PORT=5180 npm run dev` で変更できる。Docker 版と同時に起動しない。
- 手順の詳細・トラブルシュートは [docs/development.md](docs/development.md)。

## npm scripts

| コマンド | 内容 |
|---|---|
| `npm run dev` | `vite dev`: Void 開発サーバ（workerd + ローカル D1、マイグレーション自動適用） |
| `npm run build` | `vite build`: 本番ビルド |
| `npm run preview:local` | `scripts/preview-local.sh`: build → プレビュー用 D1 にマイグレーション → `vite preview`（127.0.0.1:4173）。本番相当の確認はこちら |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | `oxlint .`（クライアントコードからの zod / サーバモジュール import 禁止も含む） |
| `npm run lint:unused` | `knip`: 未使用のファイル・export・依存の検出 |
| `npm run format` / `npm run format:check` | `oxfmt .` / `oxfmt --check .` |
| `npm test` | `vitest run`（unit + 実 D1 を使う db テスト） |
| `npm run test:regression` | `tests/regression/run.sh`: 新しい dev サーバに対する API / UI 回帰スイート |
| `npm run check` | lint → lint:unused（knip）→ format:check → typecheck → test（コミット前に必ず通す。CI も同じ） |

`postinstall` は `void prepare`（`.void/` に型などを生成）。DB 操作は `npx void db status|migrate|execute|reset|generate`。

## テスト

| 種類 | コマンド | 備考 |
|---|---|---|
| 単体 + DB | `npm test` | DB テストは Miniflare の実 D1 に全マイグレーションを適用して実行 |
| 品質ゲート | `npm run check` | lint（oxlint）+ lint:unused（knip）+ format:check（oxfmt）+ typecheck + test |
| 回帰（API / UI） | `npm run test:regression`（`tests/regression/run.sh api` / `ui`） | 空の一時 D1 で dev サーバを起動して流す。UI は Chromium が必要 |
| セキュリティプローブ | `tests/security/probe.sh` | SEC-01..07 の再発検知。本番ビルドの CSP / HSTS も確認 |

CI（`.github/workflows/ci.yml`、GitHub Actions）は push（main）と pull request ごとに `npm ci` → `npm run check` → `npm run build` → 回帰 API → 回帰 UI → セキュリティプローブを順に流し、失敗時は Playwright のレポートを成果物に残す。
並行するジョブ `docker` は、リポジトリの `compose.yaml` だけで `docker compose up --build` し、ヘルスチェックが healthy になることと、`/api/v1/health`・`/login` の応答を確かめる。
`main` への push で CI が成功すると `.github/workflows/deploy.yml` が本番へデプロイし、`scripts/smoke.sh` でスモークする（GitHub Environment `production`。[docs/deployment.md](docs/deployment.md) §10）。

## 環境変数

正本は [`env.ts`](env.ts)。ローカルは `.env` かシェルの環境変数、本番は `void secret put <NAME>` で設定する。
数値の変数は未設定・空・数値でない・0 以下なら既定値になる。

| 変数 | 既定値 | 内容 |
|---|---|---|
| `SESSION_SIGNING_KEYS` | なし（**本番は必須**） | セッション署名鍵。JSON `{"<keyId>":"<secret>"}`。secret は 32 バイト以上（例 `openssl rand -base64 32`）、鍵 ID は数字だけ不可。未設定・不正ならセッションを扱う要求は 500（fail-closed）。`env.ts` では optional 宣言なので、デプロイ時に未設定でも止まらない — [docs/deployment.md](docs/deployment.md) のチェックリストで確認する |
| `SESSION_ACTIVE_KEY_ID` | なし | 新規署名に使う鍵 ID。鍵が 2 つ以上なら必須（鍵ローテーション） |
| `SETUP_TOKEN` | なし（**セットアップ時は必須**） | 初期セットアップ用の一度きりの秘密（ADR-0012、SC-30）。組織 0 件の間、`/setup` はこの値の入力を、`POST /api/v1/setup` は `X-Setup-Token` ヘッダを要求する。未設定・32 バイト未満ならセットアップは常に拒否（fail-closed。dev でも同じ）。生成例 `openssl rand -base64 32`。セットアップ後は削除してよい |
| `SESSION_TTL_MS` | `604800000`（7 日） | セッション有効期間（延長なしの固定期間） |
| `PBKDF2_ITERATIONS` | `100000` | パスワードハッシュの反復回数（1〜100,000。Workers の上限、ADR-0013） |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | `900000`（15 分） | ログイン失敗・現パスワード検証失敗のレート制限の窓 |
| `LOGIN_RATE_LIMIT_MAX` | `5` | 窓あたりの失敗上限（`(email, IP)` 単位、パスワード変更はユーザー単位） |
| `LOGIN_RATE_LIMIT_ACCOUNT_MAX` | `20` | 窓あたりの失敗上限（email 単位・全 IP 合算） |
| `SYNC_RATE_LIMIT_WINDOW_MS` | `60000`（1 分） | 同期 API のレート制限の窓 |
| `SYNC_RATE_LIMIT_MAX` | `120` | 窓あたりの同期要求上限（API トークン単位） |
| `OBSERVATION_RETENTION_MS` | `7776000000`（90 日） | committed 観測の保持期間（cron のパージ基準） |
| `IDENTITY_TTL_MS` | `7776000000`（90 日） | identity を stale 判定の集約対象に含める期間 |
| `SYNC_COMMIT_WINDOW_LIMIT` | `500` | commit 1 回の呼び出しで処理する行数（超えると 202 で続きを要求） |

## デプロイ

Cloudflare Workers へ `void deploy` でデプロイする。secret の設定、既存 Worker / D1 へのリンク、初回カットオーバーのステージング予行、
Durable Object 追加（ロールバック不可）、ロールバック手順は [docs/deployment.md](docs/deployment.md)。

```sh
npx void deploy                            # ビルド → D1 マイグレーション適用 → アップロード → cron 登録
npx void secret put SESSION_SIGNING_KEYS   # 値: {"k1":"<openssl rand -base64 32 の出力>"}
npx void secret put SETUP_TOKEN            # 値: openssl rand -base64 32 の出力（手元に控える）
```

secret の設定後、ブラウザで `/setup` を開き、控えた `SETUP_TOKEN` を入力して最初の組織と管理者を作る（一度きり。以後 `/setup` は `/login` へリダイレクトし、
`POST /api/v1/setup` は 409 `SETUP_ALREADY_COMPLETE`）。`SETUP_TOKEN` を設定するまでセットアップは誰にもできない（fail-closed）。
初回デプロイは Worker が存在しないので secret より先に `void deploy`（または GitHub Actions の Deploy）が要る。順序は [docs/deployment.md §9](docs/deployment.md#9-初回デプロイの記録2026-12-05)。

## 衛星同期クイックスタート（curl）

セットアップから同期（start → chunk → commit）までを curl で試す例。`B` はベース URL（ローカルは `http://127.0.0.1:5173`）。
ブラウザ以外のクライアントは `Origin` ヘッダを送らないので、Cookie 認証の変更要求も CSRF トークン無しで通る（Origin 検査、ADR-0006）。
仕様は [docs/sync-protocol.md](docs/sync-protocol.md)。

```sh
B=http://127.0.0.1:5173

# 1. 初期セットアップ（組織 0 件のときだけ。Docker の開発用シードを使うなら不要: 2. で admin@example.com / dev-admin-password）
#    X-Setup-Token はサーバの SETUP_TOKEN（ローカルは compose.yaml / .env の dev-only-setup-token-not-for-production）
curl -s -X POST $B/api/v1/setup -H 'content-type: application/json' -H 'x-setup-token: dev-only-setup-token-not-for-production' \
  -d '{"organization_name":"Org","admin_email":"a@example.com","admin_password":"password1","admin_display_name":"Admin"}'

# 2. ログイン（セッション Cookie を jar に保存）
curl -s -c /tmp/jar -X POST $B/api/v1/auth/login -H 'content-type: application/json' \
  -d '{"email":"a@example.com","password":"password1"}'

# 3. プロジェクト作成（admin）
PID=$(curl -s -b /tmp/jar -X POST $B/api/v1/projects \
  -H 'content-type: application/json' -d '{"name":"payment"}' | jq -r .id)

# 4. 衛星用 API トークン発行（平文はこの応答でだけ得られる）
TOKEN=$(curl -s -b /tmp/jar -X POST $B/api/v1/projects/$PID/tokens \
  -H 'content-type: application/json' -d '{"name":"discovery-ci"}' | jq -r .token)

# 5. 同期セッション開始（201）
SYN=$(curl -s -H "authorization: Bearer $TOKEN" -X POST $B/api/v1/projects/$PID/sync/start \
  -H 'content-type: application/json' -d '{"origin":"discovery-v1"}' | jq -r .sync_token)

# 6. 観測を送信（1 chunk ≤ 500 件・本文 ≤ 10 MiB。変化点だけが記録される）
curl -s -H "authorization: Bearer $TOKEN" -X POST $B/api/v1/projects/$PID/sync/$SYN/chunk \
  -H 'content-type: application/json' -d '{"observations":[{"external_ref":"com.example.T#m","fingerprint":"fp1",
  "observed":{"title":"支払いが成功する","given":"残高がある","when":"支払う","then":"成功する","parameters":[],"source_ref":{},"schema_version":"1.0"}}]}'

# 7. 確定（冪等。202 {"status":"in_progress","more":true} の間は同じ URL に再送し、200 で mappings が返る）
curl -s -H "authorization: Bearer $TOKEN" -X POST $B/api/v1/projects/$PID/sync/$SYN/commit

# 8. 同期サマリー（Cookie でも Bearer でも可）
curl -s -b /tmp/jar "$B/api/v1/projects/$PID/sync/status"
```

## ドキュメント

| ドキュメント | 内容 |
|---|---|
| [CLAUDE.md](CLAUDE.md) | 開発者・AI エージェント向けの規約と注意点 |
| [docs/architecture.md](docs/architecture.md) | 構成・責務・横断方針・ミドルウェア順序・UI パターン（正本） |
| [docs/development.md](docs/development.md) | ローカル実行・テスト・Docker・トラブルシュート |
| [docs/deployment.md](docs/deployment.md) | Cloudflare デプロイ・secret・カットオーバー・ロールバック |
| [docs/operations.md](docs/operations.md) | 定期メンテナンス・D1 の容量と制約・マイグレーション運用 |
| [docs/auth-security.md](docs/auth-security.md) | 認証・認可・CSRF・レート制限・本文上限・セキュリティヘッダ |
| [docs/data-model.md](docs/data-model.md) | エンティティ定義・状態機械 |
| [docs/api-reference.md](docs/api-reference.md) | REST API（共通仕様・索引。詳細は `docs/apis/`） |
| [docs/sync-protocol.md](docs/sync-protocol.md) | 衛星同期プロトコル |
| [docs/screens.md](docs/screens.md) | 画面一覧・遷移・ページと名前付きアクションの対応 |
| [docs/usecase.md](docs/usecase.md) | ユースケース |
| [docs/data-migration.md](docs/data-migration.md) | 旧 SQLite 版のデータを D1 へ移す手順 |
| [docs/adr/](docs/adr/README.md) | 設計判断の記録（ADR） |
| [docs/migration/](docs/migration/) | Void 移行の記録（旧機能目録・対応表・調査・設計記録） |
| [docs/quality/](docs/quality/) | 品質評価・セキュリティ評価・検証ログ |
