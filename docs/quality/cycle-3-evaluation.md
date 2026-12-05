# 改善サイクル 3 — サイクル 2 の独立レビューと再評価

- 評価対象: `69197b4..8b78783`（サイクル 2 の 10 コミット）と、その後のデプロイコミット `33ac803`。評価者: 独立レビュア（コードを書いていない）。
- 日付 2026-12-05、Node 24.22.3、Void 1.13.1。計画は `docs/quality/cycle-2-evaluation.md` §B.3、主張は `docs/quality/cycle-2-results.md`。
- レビュアが自分で再実行したもの: `npm run check` exit 0（oxlint → knip → oxfmt --check → tsc → 24 files / **298/298**、14.2 s wall）。
  別ディレクトリ（スクラッチのコピー、`node_modules` はシンボリックリンク）で一時的な違反ファイルを置いて `oxlint` の境界ルールを検査。
  `better-sqlite3` のメモリ DB に全マイグレーションを適用して新しい削除文の `EXPLAIN QUERY PLAN` を取得。
  GitHub の公開タグを `git ls-remote` で確認（`actions/checkout`・`setup-node`・`upload-artifact` とも `v7` まで存在）。
- **実行していないもの**: `tests/regression/run.sh`（api/ui）、`tests/security/probe.sh`、`docker compose`、`npm run build`。
  dev サーバは 1 チェックアウトに 1 つまでで、Team Leader が同時に回しているため。これらの数値は results の自己申告のまま（下表で「未再測」と明記）。
  GitHub Actions の実行結果も、このセッションからリポジトリの Actions を参照できないため未確認。
- 作業ツリーへの変更はこのファイルだけ。スクラッチのコピーはリポジトリ外。

## Part A — サイクル 2 のレビュー

### A.1 判定: **条件付き受理（accepted with conditions）**

計画の「今やる」項目 1〜8 と C2-11 はすべて実装され、テスト・lint・型検査は弱められていない（A.3）。主張の大半はコードと一致した。
ただし、サイクル 2 の後半で追加された **本番デプロイの自動化（`deploy.yml`）が、既知の SEC-10（初期セットアップの先取り）を
実際に悪用可能な状態にする**ほか、C2-07 のログ基盤が D1 エラーの SQL パラメータ（メール・パスワードハッシュ・本文など）を
そのまま出す経路を API からページへ広げた。どちらもコード量は小さく直せるので、差し戻しではなく次の条件付きで受理する。

**受理の条件（main へのマージ / `deploy.yml` の初回実行より前に満たす）**

1. C3-01: 公開前にセットアップを先取りされない手順または仕組み（下記 B.3 優先 1）。
2. C3-02: `deploy.yml` を CI の全ゲート通過後・`main` からのみ動くようにする（優先 2）。
3. C3-03: `errorFields` が `DrizzleQueryError` の `params` をログに出さない（優先 3）。

### A.2 計画項目ごとの判定

| # | 項目 | 実装 | レビュアの再確認 | 判定 |
|---|---|---|---|---|
| 1 | C2-01 放棄セッションの観測削除 | `src/server/maintenance.ts:119-133`（`purgeAbandonedObservationBatch`）、`:232-235` | **コミット済み・稼働中データは消えない**: 条件は `s.status = 'expired' AND s.expires_at < cutoff`（:130）。`expired` から `committed` への遷移は無い（`finalizeSync` は `status = 'active'` ガード、`src/server/sync/commit.ts:337`）。観測を読む全経路（`src/server/testcases.ts:343,377`、`commit.ts:62,78`、`chunk.ts:39`）は committed フェンスを通るので、消える行はもともと誰にも読まれない。`test_case_observations` を参照する FK は無い（`db/schema.ts`）。cutoff は既定 90 日（`env.ts:30`）なので、進行中のコミットと競合する窓も無い。G-01（bind 2 個）、G-02（`rowid IN (SELECT … LIMIT n)`）、G-05（削除で対象から外れる）すべて満たす。計画は `SCAN s` + `ix_obs_project_token` の covering seek（実測）。DB テスト 1 件追加（古い expired 3 件 + 期限切れ active 2 件が 3 バッチで消え、最近の expired と open は残り、同じ実行で古いセッション 2 件も消える）。 | **受理**（小さなテストの穴: C3-12） |
| 2 | C2-06 format ゲート | `.oxfmtrc.json` に `void.lock.json` を追加、`package.json` の `check` に `format:check` | `npm run check` の中で「All matched files use the correct format」（197 files）。`testcase-rules.test.ts` の差分は空白・改行のみ（`git diff -w` で 1 行ブロックの展開だけ）。 | **受理** |
| 3 | A.3 の文書修正 | README / CLAUDE.md / operations.md | CLAUDE.md のコマンド表は `oxlint → knip → oxfmt --check → tsc → unit/db` で `package.json` と一致。ポート 5173 は「既定 + `strictPort`、`VITE_PORT` で変更可」。 | **受理** |
| 4 | C2-03 probe の再試行 | `tests/security/probe.sh` `body_code()` | 再試行は本文サイズの 3 検査だけ、500 のときだけ最大 3 回、最終的に 413 を要求（常に 500 なら FAIL のまま）。本物の回帰を隠さない。再試行が今回の 5 回で一度も発火していないことも results に正直に書かれている。probe 自体は**未再測**。 | **受理** |
| 5 | C2-04 クライアント import 境界 | `oxlint.config.ts:26-56` | スクラッチで違反を置いて確認: `pages/*.tsx` の `zod`・動的 `import('zod')`・`../src/server/log.ts`・`../src/schemas/limits.ts`、`src/ui/components/*.tsx` の `../server/page`・`void/env` は **error**。`src/ui/server/*.ts` の `zod` は除外どおり無検出。**検出されないもの**: 値の `import { action } from './login.server'`（`*.server.ts` を tsx から値で import）、`@schema`（Drizzle スキーマ）、`drizzle-orm`、`src/schemas/**` 内の `void/db`（C3-07）。 | **受理**（穴あり: C3-07） |
| 6 | C2-02 CI | `.github/workflows/ci.yml` | 手順は計画どおり（check → build → API 回帰 → Chromium 導入 → UI 回帰 → probe、失敗時に報告をアップロード）。action のタグは実在。**GitHub 上で一度も実行されていない**（results も明記）。トリガは `main` への push と PR のみ。action は SHA 固定でない（C3-10）。 | **受理**（初回実行の確認が残る） |
| 7 | C2-05 Docker 非 root | `Dockerfile:14-23`、`compose.yaml` の `void-generated` | `USER node`、作成済みディレクトリを `node` 所有にしてから名前付きボリュームを載せる正しい手順。CA secret も `uid=1000` でマウント。旧 root ボリュームは `down -v` が必要と文書化。ホスト uid ≠ 1000 の Linux ではバインドマウント `.:/app` への書き込みが EACCES になりうるが、dev サーバの書き込み先は `node_modules`（ボリューム）と `.void`（ボリューム）だけなので実害は小さい（C3-13、未検証）。docker は**未再測**。 | **受理** |
| 8 | C2-07 構造化ログ | `src/server/log.ts`、`middleware/00.request-context.ts` | `log()` は `level`/`msg`/`request_id` を fields で上書きできない。`console.*` を直接呼ぶのは `log.ts` だけ（grep）。ページの 500 を 1 行記録、API は 02 が記録して二重にならない。**ただし** `errorFields`（`log.ts:41-43`）は `error.message` と `stack` をそのまま出す。Drizzle 0.4x の `DrizzleQueryError` は message に `Failed query: <SQL>\nparams: <値>` を含む（`node_modules/drizzle-orm/errors.js:10-13`、`sqlite-core/session.js:43,50,61` で全クエリの失敗を包む）ので、D1 の一時障害・制約違反で**バインド値（メール、パスワードハッシュ、セッション ID、テストケース本文）がログに出る**（C3-03）。`auth_failure` の生メール・IP は未対応のまま（C3-04）。 | **受理**（C3-03 を条件付き） |
| — | C2-11 送信ロックの解除 | `src/ui/components/submit-guard.ts:54-59` | 15 秒後に解除。タイマはクリアされないが、ロック中は再送信が止まるので、古いタイマが新しい送信のロックを早く外すのは bfcache 復帰直後の再送信という稀な経路だけ（Info）。 | **受理** |
| — | デプロイコミット `33ac803` | `deploy.yml`、`void.config.ts`、`void.lock.json`、`deployment.md` §9 | 本番 D1 の作成とマイグレーション適用まで実施済み、Worker は未作成。`deploy.yml` は `main` への push と手動実行で `npm run check` → `void deploy`。回帰スイート・probe を通さずに本番へ出る、任意ブランチから手動実行できる、GitHub Environment の保護が無い（C3-02）。手順は「デプロイ → 鍵設定 → スモーク → `/setup`」の順で、その間 `/setup` が公開状態（C3-01）。`deployment.md` §6（旧実装が D1 `tms` に配備済みという前提のカットオーバー）と §9（旧実装は未配備、D1 を新規作成）が矛盾（C3-09）。 | **条件付き** |

### A.3 弱められたものの点検

- テスト: 既存アサーションの変更は 3 箇所だけで、いずれもログのキー名変更（`event` → `msg`、`level` 追加）に合わせたもの。
  `maintenance.test.ts` は `toHaveBeenCalledWith(JSON.stringify(summary))` から `JSON.parse` + `toEqual({level, msg, ...summary})` に変わり、むしろ厳密。
  `auth-session.test.ts` の「ログにメールを含まない」（rate_limiter）検査は残っている。削除されたテストは無い（24 files / 298、+9）。
- lint: `oxlint.config.ts` はルールの追加だけ。`no-console: off` の範囲は以前と同じ（`src/server/**` などで `console` が許されたまま。CLAUDE.md の「`log()` だけで出す」は規約止まり: C3-08）。
- knip（`knip.json`）、`tsconfig.json`、`vitest.config.ts` は変更なし。`.oxfmtrc.json` の除外追加は生成物 `void.lock.json` だけ。
- probe: 再試行は 500 のときだけで、判定基準（413 と封筒）は不変。

### A.4 results の主張の検証

| 主張 | 結果 |
|---|---|
| `npm run check` exit 0、298/298、format ok | **正しい**（再実行） |
| C2-01: 1 回の cron で放棄観測 0、同じ実行でセッション削除 | **正しい**（コードと DB テスト。committed データに触れないことも確認） |
| C2-04: zod / void/db / void/env / server / 非定数 schemas の import で lint が落ちる | **概ね正しい**。ただし `*.server` の値 import・`@schema`・`drizzle-orm` は通る（C3-07） |
| C2-07: 6/6 のイベントに `level`/`msg`/`request_id` | **正しい**（呼び出し 6 箇所、cron も乱数 ID） |
| C2-07: 「ヘッダ・Cookie・本文は出さない」 | **一部誤り**: 直接は出さないが、`DrizzleQueryError` の message 経由で本文やハッシュが出る（C3-03）。また GET ローダのエラーは Void 自身が生のエラーを別行で出す（results 自身が記載）ので「500 1 件につき 1 行」はアプリのログに限った話 |
| CI: 未実行 | **正しい**（正直に記載） |
| API 183/183、UI 51/51、probe 27/27 ×6、Docker の各確認 | **未再測**（実行禁止の条件下） |

## Part B — サイクル 3 の再評価

### B.1 スコア

| # | 観点 | C2 | C3 | 根拠 |
|---|---|---|---|---|
| 1 | アーキテクチャと Void の使い方 | 4 | **4** | 変化なし。ログが 1 箇所に集約され、要求 ID が ALS で横断的に付く。C1-09・C2-10 は継続。 |
| 2 | デッドコード / 重複 | 5 | **5** | knip 0 のまま。 |
| 3 | コード品質 | 4 | **4** | format ゲートと import 境界が機械的に強制されるようになった（+）。境界ルールの穴（C3-07）と `console` 規約の未強制（C3-08）で据え置き。 |
| 4 | 性能 | 5 | **5** | 新しい削除は covering index の seek。各反復で `sync_sessions` を SCAN するが行数は掃除で上限がある。 |
| 5 | セキュリティ（残存） | 4 | **3** | 配備が現実になり SEC-10 が実害化（C3-01）、デプロイが全ゲートを通らない（C3-02）、エラーログの PII/本文漏れ（C3-03）、`auth_failure` の生メール・IP（C3-04）。どれも直しやすいが、配備前に閉じる必要がある。 |
| 6 | UI/UX とアクセシビリティ | 4 | **4** | 送信ロックの解除で C2-11 は解消。モバイルのフィルタ（C1-15 残り）は継続。 |
| 7 | DX と文書 | 4 | **4** | CI・format ゲート・Docker 非 root で改善。CI が未実行、deployment.md の §6/§9 矛盾とスモーク手順の順序矛盾（C3-09）で 5 にはしない。 |
| 8 | 運用コスト | 4 | **5** | 観測・同期セッションとも保持期間で上限がついた。毎時 11× `COUNT(*)`（C1-14）は継続だが小さい。 |
| 9 | テスト品質 | 3 | **4** | CI ワークフローで黒箱スイートが自動化される見込み（初回実行の確認待ち）。C2-01 テストに committed セッションの対照が無い（C3-12）、`waitForTimeout` 27 は継続。 |

### B.2 新しい指摘

| ID | 重大度 | 指摘 | 根拠 | 推奨 |
|---|---|---|---|---|
| C3-01 | **High**（配備時） | `deploy.yml` が `main` への push で Worker を公開するが、初期セットアップ（`/setup`、`POST /api/v1/setup`）は組織が 0 件の間は無認証で、最初に呼んだ者が管理者になる（SEC-10）。セットアップはセッションを作らないので `SESSION_SIGNING_KEYS` 未設定でも成功する。手順（`deployment.md` §9 残り手順 2→3→4）はデプロイ後に鍵設定・スモーク・セットアップの順で、その間 workers.dev の URL が公開されている。 | `src/server/setup.ts:31-70`（「No session is opened」）、`.github/workflows/deploy.yml:10-13,34-38`、`docs/deployment.md:178-182`、`docs/quality/security-assessment.md:169-173` | 最小: 一度きりのセットアップ秘密（Worker secret `SETUP_TOKEN`、未設定なら setup は 403 で fail-closed、`crypto.subtle.timingSafeEqual` 相当で比較）。または初回だけ `workers_dev: false` / Cloudflare Access の背後で公開しセットアップ後に開く。どちらでも手順書を「鍵・秘密の設定 → デプロイ → セットアップ → スモーク」の順に直す。新しいエラーコードは足さない（既存 403 `FORBIDDEN`）。 |
| C3-02 | **Medium** | 本番デプロイが品質ゲートの一部しか通らない: `deploy.yml` は `npm run check` だけで `void deploy` し、CI（回帰 API/UI・probe・build）と並行に走るので CI が赤でもデプロイされる。`workflow_dispatch` は任意ブランチを選んで本番に出せる。GitHub Environment（必須レビュア・ブランチ制限）が無く、`CLOUDFLARE_API_TOKEN`（Workers Admin + D1 Edit）は同リポジトリの任意ブランチのワークフローから読める。デプロイ後のスモークも無い（C2-08 の「最初の実デプロイで」が到来）。 | `.github/workflows/deploy.yml:10-38` | `on: workflow_run: { workflows: [CI], types: [completed], branches: [main] }` + `if: github.event.workflow_run.conclusion == 'success'`（または CI に deploy job を `needs: gates` で追加）。`workflow_dispatch` には `if: github.ref == 'refs/heads/main'`。`environment: production`（main のみ、必要ならレビュア）に secret を移す。最後にスモーク 1 手順（`/api/v1/health` 200、誤パスワードのログインが 401 で 500 でないこと）。 |
| C3-03 | **Medium** | `errorFields` が `error.message` と `stack` をそのまま出す。Drizzle の `DrizzleQueryError` は message に SQL と `params` を連結するので、D1 の一時障害・想定外の制約違反・タイムアウトで、バインド値（ユーザー作成時のメールとパスワードハッシュ、セッション ID、テストケース本文、観測 JSON）が `api_unhandled_error` / `page_unhandled_error` に出る。CLAUDE.md「秘密・Cookie・本文を fields に入れない」に反する。API 側はサイクル 1 からの既存、C2-07 でページにも拡大。`token_last_used_update_failed` の `String(error)` も同じ（値はトークン ID と時刻なので影響小）。 | `src/server/log.ts:41-43`、`middleware/02.api-errors.ts:35`、`middleware/00.request-context.ts:20`、`src/server/tokens.ts:104`、`node_modules/drizzle-orm/errors.js:10-13` | `errorFields` で `DrizzleQueryError`（`query` と `params` を持つ）を検出し、message を `Failed query: <SQL>` までに切る（params は捨てる）、`cause` の message（D1 の理由）だけ別キーで出す。stack の先頭行も message を含むので同様に除去。単体テスト: params に `secret@example.com` を含むエラーで出力に含まれないこと。 |
| C3-04 | **Low** | `auth_failure` が入力メールと IP を生で記録（B.1 #5 からの持ち越し）。メール欄にパスワードを誤入力した場合もそのまま残る。保持期間の記載も無い。 | `src/server/auth/login.ts:39` | メールは HMAC（既存の署名鍵ではなく専用の鍵、または固定ソルト + SHA-256 先頭 16 hex）か、ドメイン部 + 長さだけにする。IP は IPv4 /24・IPv6 /48 に丸める。`rate_limiter_unavailable` と同じく「ログにメールが含まれない」テストを追加。operations.md にログ保持期間（Workers Logs の既定）を書く。 |
| C3-05 | Low | `request_id` は `cf-ray` ヘッダをそのまま使う。Cloudflare 上ではエッジが設定するが、dev・preview・Docker ではクライアントが任意の長さの値を入れられる（JSON エスケープされるのでログ注入にはならない）。 | `src/server/log.ts:19` | 128 文字・`[0-9a-zA-Z-]` に制限し、外れたら乱数 UUID。 |
| C3-06 | Low | `void.lock.json` に Cloudflare のアカウント ID がコミットされた。秘密ではない（文書にも記載）が、リポジトリを公開する場合は識別情報になる。 | `void.lock.json:42`、`docs/deployment.md` §1 | リポジトリの公開範囲を確認し、公開するならアカウント ID の扱いを決める（Void がロックに書くので除外は難しい。情報として受け入れる判断を文書化すれば十分）。 |
| C3-07 | Low | クライアント import 境界の穴: tsx から `./x.server` の**値** import（ローダ・アクションのサーバコードがバンドルに入る）、`@schema`（Drizzle スキーマ）、`drizzle-orm` が検出されない。`src/schemas/**` の「Void・DB を import しない」（CLAUDE.md）も対象外。 | `oxlint.config.ts:31-56`（スクラッチで違反を置いて確認、`pages/zz1.tsx` の 6 行中 3 行が無検出） | パターンに `**/*.server`（`allowTypeImports: true`、既存の `import type { Props } from './x.server'` 10 箇所は通る）、`paths` に `@schema`・`drizzle-orm` を追加。`src/schemas/**` 用に `void/*`・`drizzle-orm` を禁じる override を追加。 |
| C3-08 | Low | 「ログは `log()` だけ」（CLAUDE.md）が機械的に強制されていない。`middleware/**`・`routes/**`・`crons/**`・`durable-objects/**`・`src/server/**` は `no-console: off`。 | `oxlint.config.ts:21-25` | その override を `files: ['src/server/log.ts']` だけにする（現状 `console.*` を使っているのは `log.ts` だけなので変更は 1 行）。 |
| C3-09 | Low | deployment.md の矛盾: §6 は「旧実装は Worker `tms-web-service` と D1 `tms` に配備されていた」前提のカットオーバー手順、§9 は「旧実装は一度も配備されていない」として D1 を新規作成。§9 の残り手順は「スモーク → `/setup`」の順だが、§5 のスモークは管理者でのログイン 200 を要求する（管理者はセットアップ後にしかいない）。 | `docs/deployment.md:93-100`（§6）、`:164-182`（§9）、`:77-87`（§5） | 実際の状態（旧配備なし）に合わせて §6 を「該当なし / 将来の移行時のみ」に縮め、§9 を C3-01 の順序に直す。スモークは誤パスワードで 401（C2-08）を基本にする。 |
| C3-10 | Low | CI / デプロイの action がメジャータグ参照（SHA 固定でない）。デプロイジョブは本番 API トークンを持つので、サプライチェーンの影響が大きい。`upload-artifact@v4` だけ古いメジャー。 | `.github/workflows/ci.yml:22-23,42`、`deploy.yml:26-27` | 少なくとも `deploy.yml` の action をコミット SHA で固定（コメントにタグ）。Dependabot（`github-actions`）で更新。 |
| C3-11 | Info | CI は GitHub 上で未実行。`npx playwright install --with-deps` の所要、回帰スイートの `.void/local-d1.json` 復元、`run.sh` がポート 5173 を使うことなど、ランナー上でしか分からない点が残る。 | results §6 | 初回 PR で実行し、所要時間と結果を results に追記。 |
| C3-12 | Info | C2-01 の DB テストに対照の **committed** セッション（`expires_at` が古い）が無い。`status = 'expired'` の条件が将来ゆるめられても検出できない。 | `tests/db/maintenance.test.ts:266-336` | 同じテストに「古い `expires_at` の committed セッション + 観測 1 件（最新）」を加え、残ることを確認する。 |
| C3-13 | Info | Docker の非 root 化は uid 1000 固定。Linux でホストの uid が 1000 以外だと、バインドマウントしたチェックアウトへの書き込みは EACCES になる（dev サーバの書き込み先はボリュームなので通常は無害）。 | `Dockerfile:14-17` | 必要になったら `build.args` で `UID` を渡す。今は README に一行注記で十分。 |

継続中の既知事項（サイクル 2 からの持ち越し）: C1-09（深い相対 import、45 ファイル）、C1-14（毎時 11× `COUNT(*)`）、C1-15 残り
（モバイルのフィルタ）、C2-09（UI spec の `waitForTimeout` 27）、C2-10（API ガードの引数形）。

### B.3 サイクル 3 の計画

重要度 H/M/L、コスト S（半日未満）/ M（0.5〜2 日）。

| 優先 | 項目 | 指摘 | 重要度 | 測れる効果 | コスト | リスク | 判断 |
|---|---|---|---|---|---|---|---|
| 1 | セットアップの先取り防止（`SETUP_TOKEN` fail-closed、または初回は非公開で配備）と手順書の順序修正 | C3-01、SEC-10、C3-09 | **H** | `SETUP_TOKEN` 無し・誤りの setup が 403（API とページ、回帰 + probe に 1 件ずつ）。手順書が「秘密 → デプロイ → セットアップ → スモーク」 | S | 低（既存の 403 を使う。回帰スイートの global setup にトークンを渡す変更が要る） | **今やる（main マージ前）** |
| 2 | デプロイを CI 成功後・main 限定にし、Environment とスモークを付ける | C3-02、C2-08 | **H** | CI が赤のコミットでは deploy が skip。別ブランチの手動実行は skip。デプロイ後に health 200 と誤パスワード 401 を確認する手順が走る | S | 低 | **今やる（main マージ前）** |
| 3 | `errorFields` で Drizzle の params を捨てる | C3-03 | M | params にメールを含むエラーの出力にメールが含まれない（単体テスト）。既存のログ形状は不変 | S | 低 | **今やる** |
| 4 | `auth_failure` のメールを擬似化、IP を丸める、保持期間を文書化 | C3-04 | M | `auth_failure` 行に生メール・完全 IP が 0（DB テスト）。同一メールの失敗は同じ値で相関できる | S | 低（運用の調査手順を operations.md で更新） | **今やる** |
| 5 | import 境界の穴を塞ぐ（`*.server` 値 import、`@schema`、`drizzle-orm`、`src/schemas/**`）と `no-console` の強制 | C3-07、C3-08 | M | 一時違反で `npm run lint` が落ちる行が 6/6（現状 3/6）。`console.*` を `log.ts` 以外に書くと lint エラー | S | 低 | **今やる** |
| 6 | CI の初回実行を確認し results に記録、action の SHA 固定と Dependabot | C3-11、C3-10 | M | PR 上で全ステップ緑、所要時間を記録。`deploy.yml` の `uses:` が全て SHA | S | 低 | **今やる** |
| 7 | `request_id` の検証、C2-01 テストに committed の対照 | C3-05、C3-12 | L | 不正な `cf-ray` で UUID になる単体テスト。対照付きテストが旧条件の緩和で落ちる | S | 低 | **今やる**（小さいのでまとめる） |
| 8 | deployment.md §6 の整理 | C3-09 | L | §6 と §9 の前提が一致 | S | 低 | 優先 1 と同じコミット |
| 9 | 毎時のテーブル件数を日次に | C1-14 | L | cron の COUNT 手順の読み取り行 −96 % | S | 低 | 保留（配備後に実測してから） |
| 10 | `src/` パスエイリアスの一括置換 | C1-09 | L | 最大 import 深さ 7 → 0 | M | 差分が大きい | 保留（並行ブランチが無いとき） |
| 11 | UI spec の `waitForTimeout` 置換 | C2-09 | L | 27 → 0 | M | 低 | 保留（spec を触るとき）。CI でフレークが出たら前倒し |
| 12 | API ガードを capability 受け取りに統一 | C2-10 | L | 22 箇所が capability を読む | S | 低 | 保留（任意） |
| 13 | Docker の UID をビルド引数に | C3-13 | L | uid ≠ 1000 のホストで書き込み可 | S | 低 | 保留（要望が出たら） |
| 14 | `account_id` の扱いの判断 | C3-06 | L | 判断を deployment.md に 1 行 | S | 低 | リポジトリ公開を決めるとき |

過剰設計として退けるもの:

- **R-13** ログのマスキング用ライブラリや、fields を走査して PII を推測で消す汎用サニタイザ: 呼び出しは 6 箇所しか無く、漏れ口は `errorFields` と `auth_failure` の 2 つに特定できている（優先 3・4）。
- **R-14** セットアップ用の招待リンク・メール確認フロー: 単一組織・一度きりの操作に対して、Worker secret 1 つ（優先 1）で足りる。
- **R-15** ステージング環境を常設する多段デプロイパイプライン: 現時点で本番は空の D1 で利用者もいない。CI 成功後・main 限定 + スモーク（優先 2）で十分。利用者が付いた時点で再検討。
- **R-16** Docker 内でホスト uid に合わせて実行時に `usermod` するエントリポイント: 開発用イメージで、通常の uid 1000 環境では不要（C3-13 は保留）。
- R-01..R-12（サイクル 1・2）は引き続き有効。
