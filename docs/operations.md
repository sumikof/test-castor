# 運用ガイド（定期メンテナンス・D1・マイグレーション）

本番運用で知っておくべきこと: 毎時の定期メンテナンス、D1 の容量と制約、スキーマ変更の進め方、性能特性、監視。
デプロイとロールバックは [deployment.md](deployment.md)、テストの実行方法は [development.md](development.md)、構成は [architecture.md](architecture.md)。

## 1. テスト方針（要約）

- TDD を前提とする。ドメインロジック（`src/domain/**`）は純粋関数で単体テストする。
- DB を使う業務モジュール（`src/server/**`）は、Miniflare の**実 D1** に全マイグレーションを適用した上でテストする（`tests/db/`、`vi.mock('void/db')`）。
  D1 固有の制約（bind 上限、batch の原子性、OCC）は `tests/db/d1-patterns.test.ts` が実測で固定している。
- 外部契約（API・画面）は `tests/regression/` のブラックボックススイートで判定する。
- 詳細は [architecture.md §9](architecture.md#9-テスト戦略) と [development.md §4](development.md#4-品質チェックとテスト)。

## 2. 性能特性

TMS は I/O バウンドな CRUD アプリで、応答時間の大半は Worker → D1 プライマリの往復回数で決まる（アプリの CPU 時間は小さい）。
資格情報付きの要求は D1 プライマリから読む（`setSession('first-primary')`）ため、**1 要求あたりの逐次クエリ数**が実質的な性能指標になる。
実測値（ローカルの本番ビルド、要求ごとの D1 / DO 呼び出し数）は [quality/cycle-1-evaluation.md §2](quality/cycle-1-evaluation.md#2-measurements)。

### 2.1 大量同期

commit の工程 0〜7 はすべて `SYNC_COMMIT_WINDOW_LIMIT`（既定 500 行）のウィンドウで分割される（B-24 修正で工程 0〜2 もウィンドウ化）。
処理が残っている間 commit は `202 {"status":"in_progress","more":true}` を返し、衛星は同じトークンで再送する。各ウィンドウは処理済みの行を除外する述語を持つので、
再送・クラッシュ後の再開も同じ結果に収束する（[sync-protocol.md](sync-protocol.md#commit-8工程パイプライン)）。
1 chunk は 500 件・本文 10 MiB まで（[auth-security.md](auth-security.md#リクエスト本文の上限)）。

## 3. 標準的な最適化

| 施策 | 内容 |
|---|---|
| インデックス設計 | [data-model.md](data-model.md) と `db/schema.ts` の索引一覧 |
| 集合指向の SQL | 同期 commit・パージ・一括操作は行ごとのループではなく集合指向の文 + `db.batch` |
| per-isolate キャッシュ | セットアップ済みフラグ（`middleware/05.setup-redirect.ts`）と解析済み署名鍵（`src/server/config.ts`） |
| API トークンの `last_used_at` | 1 分に 1 回までに間引いて更新し、同じ isolate 内では間引き期間中の UPDATE を送らない |
| 同期状況の集計 | origin ごとの最新 committed セッションを `ix_sync_project_origin_committed` を使う再帰 CTE で引き（読む行数は origin 数に比例）、レビュー待ち件数 3 種は 1 クエリの `SUM` で数える |
| エッジ配置 | Workers の既定動作 |

## 4. DB 容量・肥大化対策

`test_case_observations` と `test_case_history` は長期的に増える。D1 は VACUUM を公開せずストレージを自前で管理するので、
アプリ側の対策は**行の削除**だけ（旧オンプレ版の `PRAGMA auto_vacuum` / メンテナンス CLI は廃止。ADR-0009）。

### 4.1 定期メンテナンス（cron）

`crons/maintenance.ts`（`cron = '0 * * * *'`、毎時 0 分 UTC）が `src/server/maintenance.ts` の `runMaintenance()` を呼ぶ。手順は次の順で、1 回の実行が終わると
結果を JSON 1 行（`"level":"info","msg":"maintenance_run"`）でログに出す。

| 手順 | 対象 | 条件 | 1 回の上限 |
|---|---|---|---|
| 1. 観測パージ | `test_case_observations` | committed セッションの観測で `created_at < now − OBSERVATION_RETENTION_MS`（既定 90 日）。ただし `(test_case_id, origin)` ごとの最新 committed 観測は期間に関係なく残す | 500 行 × 100 回 |
| 2. 失効同期セッションの sweep | `sync_sessions` | `status = 'active' AND expires_at <= now` → `expired`（正しさは start/chunk/commit の遅延評価が保証し、cron は表示整合と掃除の補助） | 1 文 |
| 3. 放棄セッションの観測パージ | `test_case_observations` | commit されずに失効した（`status = 'expired'`）セッションの観測で、そのセッションの `expires_at < now − OBSERVATION_RETENTION_MS`。どの読み取りも committed セッション（または commit 中のセッション自身）で絞るため誰も読まない行。消えると手順 6 がセッションも削除できる（C2-01） | 500 行 × 100 回 |
| 4. 失効 UI セッションの削除 | `sessions` | `expires_at <= now` | 500 行 × 50 回 |
| 5. 同期作業データの削除 | `sync_staging`, `sync_seen` | committed / expired セッションの行 | 各 500 行 × 50 回 |
| 6. 古い同期セッションの削除 | `sync_sessions` | committed は `committed_at`、expired は `expires_at` が `now − OBSERVATION_RETENTION_MS` より前。ただし (project, origin) ごとの最新 committed セッション、観測が参照するセッション、作業データが残るセッションは残す | 500 行 × 50 回 |
| 7. 件数スナップショット | 11 テーブル | `COUNT(*)` を `table_counts` としてログに出す（容量監視用） | — |

- どの削除も `WHERE rowid IN (SELECT rowid … LIMIT n)` で小分けにする（D1 は `DELETE … LIMIT` を拒否する。G-02）。上限に達した分は次の実行に持ち越す。
- 観測パージの「最新は残す」判定は `ix_obs_tc_time` を使う相関 `EXISTS`（B-25 で ROW_NUMBER の全走査から変更）。削除側・残す側の両方に `status = 'committed'` を課す（未確定の観測を最新と誤認しない）。
- `test_case_history` はパージしない（追記専用の監査ログ。保持方針は未決定）。
- ローカルでの手動実行: dev サーバに `POST /__void/scheduled`（ヘッダ `x-void-dev-trigger: $(cat .void/dev-trigger-token)`）。本番での手動実行は [deployment.md §8](deployment.md#8-定期処理の手動実行)。
- テスト: `tests/db/maintenance.test.ts`。

### 4.2 D1 固有の注意

| 項目 | 内容 |
|---|---|
| VACUUM | 非対応（プラットフォームが管理） |
| 容量上限 | 1 データベースあたりの上限があり、到達すると書き込みが拒否される。`maintenance_run` の `table_counts` と Cloudflare ダッシュボードで監視する |
| 1 行の大きさ | 1 値 2 MB まで。入力側で `observed` 256 KiB、`parameters` 100 KiB、`metadata`・`source_ref` 10 KiB に制限している |
| bind 変数 | 1 文 100 個まで（G-01） |
| `UPDATE/DELETE … LIMIT` | 使えない（G-02）。Miniflare は受け付けるのでローカルテストでは検出できない |
| トランザクション | 対話的トランザクション無し。原子性は `db.batch([...])` で得る |
| 単一ライタ | chunk は追記のみ、commit は集合指向の文で書き込みを最小化 |
| 読み取りレプリカ | 資格情報付き要求は `first-primary`。health と匿名ページは原則 DB を読まない。例外: `/`・`/login`・`/setup` の GET は、その isolate で組織の存在をまだ確認していない間だけ `organizations` を 1 行読む（`middleware/05.setup-redirect.ts`。存在が分かれば isolate 内でキャッシュ） |
| Time Travel | `void db restore --bookmark/--timestamp` で過去の時点に戻せる（Free 7 日 / Paid 30 日）。[deployment.md §7](deployment.md#7-ロールバック) |

## 5. 採用していない最適化

Cache API / KV による読みキャッシュ、Smart Placement、Cloudflare Queues による書き込みの直列化はいずれも未使用。
D1 の単一ライタが同期の書き込みでボトルネックになった場合の候補として残す。

## 6. スキーマ・マイグレーション

### 6.1 唯一の正本

```
db/schema.ts（Drizzle）── npx void db generate ──▶ db/migrations/NNNN_*.sql（+ meta/）
                                                     ├─ ローカル: dev サーバ起動時に自動適用（_void_migrations 表）
                                                     └─ 本番:     void deploy が適用（d1_migrations 表）
```

- スキーマを変えたら `npx void db generate` で SQL を生成し、`db/schema.ts` と一緒にコミットする。変更が無ければ "No schema changes" と表示される。
- 既存のマイグレーション（0000–0002 は旧実装から内容不変で移したもの。以降は `void db generate` で追加）は編集しない。
- `DROP INDEX` などの破壊的な文を含むマイグレーションは、先頭に `-- void:allow-destructive` が無いと dev サーバー・デプロイが適用を拒否する（例: `20261205050335_harsh_falcon.sql` の索引入れ替え）。`void deploy` は適用済みの履歴とファイルが食い違うと停止する。
- `db/migrations/` にマイグレーション以外のファイル（シードなど）を置かない（デプロイが拒否する）。シードは `db/seed/`。
- 本番の適用状況は `npx void db status`。ロールバックは Time Travel（[deployment.md §7](deployment.md#7-ロールバック)）か、打ち消すマイグレーションの追加。

### 6.2 enum の扱い

SQLite に enum 型は無いので、列の性質で防御を分ける。

| 列の性質 | 例 | 防御 | 理由 |
|---|---|---|---|
| 安定列（値が増えない） | `status`, `category`, `ownership`, `role`, `action` | CHECK 制約 + Zod | 二重防御 |
| 流動列（値が増える） | `origin`, `created_origin`, メタ分類 | Zod のみ | ALTER の頻度を抑える |

### 6.3 生成列への昇格

`metadata` / `parameters` 内のよく使うフィルタ条件（例: タグ）は、必要になったら SQLite の生成列 + 索引に昇格できる（D1 で利用可能、Drizzle で定義）。

```sql
ALTER TABLE test_cases ADD COLUMN tags_generated TEXT
  GENERATED ALWAYS AS (json_extract(metadata, '$.tags')) VIRTUAL;
CREATE INDEX ix_tc_tags ON test_cases(project_id, tags_generated);
```

## 7. 監視

| 何を | どこで |
|---|---|
| アプリログ（JSON 1 行。`msg` がイベント名、`request_id` が `cf-ray`: `maintenance_run`、`auth_failure`、`api_unhandled_error`、`page_unhandled_error`、`rate_limiter_unavailable`、`token_last_used_update_failed`） | `npx void project logs`（ライブ tail）/ Workers Logs |
| 要求ごとのステータス・時間 | `npx void project requests` |
| 生存確認 | `GET /api/v1/health`（認証・DB・署名鍵に依存しない） |
| 容量 | `maintenance_run.table_counts`、Cloudflare ダッシュボードの D1 |
| レート制限の DO 障害 | `rate_limiter_unavailable`（fail-open で要求は通っている） |

### 7.1 ログの保持と個人情報

- **保持期間**: アプリログは Cloudflare の Workers Logs に入る。Cloudflare の文書（2026-12 時点で参照）では保持は **Workers Free 3 日 / Workers Paid 7 日**。
  2026-12-01 から Workers Logs は Cloudflare Observability の料金体系に移るとされているので、契約プランの実際の保持期間はダッシュボードで確認する。
  `void.config.ts` に observability の設定は書いていない。Workers Logs が有効かどうかは初回デプロイ後にダッシュボード（Worker → Observability）で確認する【未検証】。
  これより長く残したい場合は Logpush などで外部に転送し、転送先の保持期間を別途決める（現時点では転送しない）。`npx void project logs` はライブ tail で、保存はしない。
- **ログに出さないもの**: トークン平文・パスワード・署名鍵・Cookie・要求本文・クエリ文字列。例外は `errorFields()` で整形し、
  Drizzle のバインド値（メール・ハッシュ・本文）は出さない（C3-03、[architecture.md §4.7](architecture.md#47-ログ)）。
- **`auth_failure` の調査**（C3-04）: 行には生のメールではなく `email_hash`、IP ではなく `ip_prefix`（IPv4 /24・IPv6 /48）が入る。
  あるアカウントへの失敗を探すには、運用者が控えている有効な署名鍵（`SESSION_SIGNING_KEYS` の `SESSION_ACTIVE_KEY_ID` の secret）で同じ値を計算し、ログを `email_hash` で検索する:

  ```sh
  read -rs SECRET && export SECRET   # 有効な署名鍵の secret（表示されない）
  EMAIL='alice@example.com' node -e '
    const c = require("crypto");
    const sub = c.createHmac("sha256", process.env.SECRET).update("tms:log-email-pseudonym:v1").digest("hex");
    console.log(c.createHmac("sha256", sub).update(process.env.EMAIL.trim().toLowerCase()).digest("hex").slice(0, 16));'
  ```

  有効な鍵を切り替える（ローテーション）と、同じメールでも以後の `email_hash` は変わる。古い行の照合には当時の鍵を使う。

