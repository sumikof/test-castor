# 開発・ローカル実行・テストガイド

Void 1.13（Vite + Cloudflare Workers + D1）版 TMS をローカルで動かし、テストする手順。
構成の全体像は [architecture.md](architecture.md)、デプロイは [deployment.md](deployment.md)、データ移行は
[data-migration.md](data-migration.md)、ツール選定の理由は ADR-0010（ツールチェーン）・ADR-0011（Docker）を参照。
ここに載せた出力は 2026-12-05 にこのリポジトリで実行した結果。

## 1. 前提環境

- **Node.js 24.22 以上**（`package.json` の `engines`、`.node-version`）。void CLI が 24.22 未満を拒否する。
  `node --version` が 24 以外を返す環境では、Node 24 を PATH の先頭に置く（例: `export PATH=/opt/node24/bin:$PATH`）。
- npm 11（Node 24 同梱）。依存パッケージの install script は npm 11 の既定で実行されない（void が間接的に持つ
  ネイティブ SQLite モジュールはビルドされない）。void CLI の `void db` はそれ無しで動くので問題ない。
- Docker 経路（§5）だけを使うなら、ホストに Node は不要。

## 2. セットアップ

```sh
npm ci
```

`postinstall` が `void prepare` を実行し、`.void/`（型定義・生成物、gitignore 済み）を作る。依存はすべて完全一致で固定している。

| パッケージ | 版 | | パッケージ | 版 |
|---|---|---|---|---|
| void | 1.13.1 | | vite | 8.4.1 |
| @void/react | 1.13.1 | | vitest | 5.1.2 |
| hono | 4.13.23 | | typescript | 7.0.2 |
| drizzle-orm | 0.45.4 | | oxlint / oxfmt | 1.96.0 / 0.81.0 |
| react / react-dom | 19.3.1 | | @cloudflare/oxlint-config | 0.2.0 |
| zod | 4.6.7 | | miniflare（DB テスト用） | 5.20261127.1-beta |

## 3. 開発サーバー

```sh
npm run dev
```

```
3:29:48 AM [void] Applied N migration(s): 0000_numerous_moon_knight.sql, …   # 新しいボリュームでは db/migrations/ の全件

  VITE v8.4.1  ready in 2644 ms

  ➜  Local:   http://127.0.0.1:5173/
```

- 起動時に `db/migrations` が未適用ならローカル D1 に適用される（手動操作は不要）。
- 初期状態（組織 0 件）では `/`・`/login` が `/setup` へ 302 する（`middleware/05.setup-redirect.ts`）。

  ```sh
  curl -s http://127.0.0.1:5173/api/v1/health                       # {"status":"ok"}
  curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' http://127.0.0.1:5173/   # 302 http://127.0.0.1:5173/setup
  ```

- 開発サーバーのつまみ（`vite.config.ts` が読む。アプリの env ではない）:

  | 変数 | 既定 | 意味 |
  |---|---|---|
  | `VITE_HOST` | `127.0.0.1` | 待ち受けアドレス（コンテナ内では `0.0.0.0`） |
  | `VITE_PORT` | `5173` | ポート（`strictPort`: 使用中なら起動失敗） |
  | `VOID_PERSIST_TO` | 未設定（`.void/` 配下） | ローカル D1 などの保存先ディレクトリ |
  | `VITE_USE_POLLING` | `0` | `1` でファイル監視をポーリングにする（変更通知が届かないマウント向け） |

- CSP（`middleware/01.security.ts`）は本番ビルドでだけ付く。dev サーバーでは Vite の HMR を妨げないよう付けない。
  本番相当の確認は `npm run preview:local`（§3.2）。素の `npx vite preview` は空の D1 で起動しシェルの環境変数も渡らないので、
  そのままではセットアップ以降が動かない（C1-02）。

### 3.1 環境変数（アプリ）

`env.ts` が正本（`.env.example` は置かない。Void はリポジトリ直下に `.env` 以外の `.env.*` があると dev サーバーを起動しない）。
ローカルでは `.env`（gitignore 済み）か、シェルの環境変数で渡す。

| 変数 | 既定 | 意味 |
|---|---|---|
| `SESSION_SIGNING_KEYS` | なし | セッション署名鍵。JSON オブジェクト `{"<keyId>":"<secret>"}`。セッションを扱う処理で初めて検証され、未設定・不正なら fail-closed（起動自体は止めない）。鍵 ID に数字だけの名前は使えない。secret は 32 バイト以上（短いと不正扱い。生成例 `openssl rand -base64 32`） |
| `SESSION_ACTIVE_KEY_ID` | なし | 署名に使う鍵 ID。鍵が 2 つ以上なら必須 |
| `SETUP_TOKEN` | なし | 初期セットアップの秘密（ADR-0012）。組織 0 件の間、`/setup` の「セットアップトークン」欄と `POST /api/v1/setup` の `X-Setup-Token` にこの値が要る。未設定・32 バイト未満ならセットアップは拒否（dev でも fail-closed） |
| `SESSION_TTL_MS` | 604800000（7 日） | セッション有効期間 |
| `PBKDF2_ITERATIONS` | 100000 | パスワードハッシュの反復回数（1〜100,000。Workers の上限、ADR-0013） |
| `LOGIN_RATE_LIMIT_WINDOW_MS` / `LOGIN_RATE_LIMIT_MAX` | 900000 / 5 | ログイン失敗のレート制限（`(email, IP)` 単位）。現パスワード検証（ユーザー単位）も同じ値 |
| `LOGIN_RATE_LIMIT_ACCOUNT_MAX` | 20 | email 単位・全 IP 合算のログイン失敗上限（窓は `LOGIN_RATE_LIMIT_WINDOW_MS`。SC-28） |
| `SYNC_RATE_LIMIT_WINDOW_MS` / `SYNC_RATE_LIMIT_MAX` | 60000 / 120 | 同期 API のレート制限 |
| `OBSERVATION_RETENTION_MS` | 7776000000（90 日） | 観測の保持期間 |
| `IDENTITY_TTL_MS` | 7776000000（90 日） | identity の stale 判定期間 |
| `SYNC_COMMIT_WINDOW_LIMIT` | 500 | commit 1 回で処理する ref 数 |

数値の変数は、未設定・空・数値でない・0 以下なら既定値になる（旧実装と同じ）。

開発用の署名鍵とセットアップトークンの例（`.env`）:

```sh
SESSION_SIGNING_KEYS={"dev":"dev-only-signing-key-not-for-production"}
SETUP_TOKEN=dev-only-setup-token-not-for-production
```

本番の値は `void secret put SESSION_SIGNING_KEYS` / `void secret put SETUP_TOKEN` で設定する（`docs/deployment.md`）。

### 3.2 本番ビルドのローカル確認（`npm run preview:local`）

`scripts/preview-local.sh` が `vite build` → プレビュー用ローカル D1 へのマイグレーション適用 → `vite preview` を順に行う。

```sh
npm run preview:local                 # http://127.0.0.1:4173 。データは .void/local-preview/ に残る
npm run preview:local -- --fresh      # 空の DB から始める
PREVIEW_PORT=4174 PREVIEW_PERSIST_TO=/path/to/state npm run preview:local
```

- 署名鍵はシェルの `SESSION_SIGNING_KEYS` / `SESSION_ACTIVE_KEY_ID` を使う。未設定なら使い捨ての鍵を生成する（サーバーを止めるとセッションは無効）。
- `PREVIEW_HOST`（既定 `127.0.0.1`）・`PREVIEW_PORT`（既定 `4173`）・`PREVIEW_PERSIST_TO`（既定 `.void/local-preview`）。
- 秘密の値はディスクに書かない。実行中だけ `.env` に値なしの変数名の行を足し、終了時に `.env` と `.void/local-d1.json` を元に戻す。
- シードは流さないので、初回は `/setup` から管理者を作る。`SETUP_TOKEN` が未設定なら使い捨てのトークンを生成して起動時に 1 回表示する（それを入力する）。

## 4. 品質チェックとテスト

| コマンド | 内容 |
|---|---|
| `npm run lint` | `oxlint .`（`@cloudflare/oxlint-config` + 型情報付きルール。`oxlint.config.ts`） |
| `npm run typecheck` | `tsc --noEmit`（TypeScript 7） |
| `npm run format` / `npm run format:check` | `oxfmt`（`.oxfmtrc.json`。docs・migrations・`*.md` は対象外） |
| `npm test` | `vitest run`（`unit` と `db` の 2 プロジェクト） |
| `npm run check` | lint → typecheck → test |
| `npm run test:regression` | ブラックボックス回帰スイート（§4.3） |

コミット前に `npm run check` を通す（lint・typecheck は成功時に何も出力しない）。

セキュリティのプローブ `tests/security/probe.sh` は専用の dev サーバーを起動し、検査ごとに PASS/FAIL を出す（内容と結果は [quality/security-assessment.md](quality/security-assessment.md)）。

スキーマとマイグレーションの一致確認（`db/schema.ts` を変えたら `void db generate` で SQL を生成してコミットする）:

```
$ npx void db generate
...
No schema changes, nothing to migrate 😴
✓ Migration generation complete.
```

### 4.1 単体テスト（`tests/unit/`）

Node 上で動く純粋なテスト。`void/env` などは `vi.mock` で差し替える（`tests/unit/config.test.ts` が例）。

```sh
npx vitest run --project unit
npx vitest run tests/unit/validation.test.ts -t "malformed"
```

### 4.2 DB テスト（`tests/db/`）

本物の D1（Miniflare）に対してサーバーコードをそのまま動かすためのハーネス。

- `tests/db/*.test.ts` に置くと `db` プロジェクトで動く。テストファイルごとに新しい D1 が作られ、全マイグレーションが適用済みの状態で始まる（`tests/db/setup.ts`）。
- サーバーコードと同じく `import { db } from 'void/db'` で使う。`void/db` の `db` はそのファイル用の D1 に向く（`vi.mock`）。
  サーバーモジュール（ミドルウェアなど）を import すれば、その中の `db` も同じ D1 を使う。
- `@schema` は `db/schema.ts` の別名。
- 下ごしらえ: `tests/db/fixtures.ts` の `insertOrganization()`・`insertProject(orgId)`・`testCaseRow(projectId, overrides)`。
  D1 のエラー文を取り出すときは `d1ErrorMessage(error)`（drizzle が "Failed query" で包んだ原因をたどる）。
- 生の D1 API が要るとき（`prepare`・`batch`・`PRAGMA`）は `currentTestDatabase().d1`（`tests/db/current.ts`）。
- 同じファイル内のテストは D1 を共有する。テスト間で独立させたいときは ID を毎回生成する（fixtures の既定がそうなっている）。

```ts
import { projects } from '@schema';
import { db, eq } from 'void/db';
import { expect, it } from 'vitest';
import { insertOrganization, insertProject } from './fixtures';

it('finds the project', async () => {
  const projectId = await insertProject(await insertOrganization());
  const rows = await db.select().from(projects).where(eq(projects.id, projectId));
  expect(rows).toHaveLength(1);
});
```

`tests/db/d1-patterns.test.ts` は、サーバーコードが前提にする D1 の振る舞い（batch のロールバック、外部キー、
バインド変数 100 個の上限、`src/server/db-utils.ts` の分割ヘルパー、OCC の条件付き更新）を実測で固定している。
Miniflare は本番 D1 が拒否する `DELETE … LIMIT` を受け付けるので、ローカルで通っても使わないこと。

```sh
npx vitest run --project db
```

### 4.3 ブラックボックス回帰スイート（`tests/regression/`）

旧実装の振る舞いを凍結した API（Vitest）と UI（Playwright）のスイート。詳細は `tests/regression/README.md`。

```sh
npm run test:regression            # api + ui（= tests/regression/run.sh）
tests/regression/run.sh api        # API スイートだけ
tests/regression/run.sh ui ui/40-nojs.spec.ts   # 以降の引数はランナーへ渡る
```

`run.sh` はスイートごとに、空いているポートと空の一時 `VOID_PERSIST_TO` で `vite dev` を起動し（シードなし）、
`/api/v1/health` が 200 になるのを待って `TMS_BASE_URL` を渡してスイートを流し、終了時にプロセスグループごと止める。
`tests/regression/node_modules` が無ければ先にインストールする。Chromium は事前に入っている必要がある（`PW_CHROMIUM_PATH` で指定可）。
旧実装に対しては `tests/regression/run-against-legacy.sh`（Node 22 が必要）。

## 5. Docker でのローカル開発

`compose.yaml` は dev サーバー 1 サービス（`app`）だけの構成。本番イメージではない（本番は Cloudflare Workers）。

```sh
docker compose up --build -d
docker compose ps          # STATUS が healthy になるまで待つ（初回ビルド後 10 秒前後）
docker compose logs app | grep -E "Applied|dev-start"
```

```
[void] Applied N migration(s): 0000_numerous_moon_knight.sql, …   # 新しいボリュームでは db/migrations/ の全件
[dev-start] dev seed applied (admin@example.com / dev-admin-password)
```

- http://127.0.0.1:5173 で開く。ポートはループバックにだけ公開する。変えるときは `TMS_HOST_PORT=5174 docker compose up -d`。
- ソースはバインドマウントなので、ホストで編集すると HMR で反映される。変更が届かない環境では `VITE_USE_POLLING=1`。
- `node_modules`、Void の生成物（`/app/.void`）、ローカル D1（`/state`）は名前付きボリューム。再起動してもデータは残る。消すときは `docker compose down -v`。
  `/app/.void` をボリュームにしているので、コンテナの dev サーバーがホストの `.void/`（`local-d1.json`・`entry.ts`）をコンテナのパスで書き換えることはない（C2-05）。
- dev サーバーは、バインドマウントしたソース（ホストのチェックアウト）の所有者の uid/gid で動く（`docker/entrypoint.sh`）。
  起動時だけ root で、所有者を調べて `setpriv` で切り替える。Void はソースの隣に `.void-wrangler.jsonc` を書くため、
  uid 1000 固定だと所有者が別の uid のチェックアウト（例: GitHub Actions のランナーは uid 1001）で `EACCES` になって起動しない。
  ホストのファイルの所有者は変えない。名前付きボリューム（`node_modules`・`/app/.void`・`/state`）だけを、所有者が違えばその uid/gid に渡す。
  チェックアウトが root 所有なら root で動く。CI のジョブ `docker` がこの起動を毎回確かめる。
- `package-lock.json` が変わると、次の起動時にコンテナ内で `npm ci` し直す（`db/seed/dev-start.sh`）。
- テストもコンテナ内で流せる: `docker compose run --rm -T app npm run test`。

### 5.1 開発用シード

既定（`SEED_DEV_DATA=1`）では、dev サーバーの health が 200 になった後に `db/seed/dev.sql` を流す。
`INSERT OR IGNORE` なので何度流しても同じ状態になる。

| 種類 | 内容 |
|---|---|
| 組織 | Dev Organization |
| 管理者 | `admin@example.com` / パスワード `dev-admin-password` |
| プロジェクト | Sample Project（テストケース 1 件、履歴 1 件） |

シードなしで起動する（`/setup` から組織を作る）: `SEED_DEV_DATA=0 docker compose up -d`（既存データがあるなら先に `docker compose down -v`）。

開発用の署名鍵 `{"dev":"dev-only-signing-key-not-for-production"}` とセットアップトークン `dev-only-setup-token-not-for-production`
（シードなしで `/setup` を使うときに入力する）が `compose.yaml` の既定値になっている。
シェルで `SESSION_SIGNING_KEYS` / `SETUP_TOKEN` を設定すればそちらが優先される。これらの値と管理者パスワードはローカル専用。

### 5.2 ベースイメージとプロキシ

`Dockerfile` は `ARG NODE_IMAGE=node:24-bookworm-slim`（compose では `TMS_NODE_IMAGE` で上書き）。
TLS を傍受するプロキシの内側では、CA 証明書をビルドシークレット `ca` で渡すと `npm ci` がそれを信頼する（任意）。

```sh
docker build --secret id=ca,src=/path/to/ca.crt .
```

Docker Hub に直接出られない環境では、上書きファイルを作って使う（コミットしない）。この作業環境での例:

```yaml
# compose.local.yaml
services:
  app:
    build:
      network: host
      args:
        NODE_IMAGE: mirror.gcr.io/library/node:24-bookworm-slim
        HTTPS_PROXY: http://127.0.0.1:37843
        https_proxy: http://127.0.0.1:37843
      secrets: [ca]
secrets:
  ca:
    file: /root/.ccr/ca-bundle.crt
```

```sh
docker compose -f compose.yaml -f compose.local.yaml up --build -d
```

`HTTP_PROXY` は渡さない（apt の http リポジトリ取得がプロキシで 405 になる）。Miniflare が起動時に出す
"self-signed certificate" の行は、このプロキシ環境に特有のもので動作には影響しない。

## 6. ローカル D1 の操作

```sh
npx void db status                       # マイグレーションの適用状況
npx void db execute "SELECT count(*) FROM users"
npx void db execute --file some.sql
npx void db reset                        # ローカル D1 を作り直して全マイグレーションを適用
```

- `void db` が操作するのは、最後に起動した dev サーバーの保存先。dev サーバーが起動時に `.void/local-d1.json` に記録する。
  `void db` に `VOID_PERSIST_TO` を付けても効かないので、別の保存先を操作するときはその保存先で dev サーバーを一度起動する。
- Docker の dev サーバーはコンテナ内の `/app/.void`（名前付きボリューム）に記録するので、ホストの記録は変わらない。
  Docker 側の D1 を操作するときは `docker compose exec app npx void db …`。
- ローカルの適用履歴は `_void_migrations` 表に入る。本番 D1 は `void.config.ts` の `migrations_table`（`d1_migrations`）を使う。

## 7. トラブルシュート

| 症状 | 対処 |
|---|---|
| void CLI が Node の版で止まる | Node 24.22 以上を PATH の先頭に置く（§1） |
| dev サーバーが `.env.*` について文句を言って起動しない | リポジトリ直下の `.env.example` などを消す（`.env` だけが許される） |
| `Port 5173 is already in use` | 既存の dev サーバー（Docker を含む）を止めるか `VITE_PORT` を変える |
| セッションを使う処理が `SESSION_SIGNING_KEYS` のエラーで 500 | §3.1 の形式で鍵を設定する（未設定・不正は意図的に fail-closed） |
| `/setup` が「SETUP_TOKEN が設定されていない」、API が 403 `setup is disabled` | `.env` かシェルに 32 バイト以上の `SETUP_TOKEN` を設定して dev サーバーを再起動する（§3.1。意図的に fail-closed） |
| `void db` が "local D1 state … is stale" | `npm run dev` を一度起動して `.void/local-d1.json` を更新する（§6） |
| Docker で編集が反映されない | `VITE_USE_POLLING=1 docker compose up -d` |
| 依存を更新したのにコンテナが古い | `package-lock.json` の変更は次の起動で反映される。`docker compose restart app` |
