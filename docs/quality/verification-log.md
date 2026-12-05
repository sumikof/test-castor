# 検証ログ（Team Leader による独立実行）

実装担当者の自己申告ではなく、Team Leader が同一ブランチで再実行した結果を記録する。各フェーズ・改善サイクルの終了時に追記する。

## Phase 4: 初回移行完了時（2026-12-05, commit e03d77f）

| ゲート | コマンド | 終了コード | 結果 |
|---|---|---|---|
| Lint + 型チェック + 単体/DB テスト | `npm run check` | 0 | Vitest 23 ファイル / 285 テスト合格 |
| プロダクションビルド | `npm run build` | 0 | クライアント共通チャンク 258.54 kB（gzip 73.51 kB） |
| API 回帰（実サーバ・ブラックボックス） | `tests/regression/run.sh api` | 0 | 15 ファイル / 183 テスト合格 |
| UI 回帰（Playwright・実 Chromium、JS 有効/無効、390px） | `tests/regression/run.sh ui` | 0 | 47 テスト合格（36.3s） |
| セキュリティプローブ | `bash tests/security/probe.sh` | 0 | 26 PASS / 0 FAIL |
| Docker クリーンビルド | `docker compose down -v` → `docker compose build --no-cache` | 0 | 56 秒 |
| Docker 起動 | `docker compose up -d` | 0 | 12 秒で `healthy`、`127.0.0.1:5173` のみ公開。マイグレーション 3 件適用、開発シード投入 |
| 起動後確認 | `curl /api/v1/health`, `/login` | — | 200 / 200。シード管理者で API ログイン 200、プロジェクト作成 201 |
| 永続化 | `docker compose restart app` 後に一覧取得 | — | 作成したプロジェクトとセッションが再起動後も残存 |

注: この作業環境は Docker Hub へ直接出られずプロキシ CA が必要なため、`docs/development.md` §5.2 の上書きファイル（ベースイメージをミラーに置換・CA をビルドシークレットで渡す）を併用した。通常環境では `docker compose up --build` のみで起動する。

旧アプリに対する同一回帰スイートの基準値（移行前、commit e709f84）: API 178/178、UI 47/47。
新アプリでの件数増（API 183）は意図的な仕様変更に伴う追加テスト（`docs/migration/feature-mapping.md` の AC-175 以降）。

## 改善サイクル 1 完了時（2026-12-05, commit 0204c81）

| ゲート | コマンド | 終了コード | 結果 |
|---|---|---|---|
| Lint（oxlint）+ 未使用検査（knip）+ 型 + 単体/DB | `npm run check` | 0 | 23 ファイル / 289 テスト合格、knip 0 件 |
| プロダクションビルド | `npm run build` | 0 | — |
| API 回帰 | `tests/regression/run.sh api` | 0 | 183/183 |
| UI 回帰（Playwright） | `tests/regression/run.sh ui` | 0 | 50/50（長文折返し・二重送信防止の新規 3 件を含む） |
| セキュリティプローブ | `bash tests/security/probe.sh` | 0 | 0 failing（27 チェック） |
| 作業ツリー | `git status --short` | — | 実行前後とも 0 行（一時ファイルの残留なし） |

## 改善サイクル 2 完了時（2026-12-05, commit 8b78783 + デプロイ設定コミット）

| ゲート | コマンド | 終了コード | 結果 |
|---|---|---|---|
| oxlint + knip + oxfmt --check + 型 + 単体/DB | `npm run check` | 0 | 24 ファイル / 298 テスト合格 |
| プロダクションビルド | `npm run build` | 0 | — |
| API 回帰 | `tests/regression/run.sh api` | 0 | 183/183 |
| UI 回帰（Playwright） | `tests/regression/run.sh ui` | 0 | 51/51（39.9s） |
| セキュリティプローブ | `bash tests/security/probe.sh` | 0 | 0 failing |
| Cloudflare 初回デプロイ | `npx void deploy --platform cloudflare` | 1 | D1 作成とマイグレーション 4 件の適用は成功、Worker アップロードは作業環境のプロキシ起因の 401（`docs/deployment.md` §9） |

## 改善サイクル 3 完了時（2026-12-05, commit 031240c + ドキュメント修正）

| ゲート | コマンド | 終了コード | 結果 |
|---|---|---|---|
| oxlint + knip + oxfmt --check + 型 + 単体/DB | `npm run check` | 0 | 27 ファイル / 314 テスト合格 |
| プロダクションビルド | `npm run build` | 0 | — |
| API 回帰 | `tests/regression/run.sh api` | 0 | 186/186 |
| UI 回帰（Playwright） | `tests/regression/run.sh ui` | 0 | 52/52（48.4s） |
| セキュリティプローブ | `bash tests/security/probe.sh` | 0 | 30 PASS / 0 failing |
| Docker クリーンビルド | `docker compose down -v` → `build --no-cache` → `up -d` | 0 | ビルド 58 秒、起動から 10 秒で `healthy`。health 200・`/login` 200、実行ユーザー `node`、`SETUP_TOKEN` 既定値あり |
| GitHub Actions CI（初回、`main` の 409541c） | `.github/workflows/ci.yml` | success | GitHub 上で全ゲート成功 |
| GitHub Actions Deploy（初回、手動） | `.github/workflows/deploy.yml` | failure | `void deploy` が Cloudflare の資格情報検証で停止（Worker 未作成）。GitHub secret のトークン確認待ち |

独立レビュー（`docs/quality/cycle-4-evaluation.md`）: サイクル 3 は条件なしで受理。Critical / High / Medium は残っていない。
指摘 C4-01〜03（ドキュメントの食い違い）は同じコミットで修正した。

## 本番デプロイ（2026-12-05、`main` の 0878bd6）

| ゲート | コマンド | 終了コード | 結果 |
|---|---|---|---|
| 単体・DB と静的検査 | `npm run check` | 0 | 27 ファイル / 314 テスト合格（偽造署名テストを決定的にした後。3 回再実行も合格） |
| API 回帰 | `tests/regression/run.sh api` | 0 | 186/186 |
| UI 回帰（Playwright） | `tests/regression/run.sh ui` | 0 | 52/52（46.4s） |
| セキュリティプローブ | `bash tests/security/probe.sh` | 0 | 0 failing |
| Docker クリーン起動 | `docker compose down -v` → ビルドキャッシュ削除 → `up --build -d` | 0 | `healthy`、`GET /api/v1/health` 200 |
| GitHub Actions CI（run 47518481875） | `.github/workflows/ci.yml` | success | — |
| GitHub Actions Deploy（run 47518751889） | `.github/workflows/deploy.yml` | success | 事前チェック → check → `void deploy` すべて成功 |
| 本番スモーク | `bash scripts/smoke.sh https://tms-web-service.robogame.workers.dev` | 0 | 6 PASS / 0 failing（secret 設定後） |

未検証: 本番での初期セットアップと管理者ログイン（運用者が `SETUP_TOKEN` で実施する。`docs/deployment.md` §9.1）。

## Docker の素の起動を CI で検証（2026-12-05）

作業環境では Docker Hub の制限（429）とプロキシの都合で、上書きファイルなしの `docker compose up --build` を実行できない。
そこで CI にジョブ `docker` を追加し、リポジトリの `compose.yaml` だけで起動を確かめるようにした。

| 検証 | 結果 |
|---|---|
| ジョブ `docker` の初回（run 47519240290） | **失敗**: `EACCES: permission denied, open '/app/.void-wrangler.jsonc.….tmp'`。コンテナは uid 1000 で動くが、チェックアウトの所有者は uid 1001 で、Void がソースの隣に書けなかった |
| 修正（`docker/entrypoint.sh`: チェックアウトの所有者の uid/gid で dev サーバーを動かす） | 作業環境で確認: uid 1001 所有・新規ボリュームで healthy、PID 1 は uid 1001、`/login` 200、再起動後も healthy、`compose run` で単体テスト 226/226。root 所有のチェックアウトで旧ボリュームを再利用しても healthy |
| ジョブ `docker`（run 47519754037、GitHub ランナー、上書きなし） | **success**: `docker compose up --build --detach --wait` で healthy、health `{"status":"ok"}`、`GET /login` 200、dev サーバーは uid 1001。所要 87 秒 |
| `npm run check` | 終了コード 0、314/314 |

## 本番の初期セットアップが 500（2026-12-05、ADR-0013 / SC-31）

| 検証 | 結果 |
|---|---|
| 原因の特定（Worker の `tails` API で例外を取得） | `NotSupportedError: Pbkdf2 failed: iteration counts above 100000 are not supported (requested 600000)`。未知のアドレスでのログインでも同じ 500 を再現。D1 は組織・ユーザーとも 0 件（書き込みなし） |
| 新しいスモークの確認（修正前の本番） | `unknown-user login` が FAIL（500、401 を期待）。この障害をスモークで検出できる |
| `npm run check` | 終了コード 0、318/318（上限・`unsupported`・設定の境界・旧 600,000 回ハッシュのログインのテストを追加） |
| `tests/regression/run.sh api` / `ui` | 終了コード 0、186/186・52/52 |
| `tests/security/probe.sh` | 終了コード 0、0 failing |
| Docker（旧シードの 600,000 回ハッシュが残るボリューム） | シードの `UPDATE` で `i=100000` に置き換わり、`admin@example.com` のログインが 200 |
| 移行手順の SQL（`docs/data-migration.md` §3.3） | `node:sqlite` で、600,000 回のハッシュだけが抽出されることを確認。一時パスワードの `UPDATE` 文を出力するコマンドも実行して確認 |

途中で見つけたこと: `env.ts` から `src/server/auth/password.ts` を import すると、dev サーバーで環境変数がすべて未設定扱いになり、回帰スイートが失敗した
（`SETUP_TOKEN is not configured`）。import をやめて値を `env.ts` に書き、単体テストで定数との一致を確かめる形にした。CLAUDE.md の注意点に追記した。

## 本番の修正版デプロイと初期セットアップ（2026-12-05、`main` の e1d23a1）

| 検証 | 結果 |
|---|---|
| GitHub Actions CI / Deploy（run 47579057817） | どちらも success。それまでの失敗 3 件（公開設定の未宣言 2 件、workers.dev サブドメイン未指定 1 件）の経緯は `docs/deployment.md` §9.1 |
| 本番スモーク `bash scripts/smoke.sh <本番 URL>` | 終了コード 0、7 PASS / 0 failing（未知のアドレスでのログインは 401） |
| 初期セットアップと管理者ログイン（運用者が実施） | 完了。D1: 組織 1、ユーザー 1（管理者、ログイン済み）、セッション 1、ハッシュは `i=100000` |
| セットアップ後の状態 | `/login` 200、`/setup` → `/login` に 302、`POST /api/v1/setup`（正しい本文）は 409 `SETUP_ALREADY_COMPLETE` |

上の「未検証: 本番での初期セットアップと管理者ログイン」は、この記録で解消した。
