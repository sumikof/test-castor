# 改善サイクル 3: 実測結果（計画の優先 1〜8）

対象: `docs/quality/cycle-3-evaluation.md` §B.3 の優先 1〜8（C3-01, C3-02, C3-03, C3-04, C3-05, C3-07, C3-08, C3-09, C3-10, C3-12）。
起点: `409541c`（PR #1 のマージ = origin/main）。測定日 2026-12-05、Node 24.22.3、Void 1.13.1、ローカル workerd + ローカル D1。
Docker・Cloudflare・GitHub Actions はこのサイクルでは実行していない（下の「実行していないもの」）。

| # | 項目 | コミット |
|---|---|---|
| 1 | C3-01 セットアップ先取り防止（`SETUP_TOKEN`）、C3-09 deployment.md §6・§9 | `2273f29` |
| 2 | C3-02 デプロイを CI 成功後・main 限定、Environment `production`、スモーク | `c3775af` |
| 3 | C3-03 `errorFields` が Drizzle のバインド値を出さない | `1777d9e` |
| 4 | C3-04 `auth_failure` のメール擬似化・IP 丸め、ログ保持期間 | `04be113` |
| 5 | C3-07 / C3-08 import 境界の穴と `no-console` | `3a2dda1` |
| 6 | C3-10 action の SHA 固定と Dependabot | `5e3d643` |
| 7 | C3-05 `request_id` の検証、C3-12 C2-01 テストの committed 対照 | `0c90a75` |

## 前後比較

| 指標 | 前（`409541c`） | 後 |
|---|---|---|
| 組織 0 件で `X-Setup-Token` 無しの `POST /api/v1/setup` | **201**（誰でも管理者になれる） | **403 `FORBIDDEN`**、組織は作られない（回帰 API・probe） |
| 同、誤ったトークン | 201 | 403（API）／`setup-token-error` 付き 200 再描画で組織なし（UI・probe） |
| サーバに `SETUP_TOKEN` が無いとき | — | セットアップは常に拒否（fail-closed。DB テスト） |
| 新しい回帰テストを旧コードで実行 | — | `api/setup.test.ts` の拒否 2 件が **失敗**（201 が返る）。新コードでは 7/7 |
| デプロイの起動条件 | `workflow_dispatch`（任意ブランチ可）、`npm run check` だけ | CI（check・build・回帰 API/UI・probe）が **main への push で success** の後、または main からの手動実行（CI 成功済みのコミットのみ） |
| デプロイ後の確認 | なし | `scripts/smoke.sh`（health 200・ヘッダ 4 種・Origin 検査 403） |
| `DrizzleQueryError` を `errorFields` に通した出力に含まれるバインド値 | メール・ハッシュを含む | **0**（単体テストと実 D1 の UNIQUE 違反で確認） |
| `auth_failure` の行 | 生のメール・完全な IP | `email_hash`（16 hex）・`ip_prefix`（/24・/48）。生の値 0 |
| 一時違反ファイルで lint が検出する行（pages の 6 行） | 3/6（評価 A.2） | **6/6**（型 import は通る）。`src/schemas` 5/5、`src/domain` 3/3 |
| `console.*` を `log.ts` 以外に書く | lint 通過 | **lint エラー**（`src/server`・`middleware` で確認） |
| ワークフローの `uses:` が SHA 固定 | 0/5 | **5/5**（版はコメント） |
| 不正な `cf-ray`（129 文字・空白・引用符など） | そのまま `request_id` | 乱数 UUID |
| C2-01 テストの対照 | committed セッション無し | 古い `expires_at` の committed セッション + 観測 1 件。条件を緩めると失敗（確認済み） |
| 単体 + DB テスト | 24 files / 298 | **27 files / 314** |
| 回帰 API / UI / probe | 183 / 51 / 27（cycle 2 の自己申告） | **186 / 52 / 30** |

## 項目ごとの証拠

### 1. C3-01 セットアップの先取り防止（ADR-0012、SC-30）
- `env.ts` に `SETUP_TOKEN`（optional 宣言。Void 1.13 の不具合のため）。`src/server/config.ts` `getSetupToken()` は未設定・空白・32 バイト未満を `null`
  （= 拒否）にする。`src/server/setup.ts` `verifySetupToken()` は両方を SHA-256 にして `constantTimeEqual` で比較（長さ非依存）、前後の空白は無視。
- API（`routes/api/v1/setup.ts`）: 組織 0 件のときだけトークンを判定し、無い・誤り・未設定は既存コードの 403 `FORBIDDEN`（新コードは足していない）。
  判定は本文検証の前。組織があるときは従来どおり（本文検証 → 409）。ページ（`pages/setup.*`）: 欄 `setup_token`（`data-testid="setup-token"`、
  `setup-token-hint`、`setup-token-error`）。不一致などはフィールドエラーで 200 再描画、値は再表示しない。
- **dev / Docker / 回帰での供給方法**: 開発用のフォールバックは作らず、どのビルドでも必須にした（dev だけ不要にすると回帰スイートで拒否経路を検証できない）。
  `compose.yaml` の既定値 `dev-only-setup-token-not-for-production`、`tests/regression/run.sh`（サーバに `SETUP_TOKEN`、テストに `TMS_SETUP_TOKEN`）、
  `tests/security/probe.sh`、`scripts/preview-local.sh`（未設定なら使い捨てを生成して表示）。ホストの `npm run dev` は `.env` に書く（README）。
  `.env` に `SESSION_SIGNING_KEYS` と `SETUP_TOKEN` を書いた状態で `vite dev` が起動し、トークン無し 403・正しいトークン 201 になることを手で確認した。
- 既存の回帰テストは弱めていない。追加・変更: global setup が新しいインスタンスにまずトークン無し・誤りで送り（403 を期待）、続けて正しいトークンで 201。
  `setup.test.ts` +3（拒否 2 件、セットアップ後は正しいトークンでも 409）。UI `00-setup.spec.ts`: 要素一覧に `setup-token`、JS 無効の検証テストで
  `setup-token-error`、新テスト「誤ったトークンでは組織が作られない」（その後 `/` が `/setup` へ 302 のまま）。probe +3（API 無し・誤り 403、ページ誤り 200 で未セットアップ）。
- 旧コードでの失敗確認: アプリのソース 7 ファイルだけを `git stash` して `run.sh api api/setup.test.ts` → 拒否 2 件が失敗（2 failed / 4 passed / 1 skipped）。
- 単体・DB: `tests/unit/config.test.ts`（未設定・31 バイト・空白で null、32 バイト以上、同梱のローカル用トークン 3 つが最小長を満たす）、
  `tests/db/setup-token.test.ts`（未設定なら何も通らない、完全一致だけ通る）。
- 文書: ADR-0012、feature-mapping SC-30 / AC-203（AC-009・AC-136 変更、R21・R22）、`apis/setup.md`、`api-reference.md`、`screens/auth/S-01-setup.md`
  （testid 3 つ）、README・development.md の環境変数表と手順、auth-security、architecture §4.5、security-assessment SEC-10（Remediated）、回帰 README（`TMS_SETUP_TOKEN`）。
- C3-09: deployment.md §6 の冒頭に「旧実装は一度も配備されていない。この節は仮定の既存配備向けで現時点では実行しない」と明記。
  §9 の残り手順を「デプロイ → `SESSION_SIGNING_KEYS`・`SETUP_TOKEN` の設定 → `/setup` → スモーク」の順に修正。§3.1 に `SETUP_TOKEN` の設定手順、
  §5 のスモークを管理者不要の確認（Origin 403、誤ログイン 401、セットアップ前 403）中心に変更。

### 2. C3-02 デプロイワークフロー
- `.github/workflows/deploy.yml`: `workflow_run`（CI、completed）で、`conclusion == success`・`event == push`・`head_branch == main`・同一リポジトリのときだけ
  ジョブが動く（フォークの `main` ブランチからの PR では動かない）。`workflow_dispatch` は `github.ref == refs/heads/main` のときだけ。
- 最初の手順で GitHub API により「対象コミットが今の `main` の先頭」かつ「そのコミットに CI（push）の成功した実行がある」ことを確認。先頭でなければ notice を出してスキップ
  （CI の完了順が前後しても古いコミットを後から出さない）、CI 未成功なら失敗。続いて `npm run check` → `void deploy --platform cloudflare`（`--debug` なし）→ スモーク。
- `environment: production`（url は `vars.TMS_BASE_URL`）。運用者の設定項目（main だけのデプロイブランチ、任意のレビュア、Environment secret への移動、`TMS_BASE_URL`）は deployment.md §10。
- `scripts/smoke.sh`: health 200 と `{"status":"ok"}`（60 秒まで再試行）、`x-content-type-options`・`x-frame-options`・HSTS・CSP、クロスオリジンの login が 403。
  ローカルの本番ビルド（`vite preview`）に対して 6/6 PASS、到達不能なホストでは失敗を報告することを確認。`vars.TMS_BASE_URL` 未設定なら notice でスキップ。
- **判断**: 自動デプロイを有効にした。`SETUP_TOKEN` によりセットアップは秘密を知る運用者にしかできず、署名鍵が無い間はログインが fail-closed なので、
  準備前に公開されても悪用できる状態にならない。人の確認が要るなら Environment の required reviewers で足せる。
  Cloudflare のトークンが直るまでは、main の CI 成功ごとに Deploy が認証で失敗する（安全側）。
- 未検証: ワークフローは GitHub 上で一度も実行していない。actionlint は実行していない（PyYAML での構文読み込みのみ）。

### 3. C3-03 エラーログのバインド値
- `errorFields()` は name・message（500 文字まで）・stack のフレーム（先頭行は整形後の message）・直接の cause の name と message だけを返す。
  `query` と `params` を持つエラー（Drizzle の `DrizzleQueryError`、構造で判定）は message・stack 先頭行・cause を `Failed query: <SQL>` にする。
  `token_last_used_update_failed` も `String(error)` から `errorFields` に変更。
- テスト: `tests/unit/log.test.ts` +3（合成した `DrizzleQueryError` でメール・ハッシュ・`params` が出ない／cause が DrizzleQueryError でも同様／500 文字で切る）、
  `tests/db/log-errors.test.ts`（実 D1 で `users` の UNIQUE 違反 → Drizzle の生 message にはメールが入るが、ログ行には入らず、SQL と `UNIQUE constraint failed` は残る）。
  旧 `log.ts` に戻すと 4 件とも失敗（確認済み）。
- 残り: GET ローダーの例外は Void 自身が `console.error` に生のまま出す（アプリの `errorFields` を通らない）。この経路のバインド値は防げていない（architecture §4.7 に明記）。

### 4. C3-04 `auth_failure`
- `email_hash`: 有効な署名鍵の secret から `HMAC(secret, 'tms:log-email-pseudonym:v1')` で導いた鍵による HMAC-SHA256 の先頭 16 hex（小文字化・trim 後）。
  同じアカウントの失敗は同じ値で相関でき、鍵を持たない者は推測したメールと照合できない。鍵のローテーションで値は変わる。
- `ip_prefix`: `src/domain/ip.ts` `truncateIp()`。IPv4 /24、IPv6 /48（`::` 展開あり）、IPv4-mapped は IPv4 扱い、`local` はそのまま、それ以外は `invalid`。
- テスト: `tests/unit/ip.test.ts`（4 件）、`tests/db/auth-session.test.ts` +2（生のメール・メール欄に入れたパスワード・完全な IP が行に無い、大文字・空白違いで同じ
  `email_hash`、operations.md の調査用 node スニペットと同じ値 `f9c7b5d48cebb0bc`）。既存テストのアサーションは `email`/`ip` から `email_hash`/`ip_prefix` に置換（より厳しい）。
- operations.md §7.1: 保持期間は Cloudflare の文書で Workers Free 3 日 / Paid 7 日（2026-12-01 から Observability の料金体系に移行とあるため、契約プランの実値はダッシュボードで確認）。
  `void.config.ts` に observability の設定は無く、Workers Logs が有効かは未確認【未検証】。調査手順（`email_hash` の計算）を記載。

### 5. C3-07 / C3-08 lint
- クライアント（`pages/**/*.tsx`、`src/ui/**` から `src/ui/server/**` を除く）: 追加で `**/*.server`、`@schema`、`drizzle-orm`、`drizzle-orm/*`（型 import は可）。
  `src/domain/**`: クライアントの規則 + `void`・`void/*`・`@void/*`。`src/schemas/**`: `void`・`@void/*`・`void/db`・`void/env`・`@schema`・`drizzle-orm`・サーバモジュール（zod は可）。
  `no-console` の off は `src/server/log.ts` だけ（アプリコードの `console.*` は以前から `log.ts` だけなので変更による違反 0）。
- 一時違反（コミットしていない）: `pages/zz1.tsx` の 7 行中、値 import 6 行（zod、`./login.server`、`@schema`、`drizzle-orm`、`drizzle-orm/sql`、`void/env`）が error、
  `import type { Props } from './login.server'` は通過。`src/schemas/zz2.ts` は void/db・void・@schema・drizzle-orm・`../server/log` の 5 行が error、zod は通過。
  `src/domain/zz3.ts` は `@void/react`・`void`・`@schema` が error、`import type` は通過。`src/server/zz4.ts`・`middleware/zz5.ts` の `console.*` が `no-console` error。削除後 `oxlint .` は 0 件。

### 6. C3-10 action の固定
- `git ls-remote --tags` で解決（`gh api` はこのセッションでは対象リポジトリに使えなかった）。3 つとも軽量タグ（`^{}` 行が無い）なので表示されたオブジェクトがコミット:
  `actions/checkout` `3d3c42e5aac5ba805825da76410c181273ba90b1`（v7.0.1）、`actions/setup-node` `8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce`（v7.2.0）、
  `actions/upload-artifact` `cf430e030ddbb5b0abf93d22962f4752f3646cd9`（v7.0.2。v4 から更新）。使っている入力（`ref`・`persist-credentials`・`node-version`・`cache`・
  `cache-dependency-path`・`name`・`path`・`if-no-files-found`）が固定した版の `action.yml` にあることを確認。CI の checkout に `persist-credentials: false`。
- `.github/dependabot.yml`: github-actions（週次）、npm ルート（週次、minor/patch をまとめる）、`tests/regression`（月次）。

### 7. C3-05 / C3-12
- `requestIdOf`: `cf-ray` が 1〜128 文字の `[0-9A-Za-z-]` のときだけ採用、それ以外は乱数 UUID。単体テストで 128 文字は採用、129 文字・空白・引用符・`é`・`/`・`.`・`_` は UUID。
- `tests/db/maintenance.test.ts` の C2-01 テストに、古い `expires_at` の committed セッションと保持期間内の観測 1 件を追加し、どちらも残ることを確認。
  `purgeAbandonedObservationBatch` から `s.status = 'expired' AND` を一時的に外すと、このテストともう 1 件が失敗（確認後に元に戻した）。

## 最終コードでのゲート（順に 1 つずつ実行）

| ゲート | 終了コード | 結果 |
|---|---|---|
| `npm run check` | 0 | oxlint 0、knip 0、format ok、tsc ok、27 files / **314/314**（16.4 s） |
| `npm run build` | 0 | 460 modules |
| `tests/regression/run.sh api` | 0 | 15 files / **186/186**（38 s） |
| `tests/regression/run.sh ui` | 0 | **52/52**（43 s） |
| `bash tests/security/probe.sh` | 0 | **30/30 PASS**、0 FAIL、本文サイズ検査の再試行 0 回 |

## 実行していないもの・残り

- GitHub Actions（CI・Deploy）は GitHub 上で未実行（C3-11 は未消化）。actionlint も未実行。Environment `production` と `vars.TMS_BASE_URL` は運用者の設定待ち。
- Cloudflare 上での確認（デプロイ、`void secret put SETUP_TOKEN`、本番でのスモーク、Workers Logs の有効状態と保持期間）はしていない（禁止事項）。
- Docker（`docker compose up`）は実行していない。compose の `SETUP_TOKEN` 既定値は単体テストで最小長だけ確認。
- GET ローダー例外の Void 自身のログ（C3-03 の残り）。
- 保留のまま: C1-09、C1-14、C1-15 残り、C2-09、C2-10、C3-06、C3-13（計画どおり）。
- `run-against-legacy.sh` で旧実装に回帰スイートを流す場合は `TMS_SETUP_TOKEN` を設定しないこと。UI の `setup-token` 欄は旧実装に無いので `00-setup` は旧実装では通らない（意図的な仕様変更 SC-30）。
