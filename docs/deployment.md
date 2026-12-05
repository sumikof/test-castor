# デプロイ・カットオーバー手順（Cloudflare Workers）

TMS を Cloudflare Workers へデプロイする手順。§6 は旧 Hono 実装が既存 Worker / D1 で動いている場合のカットオーバー手順（設計レビュー H5）だが、
**旧実装は一度も配備されていない**ので現時点では適用しない（§6 冒頭）。構成は [architecture.md](architecture.md)、データ移行は [data-migration.md](data-migration.md)。

> **検証状況（2026-12-05）**: 旧実装は一度も Cloudflare に配備されていない。新実装の初回デプロイを作業用コンテナから試み、
> D1 `tms` の作成と 4 件のマイグレーション適用までは Cloudflare 上で実行・確認した（§8）。Worker のアップロードは作業環境側の制約で
> 失敗したため、Worker の公開は `.github/workflows/deploy.yml`（GitHub Actions）から行う。
> **【未検証】** と付けた手順は Cloudflare 上で一度も実行していない。

## 1. デプロイされるもの

| リソース | 定義 | 備考 |
|---|---|---|
| Worker `tms-web-service` | `void.config.ts` の `cloudflare.name`、互換日付 `worker.compatibility_date` | 旧 `wrangler.jsonc` と同じ名前 |
| D1 `tms`（binding `DB`） | `void.config.ts` の `cloudflare.d1_databases` | `migrations_dir: 'db/migrations'`、`migrations_table: 'd1_migrations'`（旧 wrangler の適用履歴を引き継ぐ） |
| Durable Object `RateLimiterDurableObject`（binding `RATE_LIMITER`） | `durable-objects/rate-limiter.ts` | SQLite バックエンドの新クラス。マイグレーションタグ `void-durable-rate-limiter-v1` は `void.lock.json` に記録済み |
| Cron Trigger `0 * * * *` | `crons/maintenance.ts` の `export const cron` | デプロイ時に Void が登録する |
| Worker secret `SESSION_SIGNING_KEYS`（と必要なら `SESSION_ACTIVE_KEY_ID`） | `env.ts` | **手で設定する**（§3） |
| Worker secret `SETUP_TOKEN` | `env.ts` | **初期セットアップ前に手で設定する**（§3.1、ADR-0012）。セットアップ後は削除してよい |

`void.config.ts` と `void.lock.json` の `database_id` は本番 D1 `tms` の実 ID（2026-12-05 作成）。`void.lock.json` には Cloudflare のアカウント ID も記録される（秘密ではない）。
注意: Void はプレースホルダとして `local` だけを認識する。UUID 形式の値（例 `00000000-…`）は実 ID とみなされ、D1 の自動作成が行われない。
生成される `.cloudflare/`・`.void/`・`.void-wrangler.jsonc` はコミットしない（gitignore 済み）。

## 2. 前提

- Node.js 24.22 以上、`npm ci` 済み、`npm run check` と回帰スイート（`npm run test:regression`）が通っていること。
- Cloudflare へのログイン: 手元では `npx void cloudflare login`（ブラウザ OAuth）。CI では `CLOUDFLARE_API_TOKEN`（既存 Worker へのデプロイは Workers Editor、初回は Workers Admin）と `CLOUDFLARE_ACCOUNT_ID`。
- 初回デプロイ・リンクは 1 台のマシンから行い、`void.lock.json` をコミットしてから他のマシンや CI でデプロイする（Void のドキュメントの指示）。
- Cloudflare 側で段階的ロールアウト（gradual rollout）が進行中でないこと。

## 3. secret（必須）

`SESSION_SIGNING_KEYS` は `env.ts` で **optional** と宣言されている（Void 1.13 の dev サーバの不具合回避。ADR-0001）。
そのため `void deploy` も `void env check --remote` も**未設定を検出しない**。未設定のままでも Worker は起動し、ヘルスチェック・cron・Bearer トークンの API は動くが、
ログインとセッション Cookie を伴う全要求が 500 になる（fail-closed。`src/server/config.ts`）。デプロイ前後に必ず次を確認する。

```sh
# 鍵の生成（32 バイト以上。base64 で 44 文字）
openssl rand -base64 32
# 設定（TTY ならマスク入力。値は {"<keyId>":"<secret>"}、鍵 ID は数字だけ不可）
npx void secret put SESSION_SIGNING_KEYS
# 名前だけが表示される（値は表示されない）
npx void secret list
```

**チェックリスト**

- [ ] `void secret list` に `SESSION_SIGNING_KEYS` がある。
- [ ] 値は JSON オブジェクトで、各 secret が 32 バイト以上、鍵 ID が数字だけでない（不正な値も未設定と同じく 500 になる）。
- [ ] 鍵を 2 つ以上入れたなら `SESSION_ACTIVE_KEY_ID` も設定した。
- [ ] 開発用の鍵（`compose.yaml` の `dev-only-signing-key-not-for-production`、回帰スイート・プローブの鍵）を使っていない。
- [ ] デプロイ後、ログイン（§5 のスモーク）が 200 になる。

旧 Worker の secret は旧実装と同じ形式（`{"<keyId>":"<secret>"}`）なので、そのまま使えばログイン中のセッションも引き継がれる（Cookie 形式は互換。ADR-0005）。
ただし旧実装は 32 バイト未満の secret も受け付けていた。**旧 secret が 32 バイト未満なら新実装では全セッション要求が 500 になる** —
その場合は新しい鍵を設定し（既存セッションは無効になり再ログインが必要）、§5 で確認する。

鍵のローテーション: 新しい鍵を追加して `SESSION_ACTIVE_KEY_ID` を新しい鍵 ID にし、旧セッションの有効期限（既定 7 日）が過ぎたら旧鍵を外す。

### 3.1 `SETUP_TOKEN`（初期セットアップの秘密、ADR-0012）

組織が 0 件の間、`/setup` と `POST /api/v1/setup` はこの値を知っている者にしか使えない（SC-30）。**未設定ならセットアップは誰にもできない**（fail-closed）ので、
Worker が公開された直後でも第三者に先取りされることはない（SEC-10 / C3-01）。`SESSION_SIGNING_KEYS` と同じく `env.ts` では optional 宣言で、`void deploy` は未設定を検出しない。

```sh
openssl rand -base64 32            # 値を生成して手元（パスワードマネージャ等）に控える。32 バイト未満は未設定と同じ扱い
npx void secret put SETUP_TOKEN    # TTY ならマスク入力
```

- ブラウザの `/setup` では「セットアップトークン」欄に入力する。API なら `-H 'x-setup-token: <値>'`。
- 組織ができた後はトークンを見ない。セットアップ後は `SETUP_TOKEN` を削除してよい（削除しても `/setup` は `/login` へリダイレクトするだけ）。
- 開発用の値（`compose.yaml` の `dev-only-setup-token-not-for-production`、回帰スイート・プローブの値）は使わない。リポジトリは公開されている。

その他の変数（[README の表](../README.md#環境変数)）はすべて既定値があり、通常は設定不要。変える場合も `void secret put` で設定する
（`void secret sync <file>` は `env.ts` に宣言したキーだけを受け付ける）。

## 4. 通常のデプロイ

```sh
npx void deploy
```

Void は次を行う: 不足リソースの作成 → ビルド → secret とマイグレーションの検査 → 保留中の D1 マイグレーションの適用（適用前に D1 のブックマークを表示する） →
アップロード → readiness チェック → トラフィック切替と Cron Trigger の更新。readiness かトリガー更新に失敗すると直前のデプロイに戻す。
`void deploy` は `db/migrations` が検証済みの履歴と食い違う（名前・内容・順序）と停止する。

- **表示された D1 ブックマークを記録する**（ロールバックに使う）。
- スキーマ変更を含むときは、先に `npx void db generate` の結果をコミットしておく。

## 5. デプロイ後のスモーク

管理者が要らない確認を基本にする（初回デプロイ直後はまだ管理者がいない）。
`scripts/smoke.sh <ベース URL>` が health 200・セキュリティヘッダ（nosniff・X-Frame-Options・HSTS・CSP）・Origin 検査 403 をまとめて確認する
（GitHub Actions の Deploy もデプロイ後にこれを実行する。§10）。残りは手で確認する。

```sh
B=https://<デプロイ先ホスト>
curl -s $B/api/v1/health                                    # {"status":"ok"}（DB・鍵に依存しない）
curl -sI $B/api/v1/health | grep -i -E 'content-security-policy|strict-transport-security|x-frame-options|x-content-type-options'
curl -s -o /dev/null -w '%{http_code}\n' -X POST $B/api/v1/auth/login \
  -H 'content-type: application/json' -H 'origin: https://evil.example' -d '{}'         # 403（Origin 検査）
curl -s -o /dev/null -w '%{http_code}\n' -X POST $B/api/v1/auth/login \
  -H 'content-type: application/json' -d '{"email":"nobody@example.invalid","password":"wrong-password"}'   # 401（500 なら §3 の鍵）
curl -s -o /dev/null -w '%{http_code}\n' -X POST $B/api/v1/setup \
  -H 'content-type: application/json' -d '{}'                                            # セットアップ前は 403（422 ならトークン検査が効いていない）。後は 422
# セットアップ後: 管理者でのログインが 200
curl -s -o /dev/null -w '%{http_code}\n' -X POST $B/api/v1/auth/login \
  -H 'content-type: application/json' -d '{"email":"<admin>","password":"<password>"}'
npx void db status                                          # 保留中のマイグレーション 0 件
npx void project logs                                       # 次の正時に maintenance_run の JSON ログ
```

HSTS は Worker も付けるが（`max-age=31536000; includeSubDomains`、preload なし）、独自ドメインを使う場合はゾーン側の HTTPS 強制・HSTS 設定もあわせて確認する。

## 6. 初回カットオーバー（既存 Worker / D1 からの切替）— 現時点では該当なし

> **旧実装は一度も Cloudflare に配備されていない**（2026-12-05 時点。§9 で D1 `tms` を新規作成し、Worker もまだ無い）。
> この節は、旧実装が既存の Worker / D1 で稼働している**仮定の**環境から切り替える場合の手順として残している。
> 現在の初回デプロイは §9 の手順だけで行い、この節の手順（ステージングの複製、既存 Worker へのリンク、`d1_migrations` の 0000〜0002 の確認など）は実行しない。

旧実装を配備していた場合、旧実装は `wrangler deploy` で Worker `tms-web-service` と D1 `tms` に配備されていた（`wrangler.jsonc`: D1 binding `DB`、
`migrations_dir: "migrations"`、`triggers.crons: ["0 * * * *"]`、`vars.SESSION_TTL_MS`、assets binding `ASSETS`、secret `SESSION_SIGNING_KEYS`）。
新実装は同じ Worker 名・同じ D1・同じ binding 名で動かす。**本番の前に、本番のコピーで作ったステージング Worker / D1 で全手順を予行する。**

### 6.1 ステージングの用意【未検証】

1. 本番 D1 を複製したステージング D1 を作る（例: 本番 D1 を `void db export` 相当の SQL で書き出してステージング D1 に取り込む、または Cloudflare の D1 エクスポート/インポート）。
2. 旧実装のチェックアウトから、ステージング用の名前（例 `tms-web-service-staging`）でステージング Worker を `wrangler deploy` し、旧実装として動くことを確認する。
3. 新実装のチェックアウトで、`void.config.ts` の `cloudflare.name` と `database_id` をステージングのものに一時的に変える（コミットしない。別ブランチで作業する）。

### 6.2 リンクと事前確認【未検証】

1. `npx void deploy` を実行する。デプロイ先が未設定だと Void は既存 Worker へのリンクを提案する（受け入れる）。
   Void のドキュメントでは、リンク時に既存の bindings・variables・secrets・routes・schedules を保持し、設定を `void.config.ts` と `void.lock.json` に移す。
   - 既存 Worker に新しい未アクティブのアップロードがあるとリンクが失敗する。Cloudflare 側でアクティブ化するか削除してから再試行する。
   - readiness チェックには version metadata binding か Version URLs が必要。どちらも無いと Void はアクティブ化の前に停止する。
   - リンクで binding 不足が報告されたら、既存 Worker の binding 名と ID を `void.config.ts` の `cloudflare` に書く。再試行時は `.void/cloudflare-link.json` を消さない。
2. **デプロイが走る前に**、マイグレーション履歴を確認する。初回は `npx void deploy` を止めて先に次を実行してもよい:

   ```sh
   npx void db status
   npx void db execute --remote "SELECT id, name, applied_at FROM d1_migrations ORDER BY id"
   ```

   `0000_numerous_moon_knight.sql`・`0001_narrow_network.sql`・`0002_clammy_rage.sql` の 3 行が適用済みで、保留中は移行後に追加したもの
   （2026-12-05 時点では `20261205050335_harsh_falcon.sql`。索引 `ix_sync_project_committed` を `ix_sync_project_origin_committed` に入れ替えるだけ）に限られること。
   0000〜0002 が保留中に出たら旧デプロイと `db/migrations` がずれている — デプロイせずに原因を調べる（[data-migration.md §2](data-migration.md#2-a-既存-d1-をそのまま使う)）。
3. 旧 Worker の変数 `SESSION_TTL_MS`（plain var）は新実装では不要（`env.ts` の既定値が同じ 7 日）。リンク後に `env.ts` のキーと同名の plain var が
   残ると衝突する可能性がある（Void 1.13 は `env.ts` のキーを secret として扱う）。予行で警告・エラーが出たら Cloudflare 側で var を削除する。
4. 旧 `ASSETS` binding は不要（Void が静的ファイルを配信する）。
5. `SESSION_SIGNING_KEYS` が §3 のチェックリストを満たすことを確認する（特に 32 バイト以上）。既存組織があるので `SETUP_TOKEN` は不要。

### 6.3 Durable Object の追加（ロールバック不可）

新実装は Durable Object クラス `RateLimiterDurableObject` を追加する（`void.lock.json` の `migrations[0]`: tag `void-durable-rate-limiter-v1`、
`new_sqlite_classes`）。Cloudflare の Durable Object クラスマイグレーションは**一度適用すると、その境界をまたいで旧バージョンに戻せない**。

- Cloudflare がアトミックなデプロイを要求した場合は、クラスの変更内容を確認してから `npx void deploy --atomic` で再実行する（アトミックデプロイは readiness チェックの前にトラフィックを切り替える）。【未検証】
- `void.lock.json` の Durable Object マイグレーション履歴は削除・並べ替えしない。
- ロールバックで旧実装（DO クラスを持たない Worker）に戻すことはできない前提で計画する。問題が出たら §7 の「前の Void 版に戻す」か、修正版を前進デプロイする。
- DO に届かない場合、レート制限は fail-open（要求は許可され `rate_limiter_unavailable` がログに出る。ADR-0008）。DO の障害でログインや同期は止まらない。

### 6.4 本番化

1. ステージングで §5 のスモーク、`tests/regression` の API スイート（`TMS_BASE_URL=<staging> npx vitest run --config tests/regression/vitest.config.ts` を
   `tests/regression/` で実行。セットアップ済みの DB では global setup が 409 になるので、空のステージングに対して行う）、
   旧 Cookie でのログイン状態継続、既存 API トークンでの `GET /api/v1/projects/:pid/sync/status` を確認する。【未検証】
2. 次の正時にステージングの cron が `maintenance_run` を出すことを `void project logs` で確認する（Cron Trigger の登録確認）。
3. 本番: `void.config.ts` を本番の Worker 名・D1 ID に戻し（コミット済みの値）、承認を得てから `npx void deploy`。表示されたブックマークを記録する。
4. §5 のスモークを本番で行う。`void.config.ts`（実 ID）と `void.lock.json` をコミットする。

## 7. ロールバック

| 状況 | 手順 |
|---|---|
| コードだけ戻したい（スキーマ変更なし） | `npx void project status` で版を確認し `npx void project rollback [version]`。Void は記録済みのトリガーも戻す。【未検証】 secret 変更の直後は Cloudflare がロールバックを拒否することがある（エラー 10220） |
| 新しいマイグレーションが壊れた | 1) 新スキーマが必要なコードなら先に `void project rollback`。2) `npx void db restore --bookmark <デプロイ時に表示されたブックマーク>`（または `--timestamp <ISO 8601>`）。3) マイグレーションを直してから再デプロイ（restore は適用履歴も巻き戻すので、次のデプロイで再適用される）。【未検証】 |
| 初回カットオーバー後に旧実装へ戻したい | Durable Object クラスを追加した後は旧 Worker 版へは戻せない（§6.3）。前の Void 版への `void project rollback` か、修正版の前進デプロイで対応する |

- `void db restore` は Time Travel を使い、指定時点より後の**すべての書き込みを捨てる**（Free 7 日 / Paid 30 日）。実行後に取り消し用のコマンドが表示される。
- `void deploy` が「100% と 0% の 2 版」を報告した場合は、Cloudflare ダッシュボードの Deployments で 0% の版が未使用であることを確認し、
  稼働中の版で Rollback を選んでから再試行する（`node_modules/void/docs/integrations/cloudflare.md`）。

## 8. 定期処理の手動実行

直接 Cloudflare デプロイでは、secret `CRON_SECRET` を設定し、その値を `x-void-internal` ヘッダに入れて `POST /__void/scheduled` すると cron を手動起動できる
（Void のドキュメント。【未検証】。TMS では `CRON_SECRET` を `env.ts` に宣言していないため、必要になったら宣言を追加する）。
通常は毎時の Cron Trigger に任せる（内容は [operations.md §4.1](operations.md#41-定期メンテナンスcron)）。

## 9. 初回デプロイの記録（2026-12-05）

| 手順 | 結果 |
|---|---|
| API トークンの確認（`GET /accounts/{id}/tokens/verify`） | active。アカウントには無関係の Worker が 1 つだけあり、名前の衝突なし |
| `npx void deploy --platform cloudflare`（1 回目） | 失敗: `database_id` が UUID 形式のプレースホルダだったため D1 が作られず、マイグレーション読み取りで停止（変更なし） |
| D1 `tms` の作成（Cloudflare API）と `database_id` の設定 | 成功（`deb0549f-2f62-4cee-96f1-b196097638d9`） |
| `npx void deploy --platform cloudflare`（2 回目） | D1 復元ポイント `00000000-0000000a-00005138-735b9851a6db4b8c4a84c621b9ef00d7` を保存し、4 件のマイグレーションを適用した。`SELECT name FROM d1_migrations` で 4 行を確認。続く静的アセットのアップロードが 401 で失敗し、Worker は作成されていない |

401 の原因: アセットのアップロード（`POST /workers/assets/upload`）は API トークンではなく、アップロードセッションが返す短命 JWT を Bearer に使う。
作業用コンテナのネットワークプロキシが Authorization ヘッダを保存済みの API トークンで上書きするため拒否された。Void やアプリの不具合ではない。
D1 は空のままマイグレーション済みなので、復元ポイントへ戻す必要はない。

残りの手順（この順に行う）:

1. GitHub Environment `production` の secret に `CLOUDFLARE_API_TOKEN`（Workers Admin・D1 Edit）を、variable に `CLOUDFLARE_ACCOUNT_ID`（秘密ではない）を登録する（§10。リポジトリ secret に置いた場合は Environment へ移して削除する）。
2. **デプロイ**: §10 の GitHub Environment `production` を用意し、`main` にマージする。CI が成功すると **Deploy** が自動で走り（手動実行も `main` からなら可）、
   `npm run check` → `void deploy` → スモークで Worker・Durable Object・Cron Trigger を作る。初回は Worker が存在しないので secret より先にデプロイが要る。
   この時点で公開 URL ができるが、`SETUP_TOKEN` が未設定の間はセットアップが常に拒否される（fail-closed、ADR-0012）ので先取りされない。急ぐ必要はない。
3. **secret の設定**: `SESSION_SIGNING_KEYS`（§3）と `SETUP_TOKEN`（§3.1）を設定する（`npx void secret put <NAME>`、または Cloudflare ダッシュボードの
   Worker → Settings → Variables and Secrets で Secret として追加）。鍵の設定まではログインが 500、`SETUP_TOKEN` の設定まではセットアップが 403。
4. **セットアップ**: ブラウザで `/setup` を開き、控えた `SETUP_TOKEN` を入力して初期管理者を作る。終わったら `SETUP_TOKEN` は削除してよい。
5. **スモーク**: §5 を実行する（管理者でのログイン 200 を含む）。結果をこの表に追記する。

### 9.1 GitHub Actions からの初回デプロイ（2026-12-05）

| 手順 | 結果 |
|---|---|
| Deploy（`065819b`、`0e70079` の 1 回目） | 失敗: "Could not verify existing Cloudflare Worker"。原因は 2 つ。1 回目の失敗で残った空の Worker（承認を得て削除）と、トークンに Workers Scripts・D1 の権限がなかったこと（事前チェックでは Worker read 403、D1 read 401/10000）。権限を追加して解消 |
| Deploy（`0e70079` の 2 回目） | 失敗: 事前チェックは成功。`npm run check` で確率的に落ちるテスト（`tests/db/auth-session.test.ts` の偽造署名、約 1/4096）が 1 件失敗。PR #7 で決定的に修正 |
| Deploy（`0878bd6`、run 47518751889） | **成功**。マイグレーションは適用済みで変更なし。`https://tms-web-service.robogame.workers.dev` に配備。`vars.TMS_BASE_URL` が未設定のため、ワークフロー内のスモークはスキップ |
| secret 設定前の確認 | `GET /api/v1/health` 200、`/login` → `/setup` に 302、`POST /api/v1/setup` 403（`SETUP_TOKEN is not configured`、fail-closed） |
| secret の設定（Cloudflare API `PUT /workers/scripts/tms-web-service/secrets`） | `SESSION_SIGNING_KEYS` と `SETUP_TOKEN` を設定。値はリポジトリにも記録にも残さない。誤ったトークンでのセットアップは 403（`invalid or missing setup token`） |
| `bash scripts/smoke.sh https://tms-web-service.robogame.workers.dev` | 終了コード 0（6 PASS / 0 failing）。health の応答時間は 5 回で 0.09〜0.24 秒 |

| 初期セットアップ（運用者、`/setup`） | **500**。Worker のログ（`tails` API）: `NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported (requested 600000)`。D1 は組織・ユーザーとも 0 件のまま（書き込み前に失敗）。未知のアドレスでのログインも同じ 500 |
| 修正（ADR-0013、SC-31） | 反復回数の既定・上限を 100,000 に。スモークに「未知のアドレスでのログインが 401」を追加（修正前の本番で FAIL になることを確認） |

| Deploy（`2ffb935`、run 47521640182） | 失敗: `void deploy` が "the existing Worker has dashboard-managed routes or visibility that Void cannot safely republish" で停止（アップロード前、本番は前の版のまま）。2 回目以降のデプロイでは、Worker の workers.dev・プレビュー URL の設定を設定ファイルで宣言する必要がある。`void.config.ts` の `cloudflare` に `workers_dev: true`・`preview_urls: false` を追加（当時の値は API で `enabled: true`・`previews_enabled: true`、カスタムドメインなし。版ごとのプレビュー URL は本番の D1 と secret で古い版を公開してしまうので無効にした） |
| Deploy（`6f2c5a5`、run 47522494939） | 同じエラーで失敗。`routes` を宣言していなかったため、Void は「ダッシュボードのルートを保つ」（`preserveRoutes`）と判断した。既存の Worker の版にはその情報が無いので止まる（`@void/deploy-cloudflare` の `resolvePreservedTraffic`）。`routes: []` を追加。Void の `readCloudflareTriggerConfig` で生成設定を評価し、修正前は `preserveRoutes: true`、修正後は 3 項目とも `false` になることを確認 |
| Deploy（`cb6ebdf`、run 47540978623） | 公開設定のチェックは通過し、マイグレーション確認とアップロードまで進んだ。その後 "the uploaded Worker Version has no preview URL, so Void cannot verify readiness" で停止。新しい版はアップロードされたが有効化されず、本番は前の版のまま（未知のアドレスでのログインは 500 のまま）。プレビュー URL を無効にしたので、新しいランナーでは `CLOUDFLARE_WORKERS_SUBDOMAIN` が要る。Deploy ワークフローが API（`GET /accounts/{id}/workers/subdomain`）から読んで渡すようにした |
| Deploy（`e1d23a1`、run 47579057817） | **成功**。サブドメインを API から読んで渡し、新しい版の確認と有効化まで完了。workers.dev は有効、プレビュー URL は無効（API で確認）。secret 2 件は保持 |
| `bash scripts/smoke.sh https://tms-web-service.robogame.workers.dev` | 終了コード 0（7 PASS / 0 failing）。未知のアドレスでのログインは 401（修正前は 500） |
| 初期セットアップと管理者ログイン（運用者、ブラウザ） | **完了**。D1 を API で確認: 組織 1、ユーザー 1（管理者、`last_login_at` あり）、セッション 1、パスワードハッシュは `i=100000`。`/login` は 200、`/setup` は `/login` へ 302、正しい本文の `POST /api/v1/setup` は 409 `SETUP_ALREADY_COMPLETE` |

初回デプロイの手順 1〜5 はすべて完了した。セットアップが済んだので、Worker secret `SETUP_TOKEN` は削除してよい（残っていても、組織がある間は使われない）。
`vars.TMS_BASE_URL` に上記の URL を設定すると、以降の Deploy でスモークが自動で走る。

## 10. GitHub Actions からのデプロイ（`.github/workflows/deploy.yml`、C3-02）

| 起動 | 条件 |
|---|---|
| 自動（`workflow_run`） | CI ワークフロー（check・build・回帰 API/UI・セキュリティプローブ）が **`main` への push** で `success` になったとき。PR の CI（フォークの `main` ブランチを含む）では動かない |
| 手動（`workflow_dispatch`） | `refs/heads/main` を選んだときだけ。他のブランチを選ぶとジョブは skip される |

どちらの場合も最初の手順で、対象コミットが **今の `main` の先頭**であり、そのコミットに対する **CI（push）の成功した実行がある**ことを GitHub API で確かめる。
`main` が先に進んでいれば古いコミットはデプロイせず notice を出して終わる（新しいコミットの CI 成功後にそちらがデプロイされる）。CI が成功していなければ失敗にする。
その後 `npm run check` → `void deploy --platform cloudflare`（`--debug` は付けない。リポジトリと Actions のログは公開）→ `scripts/smoke.sh`。

**自動デプロイにした理由**: 以前は「デプロイ直後に運用者がセットアップしないと先取りされる」（C3-01）ため手動実行に限っていた。`SETUP_TOKEN`（ADR-0012）で
セットアップは秘密を知る運用者にしかできず、署名鍵が無い間はログインが fail-closed なので、運用者の準備前に Worker が公開されても悪用できる状態にならない。
CI の全ゲートを通ったコミットだけを出すので、手動にしておく利点（人の確認）は Environment の required reviewers で得られる。
Cloudflare の API トークンを直すまでは、`main` の CI が成功するたびに Deploy が認証で失敗する（安全側。トークンを直せば次の成功で通る。手動の再実行も可）。

**運用者が GitHub で設定すること**（Settings → Environments → `production`。初回のワークフロー実行で設定なしの Environment が自動作成されるので、先に作っておく）:

- [ ] Deployment branches and tags: **Selected branches** で `main` だけ。
- [ ] （任意）Required reviewers: デプロイごとに承認したい場合。
- [ ] Environment secret: `CLOUDFLARE_API_TOKEN`（初回は Workers Admin、以後 Workers Editor、と D1 Edit）。Environment variable: `CLOUDFLARE_ACCOUNT_ID`。
      リポジトリ secret に置いた同名の値は削除する（他のブランチのワークフローから読めないように）。
- [ ] Environment variable: `TMS_BASE_URL`（例 `https://tms-web-service.<サブドメイン>.workers.dev`。最初のデプロイの出力で分かる）。
      未設定ならスモークは notice を出して skip される。初回デプロイの後に設定し、Deploy を手動で再実行するとスモークまで確認できる。
- [ ] Deploy が `Could not verify existing Cloudflare Worker` で止まるときは、直前の手順 **Check Cloudflare credentials** のログを見る。
      トークン・Worker・D1 への各要求の HTTP ステータスと Cloudflare のエラーコードが出る（トークンの値は出ない）。
      `Worker read` が 2xx でないとき（Worker 未作成の 404 / 10007 は正常）や `D1 read` が 2xx でないときは、トークンの権限（Workers Scripts Edit・D1 Edit）と
      対象アカウント（Account Resources）、`CLOUDFLARE_ACCOUNT_ID` を確認する。
- [ ] Deploy が `dashboard-managed routes or visibility that Void cannot safely republish` で止まるときは、Worker の公開設定
      （workers.dev・プレビュー URL・ルート）を `void.config.ts` の `cloudflare` で宣言していない。`routes`・`workers_dev`・`preview_urls` の
      3 つとも書く（1 つでも省くと「ダッシュボードの値を保つ」扱いになり、既存の Worker では止まる）。変更もダッシュボードではなく設定ファイルで行う。
      現在は `routes: []`・`workers_dev: true`・`preview_urls: false`（§9.1）。
- [ ] Deploy が `the uploaded Worker Version has no preview URL` で止まるときは、workers.dev のサブドメインが `void deploy` に渡っていない。
      ワークフローは手順 **Check Cloudflare credentials** で API から読む（ログに `workers.dev subdomain: …` が出る）。読めないときは
      Environment variable `CLOUDFLARE_WORKERS_SUBDOMAIN`（例 `my-team`。秘密ではない）を設定する。
- [ ] ブランチ保護（任意）: `main` への push を PR 経由に限り、CI を必須チェックにする。

ワークフローの action（`actions/checkout`・`setup-node`・`upload-artifact`）はタグではなくコミット SHA で固定し、コメントに版を書く（C3-10）。
更新は `.github/dependabot.yml`（github-actions・npm、週次）の PR で行い、CI を通してからマージする。

スモークは管理者・secret が無くても通る確認だけ（health 200、ヘッダ、Origin 検査 403、未知のアドレスでのログイン 401）なので、`SESSION_SIGNING_KEYS`・`SETUP_TOKEN` の設定前の初回デプロイでも成功する。

