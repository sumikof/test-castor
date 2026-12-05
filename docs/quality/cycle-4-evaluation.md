# 改善サイクル 4 — サイクル 3 の独立レビューと再評価

- 評価対象: `409541c..031240c`（サイクル 3 の 8 コミット。7 件の修正と results の記録）。評価者: 独立レビュア（コードを書いていない）。
- 日付 2026-12-05、Node 24.22.3、Void 1.13.1。計画は `docs/quality/cycle-3-evaluation.md` §B.3、主張は `docs/quality/cycle-3-results.md`。
- レビュアが自分で再実行したもの: `npm run check` exit 0（oxlint → knip → oxfmt --check → tsc → 27 files / **314/314**、20.4 s wall）。
  リポジトリ外のスクラッチ（`git archive HEAD` を展開し、`node_modules` はシンボリックリンク）に一時的な違反ファイルを置いて `oxlint` を実行し、
  境界ルールと `no-console` を確認した。
- **実行していないもの**: `tests/regression/run.sh`（api/ui）、`tests/security/probe.sh`、`docker compose`、`npm run build`。
  dev サーバは 1 チェックアウトに 1 つまでで、Team Leader が同時に回しているため。これらの数値は results の自己申告のまま（A.4 で「未再測」と明記）。
  GitHub Actions（CI・Deploy）と Cloudflare 上の挙動も、このセッションからは確認できない。
- 作業ツリーへの変更はこのファイルだけ。

## Part A — サイクル 3 のレビュー

### A.1 判定: **受理（accepted）**

サイクル 3 の受理条件 3 件（C3-01 セットアップの先取り防止、C3-02 デプロイを CI 成功後・main 限定に、C3-03 Drizzle のバインド値をログに出さない）は
すべて満たした。計画の優先 4〜8 も実装済み。テスト・lint・型検査は弱められていない（A.3）。
見つかった問題は文書の食い違い 2 件（Low）と小さな改善余地（Info）だけで、どれもマージや初回デプロイを止める理由にはならない。
**システム全体を見て、Critical / High の問題は残っていない**（B.2 の末尾）。

### A.2 計画項目ごとの判定

| # | 項目 | 実装 | レビュアの再確認 | 判定 |
|---|---|---|---|---|
| 1 | C3-01 `SETUP_TOKEN` | `src/server/config.ts:138-152`、`src/server/setup.ts:31-51`、`routes/api/v1/setup.ts:16-25`、`pages/setup.server.ts:31-51` | **API**: 組織 0 件のときは本文検証の前にトークンを判定し、無い・不一致・サーバ側未設定はすべて既存コードの 403 `FORBIDDEN`。新しいエラーコードは無い（ADR-0007 を守っている）。**ページ**: アクションは `isSetupComplete()` → トークン判定 → 他の欄の検証 → エラーがあれば `form.fail()`（`never` を返す例外）なので、トークンが誤っていれば `setupOrganization` には届かない。トークンは `values` に入らず、再表示もされない（`setup.server.ts:36-40`）。**fail-closed**: `getSetupToken()` は未設定・空白・trim 後 32 バイト未満で `null`、`verifySetupToken` はそのとき `not_configured` を返し、どちらの入口も拒否する。開発用のフォールバックは無い。**定数時間**: 両方を SHA-256 にしてから `constantTimeEqual`（`src/server/auth/encoding.ts:59-68`）で比べるので、長さも漏れない。**ログ・エコー**: トークンをログに出す経路は無い（`log(` の呼び出し 6 箇所を grep で確認。ヘッダ・本文を出すものは無い）。**ほかの経路**: `setupOrganization` を呼ぶのはこの 2 つの入口だけ（grep）。`middleware/05.setup-redirect.ts` は GET/HEAD の 302 だけで、何も書き込まない。ローダーにも副作用は無い。組織 0 件の間は利用者も API トークンも無いので、認証付きの経路から組織を作ることはできない。**競合**: 正しいトークンで同時に送っても、条件付き INSERT（`WHERE NOT EXISTS`）+ `PREVIOUS_STATEMENT_CHANGED` を 1 つのバッチで実行するので、組織は 1 つしかできない（`tests/db/setup-once.test.ts` が 4 並列で確認）。**文書**: `apis/setup.md`・`api-reference.md`・ADR-0012・S-01・feature-mapping SC-30/AC-203 は実装と合っている。食い違いは 422 と 409 の順序の記述 1 点だけ（C4-02）。 | **受理** |
| 2 | C3-02 デプロイワークフロー | `.github/workflows/deploy.yml` | **起動条件**: `workflow_run` は既定ブランチにあるワークフロー定義で動くので、PR が `deploy.yml` を書き換えても効かない。job の `if` は `conclusion == success`・`event == push`・`head_branch == main`・`head_repository.full_name == github.repository` をすべて要求する。フォークの PR（`main` という名前のブランチでも）は `event == pull_request` なので動かない。push イベントはリポジトリへの書き込み権を持つ者にしか起こせない。`workflow_dispatch` は `github.ref == refs/heads/main` のときだけ。**先頭コミットの確認**: `git/ref/heads/main` と `DEPLOY_SHA` を比べ、違えば notice を出してスキップする（後から完了した古い CI が古いコミットを出すことはない）。そのうえで `ci.yml` の push・success の実行が `head_sha` に存在することを確かめる。CI の push トリガは `main` だけなので、同じ SHA が別ブランチで成功していても誤って通ることはない。確認の後にさらに main が進むと一瞬の TOCTOU が残るが、`concurrency: deploy-production`（進行中のものはキャンセルしない）で新しいコミットのデプロイが後から必ず走るので、最終的な状態は main の先頭になる。**権限**: `contents: read`・`actions: read` だけ。checkout は `persist-credentials: false`。`CLOUDFLARE_*` は `void deploy` の手順の env にだけ渡され、`npm ci`・`npm run check` からは見えない。checkout するのは main の先頭（信頼できるコード）だけなので、公開リポジトリでも PR のコードが secret のある文脈で動くことはない。`--debug` は付けていない。action はすべて SHA 固定。**スモーク**（`scripts/smoke.sh`）: health 200（60 秒まで再試行）・ヘッダ 4 種（HSTS・CSP は `middleware/01.security.ts:38-48` が dev 以外で付ける）・クロスオリジンの login が 403。終了コードは失敗数。管理者も secret も要らないので、鍵の設定前の初回デプロイでも通る（ロジックは正しい）。**未検証**: GitHub 上では一度も実行されていない。actionlint も未実行（C4-06）。 | **受理** |
| 3 | C3-03 `errorFields` | `src/server/log.ts:47-113` | `query`（文字列）と `params` を持つエラーは構造で判定し、message・stack の先頭行・cause のどこにも `params:` 以降が出ない。stack は `at` で始まるフレーム行だけを残し、先頭行は整形後の message で作り直す。cause は 1 段だけ（それより深いものは捨てる）、cause が DrizzleQueryError でも同じ処理を通る。D1 自身のエラー文（`UNIQUE constraint failed: <列>` など）はバインド値を含まない。`token_last_used_update_failed` も `errorFields` に変わった。**残り**: (a) GET ローダーの例外は Void が自分で `console.error` に出すので、この整形を通らない（results と architecture §4.7 に書いてある）。(b) `rate_limiter_unavailable` は `error.message` をそのまま出す（`src/server/rate-limit.ts:38`）。DO の RPC エラーにバインド値は入らないので実害は無いが、整形の方針とは揃っていない（C4-04）。 | **受理** |
| 4 | C3-04 `auth_failure` | `src/server/auth/login.ts:14-30,58-63`、`src/domain/ip.ts` | **鍵の導出**: `subkey = hex(HMAC(有効な署名 secret, 'tms:log-email-pseudonym:v1'))`、`email_hash = HMAC(subkey, lower(trim(email)))` の先頭 64 ビット。ラベルでドメインを分けているので、ログの値から Cookie の署名を作ったり、署名鍵を復元したりすることはできない。署名鍵を持たない者は、推測したメールと照合できない。`login()` は先頭で `getSigningKeys()` を呼ぶ（:50）ので、鍵が無いときは `?? ''`（:26）まで来ない。64 ビットは相関には十分で、衝突しても困らない。**漏えい**: メール欄にパスワードを入れても、出るのは HMAC だけ。IP は /24・/48 に丸め、形式が不正なら `invalid` になるので、任意のヘッダ値がそのまま出ることもない。operations.md §7.1 の調査用スニペットは DB テストの期待値（`f9c7b5d48cebb0bc`）と同じ計算をしている。署名鍵を漏らした場合はこの擬似 ID も破れるが、そのときは Cookie の偽造のほうがはるかに重大なので、鍵を分けなくてよい。 | **受理** |
| 5 | C3-07 / C3-08 lint | `oxlint.config.ts:4-98` | スクラッチで違反を置いて確認した。`pages/zz.tsx` の `./login.server`（値）・`@schema`・`drizzle-orm`・`void/env`・`zod/v4` は **error**。`src/ui/components/zz.tsx` の `../../server/auth/guards`・`../../server/config.ts` も error。`src/server/zz.ts`・`crons/zz.ts` の `console.*` は `no-console` の error。`no-console: off` は `src/server/log.ts` だけで、ルールは**狭くなっただけ**。`src/domain/**` には以前のクライアント規則がそのまま残り、Void の禁止が加わった。**検出されないもの**: クライアントコードからの相対 import `../db/schema`（`@schema` の別名でなく実パス）。今そう書いているファイルは無い（C4-05、Info）。 | **受理** |
| 6 | C3-10 SHA 固定・Dependabot | `ci.yml`、`deploy.yml`、`.github/dependabot.yml` | `uses:` は 5/5 が 40 桁の SHA で、版はコメントに書いてある。CI の checkout にも `persist-credentials: false` が付いた。Dependabot は actions・npm（ルートと `tests/regression`）を更新する。Dependabot の PR も CI を通らないとマージできないので、デプロイ前のゲートは変わらない。 | **受理** |
| 7 | C3-05 / C3-12 | `src/server/log.ts:17-27`、`tests/db/maintenance.test.ts` | `cf-ray` が `^[0-9A-Za-z-]{1,128}$` に合わなければ乱数 UUID を使う。C2-01 のテストに、古い `expires_at` の committed セッションと保持期間内の観測が対照として加わり、残ることを確認している。 | **受理** |
| 8 | C3-09 deployment.md | `docs/deployment.md` §3.1・§5・§6・§9・§10 | §6 の冒頭に「該当なし」と書かれ、§9 と前提が揃った。§9 の手順は「デプロイ → secret → セットアップ → スモーク」の順。初回は Worker が無いので secret より先にデプロイが必要、という理由も書いてある。fail-closed なので順序を間違えても先取りは起きない。**残り**: §9 の手順 1 と §10 で secret の置き場所が食い違っている（C4-01）。 | **受理**（C4-01 は文書修正） |

### A.3 弱められたものの点検

- **テスト**: 削除されたテストは無い（24 files / 298 から 27 files / 314、+16）。既存のアサーションを変えたのは 2 箇所。
  `auth-session.test.ts` は `email`/`ip` の期待値を `email_hash`/`ip_prefix` に置き換え、さらに「生のメール・ローカル部・パスワード・完全な IP が行に無い」ことを加えた（**より厳しい**）。
  `maintenance.test.ts` は期待する残存集合に対照の `committed-old` を足した（**より厳しい**）。回帰の `global-setup.ts` は、正しいトークンでセットアップする前に
  「無い・誤り」の 2 要求を送るようになった。201 のあとに 409 を許す処理は以前と同じで、拒否の結果は `setup.test.ts` が 403 であることを確かめる。
  skip するのは、トークンが未設定のとき（旧実装）と、最初の要求がすでに 409（セットアップ済みの対象）のときだけで、201（乗っ取り）なら失敗する。
- **lint**: `no-console` の除外は 5 ディレクトリから 1 ファイルに縮んだ。`no-restricted-imports` は対象と禁止パスを足しただけ。
  `knip.json`・`tsconfig.json`・`vitest.config.ts`・`.oxfmtrc.json` はこのサイクルで変わっていない。
- **probe**: 3 件増え（SEC-10）、既存の判定は変わっていない。

### A.4 results の主張の検証

| 主張 | 結果 |
|---|---|
| `npm run check` exit 0、27 files / 314/314 | **正しい**（再実行。所要は 20.4 s、results では 16.4 s） |
| 組織 0 件でトークン無し・誤りの setup は 403、組織は作られない | **正しい**（コードを読んで確認。ページは 200 で再描画、API は 403） |
| `SETUP_TOKEN` 未設定・32 バイト未満なら常に拒否 | **正しい**（`config.ts:146-152`。dev も同じ） |
| 比較は定数時間で長さに依存しない | **正しい**（SHA-256 + `constantTimeEqual`） |
| デプロイは CI が main への push で success のときだけ、フォークでは動かない | **正しい**（A.2 #2） |
| `DrizzleQueryError` のバインド値がログに出ない | **正しい**（GET ローダーで Void が出すログは対象外、と results 自身が書いている） |
| `auth_failure` に生のメール・完全な IP は出ない | **正しい** |
| lint: pages の値 import 6/6、`src/schemas` 5/5、`console.*` は error | **正しい**（スクラッチで再現。相対パスの `db/schema` だけ穴: C4-05） |
| `uses:` 5/5 が SHA | **正しい** |
| 回帰 API 186、UI 52、probe 30/30、旧コードでは新しい拒否テストが失敗する | **未再測**（実行禁止の条件下） |
| GitHub Actions・Cloudflare 上では未実行 | **正しい**（正直に書いてある） |

## Part B — サイクル 4 の再評価

### B.1 スコア

| # | 観点 | C3 | C4 | 根拠 |
|---|---|---|---|---|
| 1 | アーキテクチャと Void の使い方 | 4 | **4** | 変わらず。設定の読み取り（`getSetupToken`）は `config.ts` に、照合は `src/server` にまとまり、層の規則どおり。C1-09・C2-10 は継続。 |
| 2 | デッドコード / 重複 | 5 | **5** | knip 0。`hmacSha256` は `encoding.ts` に移して共有した（重複していない）。 |
| 3 | コード品質 | 4 | **5** | import 境界と `console` の規約が lint で強制されるようになった。残る穴は相対パスの `db/schema` だけ（Info）。 |
| 4 | 性能 | 5 | **5** | 変わらず。setup の入口で組織の有無を 1 回余分に読むが、セットアップ前だけの話。 |
| 5 | セキュリティ（残存） | 3 | **5** | SEC-10 は構造的に閉じ（fail-closed）、デプロイは全ゲートを通った main の先頭だけになり、エラーログとログイン失敗ログから PII が消えた。残るのは Info だけ（SEC-11、Void 自身のローダーログ）。 |
| 6 | UI/UX とアクセシビリティ | 4 | **4** | トークン欄は既存の `TextField` パターンに沿っている（ヒント・エラーの testid あり）。C1-15 の残りは継続。 |
| 7 | DX と文書 | 4 | **4** | 文書はよく追随している。ただし C4-01・C4-02・C4-03 の食い違いがあり、CI は GitHub 上で未実行。 |
| 8 | 運用コスト | 5 | **5** | 変わらず。ログの保持期間と、調査の手順が書かれた。 |
| 9 | テスト品質 | 4 | **4** | 拒否経路を黒箱（API・UI・probe）と DB の両方で固定した。CI の実行実績が無いことと、`waitForTimeout` 27 が残っていることで 5 にはしない。 |

### B.2 新しい指摘

| ID | 重大度 | 指摘 | 根拠 | 推奨 |
|---|---|---|---|---|
| C4-01 | Low | 文書の食い違い: §9 の手順 1 は「GitHub **リポジトリ**の secret に `CLOUDFLARE_API_TOKEN` を登録」と言い、§10 は「**Environment** secret に置き、リポジトリ secret は削除する（他のブランチのワークフローから読めないように）」と言う。§9 のとおりにすると、書き込み権を持つ者が別ブランチに置いたワークフローから本番トークンを読める状態になる（フォークの PR からは読めない）。 | `docs/deployment.md:207` と `:236-237` | §9 の手順 1 を「§10 の Environment `production` を作り、その Environment secret に登録する」に直す。 |
| C4-02 | Low | API 文書の順序の記述が実装と違う: 「422 はトークンが正しいときのみ」「組織があればヘッダの有無に関係なく 409」とあるが、実装はセットアップ後にトークンを見ずに本文を検証するので、不正な本文には（トークンが無くても）**422** を返す。409 になるのは本文が正しいときだけ。deployment.md §5 自身は「後は 422」と正しく書いている。 | `docs/apis/setup.md:34,102-103`、`docs/adr/0012-setup-token.md:18`、`routes/api/v1/setup.ts:17-26`、`docs/deployment.md:107` | `apis/setup.md` を「組織 0 件: トークン判定 → 本文検証（422）→ 201。組織あり: 本文検証（422）→ 409」と書き直す。ADR は「トークンを見ない」と言い換えれば足りる（挙動は変えない）。 |
| C4-03 | Info | CLAUDE.md が `SETUP_TOKEN` に触れていない。コマンド表は「`npm run dev`（要 `.env` の `SESSION_SIGNING_KEYS`）」だけで、`/setup` を通すには `.env` の `SETUP_TOKEN` も要る。注意点の「optional 宣言」の項も `SESSION_SIGNING_KEYS` しか挙げていない。README・development.md は正しい。 | `CLAUDE.md:60,74` | 表に `SETUP_TOKEN` を足し、注意点を「`SESSION_SIGNING_KEYS`・`SETUP_TOKEN` は optional 宣言（fail-closed は `config.ts`）」にする。 |
| C4-04 | Info | `rate_limiter_unavailable` は `error.message` をそのまま出し、`errorFields`（長さの上限・Drizzle の除去）を通らない。DO の RPC エラーにメールやバインド値は入らないので漏えいは無いが、C3-03 の方針と揃っていない。 | `src/server/rate-limit.ts:38` | `error: errorFields(error)` に揃える（1 行。ログの形は `string` から `{name,message,stack}` に変わるので、operations.md の例があれば合わせる）。 |
| C4-05 | Info | クライアントコードから Drizzle スキーマを相対パス（`../db/schema`）で値 import しても lint は通る。禁止しているのは別名 `@schema` だけ。今そう書いているファイルは無い。 | `oxlint.config.ts:5-18`（スクラッチの `pages/zz.tsx` で確認） | `CLIENT_PATTERNS` の group に `'**/db/schema'` を足す。任意。 |
| C4-06 | Info | CI・Deploy は GitHub 上で一度も実行されていない（C3-11 の持ち越し）。Environment `production` を先に作らずに初回が走ると、保護なしの Environment が自動で作られる（§10 に書いてある）。 | results「実行していないもの」、`docs/deployment.md:232` | 初回の PR で CI を流し、main へのマージ後の Deploy（Cloudflare のトークンが直るまでは認証で失敗するのが正常）とあわせて、所要時間と結果を results に追記する。 |
| C4-07 | Info | `SETUP_TOKEN` はバイト長しか検査しない。運用者が覚えやすい 32 文字の文を設定すると、セットアップ前の短い期間に限って推測の余地が残る。入口にレート制限も無い。文書（README・deployment §3.1・ADR）はどれも `openssl rand -base64 32` を指示しており、有効なのは組織ができるまでの間だけ。 | `src/server/config.ts:146-152` | 対応しない（文書の指示で足りる。エントロピーの推定やレート制限の追加は過剰。R-17）。 |

**既知の Info（持ち越し、対応不要の判断を維持）**: SEC-11（`api_unhandled_error` の `path` と `rate_limiter_unavailable` の `path` に `/sync/<syn_…>/` が載る。
chunk・commit には同じプロジェクトの API トークンも要るので、受け入れ済みのリスク）。GET ローダーの例外を Void 自身が生のまま `console.error` に出す件（C3-03 の残り。Void の外からは塞げない）。

**残存 Critical / High: なし。** 確認した範囲: 認証（Cookie 署名・Bearer の一本化・Origin 検査）、初期セットアップ（C3-01）、デプロイの供給網（C3-02・C3-10）、
ログの PII（C3-03・C3-04）、テナント境界（サイクル 1・2 の評価から変更なし）。Medium もなし。

### B.3 文書と実装の最終整合確認（README・CLAUDE.md・architecture・deployment・development・ADR・feature-mapping）

| 文書 | 結果 |
|---|---|
| README.md | 環境変数表（`SETUP_TOKEN`、:97）、Docker・ホストの手順（:39-52）、デプロイ（:113-122）、curl 例（:133-135）が実装と合っている。 |
| CLAUDE.md | C4-03（`SETUP_TOKEN` が書かれていない）。そのほかのコマンド・規約・ログの方針は実装と合っている。「ログは `log()` だけ」は lint で強制されるようになったので、文書のほうが控えめなだけで矛盾ではない。 |
| docs/architecture.md | §3（:86-91）の lint の記述、§4.5 の `getSetupToken`、§4.7 のログ（`email_hash`・`ip_prefix`・`errorFields`・`request_id` の検証）が実装と合っている。 |
| docs/deployment.md | C4-01（:207 と :236-237）。§5 のコメント（:107「後は 422」）は実装と合っている。§3 のチェックリスト :54「ログイン（§5 のスモーク）が 200」は、§5 の手動確認の最後の行のこと（`smoke.sh` はログインしない）。読み違えやすいが矛盾ではない。 |
| docs/development.md | §3.1 の表（:77）、`.env` の例（:89-96）、preview:local（:111）、トラブルシュート（:293）が実装と合っている。 |
| ADR-0012 / ADR README | 決定は実装と合っている。:18 の「トークンの有無に関係なく同じ応答」は C4-02 と同じ不正確さ。README の索引（:19）に載っている。 |
| docs/apis/setup.md・api-reference.md | C4-02。403 の 2 つの message の文言はコードと一字一句同じ。 |
| feature-mapping SC-30・AC-009・AC-136・AC-203・R21・R22 | 実装・テストと合っている（R22 が R21 より前に並んでいるのは見た目だけ）。 |
| security-assessment SEC-10 | Remediated の記述と、ガードしているテストの一覧が実体と合っている。 |
| operations.md §7.1 | 擬似 ID の計算式がコード・DB テストと同じ。 |

### B.4 サイクル 4 の計画

重要度 H/M/L、コスト S（半日未満）/ M（0.5〜2 日）。**Critical/High/Medium は無いので、大きなサイクルは要らない。** 文書の修正 1 コミットと、初回の CI 実行の確認で十分。

| 優先 | 項目 | 指摘 | 重要度 | 測れる効果 | コスト | リスク | 判断 |
|---|---|---|---|---|---|---|---|
| 1 | deployment.md §9 の手順 1 を Environment secret にする。apis/setup.md・ADR-0012 の 422 と 409 の順序を直す。CLAUDE.md に `SETUP_TOKEN` を足す | C4-01、C4-02、C4-03 | L | 挙げた 6 行の食い違いが 0 | S | なし（文書だけ） | **今やる（1 コミット）** |
| 2 | CI の初回実行と Deploy の初回結果を results に記録する | C4-06、C3-11 | L | PR 上で全ステップ緑。所要時間を記録 | S | 低 | **今やる**（main へマージするとき） |
| 3 | `rate_limiter_unavailable` を `errorFields` に揃える | C4-04 | L | ログの形が他のエラーと同じになる | S | 低 | 任意（rate-limit.ts を触るとき） |
| 4 | lint に `**/db/schema` を足す | C4-05 | L | 相対 import の違反も検出される | S | 低 | 任意 |
| — | C1-09、C1-14、C1-15 残り、C2-09、C2-10、C3-06、C3-13 | — | L | — | — | — | 保留のまま（理由はサイクル 3 と同じ） |

過剰設計として退けるもの:

- **R-17** `SETUP_TOKEN` のエントロピー推定、setup 入口へのレート制限や試行回数の上限: 有効なのは組織 0 件の短い間だけで、文書は乱数の生成を指示している。fail-closed で十分。
- **R-18** 署名鍵とは別の、ログの擬似 ID 専用の secret: ラベルによるドメイン分離で鍵の再利用の問題は無い。運用する secret を増やすと、調査手順とローテーションが複雑になるだけ。
- **R-19** デプロイの前にもう一度回帰スイートを流す、またはステージングへ二段でデプロイする: CI の全ゲートを通った main の先頭だけを出していることを、API で確かめている。R-15 と同じ判断。
- **R-20** actionlint・zizmor などを CI に常設する: ワークフローは 2 本・計 150 行で、権限・トリガ・secret の扱いはこのレビューで確認した。ワークフローを大きく変えるときに一度流せば足りる。
- R-01..R-16（サイクル 1〜3）は引き続き有効。
