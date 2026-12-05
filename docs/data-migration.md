# データ移行手順（旧 Hono 実装 → Void 実装）

Void 版への切替時にデータをどう引き継ぐかをまとめる。旧実装の稼働形態ごとに手順が異なる。

| 旧実装の稼働形態 | データの所在 | 手順 |
|---|---|---|
| (A) Cloudflare Workers（`wrangler deploy`） | 既存の D1 `tms` | §2: スキーマもデータもそのまま使う。移行作業は不要で、確認だけ行う |
| (B) オンプレ Node（`npm run start:node`） | SQLite ファイル（`TMS_DB_PATH`、既定 `./tms.sqlite`） | §3: データだけを書き出して新しい D1 に取り込む |

オンプレ実行の廃止と air-gapped 環境が対象外になる点は ADR-0004 を参照。本番のデプロイ・Cloudflare へのログインは
この文書の範囲外で、承認を得てから `docs/deployment.md` に従って行う。§4 はローカルでの予行演習の記録（実測値）。

## 1. 前提

- Node.js 24（`.node-version`）、リポジトリを checkout して `npm ci` 済みであること。
- スキーマは旧実装と同一。`db/migrations/0000_numerous_moon_knight.sql`・`0001_narrow_network.sql`・
  `0002_clammy_rage.sql` は旧 `migrations/` をファイル名ごと移しただけで、内容の差分はない（`diff -r` で確認済み）。
- `void.config.ts` の D1 バインディングは `migrations_dir: 'db/migrations'`、`migrations_table: 'd1_migrations'`。
  旧 `wrangler.jsonc` は `migrations_table` を指定していなかったため wrangler 既定の `d1_migrations` を使っており、名前が一致する。
- 適用履歴の記録先は環境によって違う（Void 1.13.1 のソースと `node_modules/void/docs/reference/cli/database.md` で確認）。
  - **リモート（直接 Cloudflare デプロイ）**: `void db status`・`void db migrate --remote`・`void deploy` は、バインディングに設定した
    `migrations_table`（= `d1_migrations`）を読み、適用は wrangler の `d1 migrations apply` で行う。
  - **ローカル（`vite dev` / `void db`）**: Void 独自の `_void_migrations` 表に記録する。ローカル D1 には `d1_migrations` は作られない。
- ローカルで `void db` が操作するのは「最後に起動した dev サーバーの D1」。dev サーバーが起動時に
  `voidPlugin({ persistTo })`（`VOID_PERSIST_TO`）の保存先を `.void/local-d1.json` に記録し、CLI はそれを読む。
  `void db` コマンドに `VOID_PERSIST_TO` を付けても効かない。別の保存先を操作するときは、先にその保存先で dev サーバーを起動・停止する。

## 2. (A) 既存 D1 をそのまま使う

データの書き出し・取り込みは行わない。新しい Worker は同じ D1 を同じバインディング名 `DB` で使う。

1. `void.config.ts` の `database_id` を既存 D1 の ID にする（デプロイ手順の一部。`docs/deployment.md`）。
2. 適用状況を確認する。旧実装の 3 件（0000〜0002）が適用済みで、保留中は移行後に追加したものだけであること。

   ```sh
   npx void db status
   npx void db execute --remote "SELECT id, name, applied_at FROM d1_migrations ORDER BY id"
   ```

   `0000`〜`0002` の 3 行が返ること。保留中として表示されてよいのは移行後に追加したマイグレーション
   （2026-12-05 時点では `20261205050335_harsh_falcon.sql`: 索引の入れ替えだけでデータは変えない）だけ。
   0000〜0002 のどれかが保留中に出たら、旧デプロイと `db/migrations` がずれている。デプロイせずに原因を調べる。
3. デプロイ（`docs/deployment.md`）。デプロイ時、Void は保留中のマイグレーションの前に D1 のブックマークを表示する。
4. ロールバック:
   - コード: `npx void project rollback`。
   - D1: `npx void db restore --bookmark <表示されたブックマーク>`、または
     `npx void db restore --timestamp <ISO 8601 時刻>`（Time Travel。Free は 7 日、Paid は 30 日まで）。
     既存データへの書き込みをすべて巻き戻すので、新しいマイグレーションが壊れた場合に限る。

本番 D1 での確認はこのリポジトリの作業では行っていない（デプロイ・ログイン禁止）。上記の挙動は Void のソースと
ドキュメントから確認したもので、ステージング予行（target-architecture.md H5）で実地確認する。

## 3. (B) オンプレ SQLite → D1

### 3.1 何を移すか

`scripts/export-sqlite-for-d1.mjs` は、SQLite のデータを D1 にそのまま流せる `INSERT` 文の SQL ファイルとして書き出す。

| 表 | 扱い |
|---|---|
| `organizations`, `users`, `projects`, `api_tokens`, `test_cases`, `test_case_identities`, `test_case_observations`, `test_case_history` | 全行をそのまま書き出す |
| `sync_sessions` | 全行を書き出す。ただし `status='active'` の行は `'expired'` にする（作業表を移さないため、進行中の同期は再開できない。クライアントは `SESSION_EXPIRED` を受けて同期をやり直す） |
| `sessions`（ログインセッション） | 移さない。切替後は全員が再ログインする（署名鍵も新環境の secret になる） |
| `sync_seen`, `sync_staging`（同期の作業表） | 移さない。セッション寿命のデータで、確定済み・失効済みのセッションには不要 |

- 親表から順に書き出すので、D1 の常時有効な外部キー検査を通る。
- パスワード（PBKDF2 の PHC 文字列）と API トークンのハッシュ（SHA-256）は値のまま移る。API トークンは切替後も使える。
  パスワードは、反復回数が 100,000 以下のハッシュなら使える。旧実装の既定（600,000）で作られたハッシュは Workers では検証できない
  （ADR-0013）。その利用者は §3.3 の手順でパスワードをリセットする。
- D1 の SQL 文長の上限は 100 KB。旧実装は `parameters` 100 KB、`observed` 256 KB まで受け付けるため、1 行の `INSERT` が
  上限を超えることがある。その行は大きい文字列列を空で `INSERT` し、`UPDATE … SET 列 = 列 || '…'` で 90 KB 以下に
  分けて追記する（文字の途中では切らない）。
- 未知の表がある・既知の表が欠けている場合は何も書かずに終了コード 1 で止まる。
- 標準出力に表ごとの書き出し件数を JSON で出す。取り込み後の照合に使う。

### 3.2 手順

1. **旧実装を止める。** 書き込みが止まった状態で書き出す。利用者には停止時間を事前に告知する。
2. **バックアップを取る。** WAL モードなので 3 ファイルとも複製する。ロールバックに使うので、切替完了まで残す。

   ```sh
   mkdir -p backup
   cp tms.sqlite tms.sqlite-wal tms.sqlite-shm backup/   # -wal / -shm が無ければ tms.sqlite だけ
   ```

3. **書き出す**（バックアップ側から読む。読み取り専用で開く）。

   ```sh
   node scripts/export-sqlite-for-d1.mjs backup/tms.sqlite tms-data.sql > export-counts.json
   cat export-counts.json
   ```

4. **取り込み先を用意する。** マイグレーション適用済みで空の D1。初回デプロイ（`docs/deployment.md`）で D1 が作られ、
   マイグレーションが適用される。空であることを確かめる。

   ```sh
   npx void db status
   npx void db execute --remote "SELECT (SELECT count(*) FROM organizations) AS orgs, (SELECT count(*) FROM users) AS users"
   ```

   どちらも 0 であること。`tms-data.sql` は素の `INSERT` なので、データがある D1 に流すと最初の文が
   `UNIQUE constraint failed: organizations.id` で失敗する（二重取り込みの防止）。

5. **取り込む。** 100 KB を超えるファイルは D1 import として実行され、完了まで D1 は応答しない。

   ```sh
   npx void db execute --remote --file tms-data.sql --yes
   ```

6. **照合する。** 件数を `export-counts.json` と比べ、外部キー違反が 0 件であることを確かめる。

   ```sh
   npx void db execute --remote --json "SELECT
     (SELECT count(*) FROM organizations) AS organizations, (SELECT count(*) FROM users) AS users,
     (SELECT count(*) FROM projects) AS projects, (SELECT count(*) FROM api_tokens) AS api_tokens,
     (SELECT count(*) FROM test_cases) AS test_cases, (SELECT count(*) FROM test_case_identities) AS test_case_identities,
     (SELECT count(*) FROM test_case_observations) AS test_case_observations,
     (SELECT count(*) FROM test_case_history) AS test_case_history, (SELECT count(*) FROM sync_sessions) AS sync_sessions"
   npx void db execute --remote --json "PRAGMA foreign_key_check"
   ```

   最後に、既知の管理者アカウントで画面からログインし、プロジェクトとテストケースが見えることを確かめる。

7. **ロールバック。**
   - 切替前（利用者に新 URL を案内する前）: `backup/` のファイルで旧実装を再起動すればよい。旧 SQLite には一切書き込んでいない。
   - 取り込みが途中で失敗した: `npx void db restore --timestamp <取り込み開始前の時刻>` で D1 を戻し、原因を直してから 4. からやり直す。
   - 切替後に戻す: 切替後に新環境で書かれたデータは旧 SQLite に戻す手段がない。切替後の書き込みを諦めて
     旧実装に戻すか、新環境のまま修正するかを判断する。

### 3.3 反復回数 100,000 を超えるパスワードのリセット（ADR-0013）

Workers は 100,000 を超える反復回数の PBKDF2 を拒否するため、旧実装の既定（600,000）のハッシュを持つ利用者はログインできない
（ログインは通常の失敗になり、ログに `password_hash_unsupported` が出る）。取り込みの後、利用者に新 URL を案内する前に行う。

1. 対象を数える。

   ```sh
   npx void db execute --remote --json "SELECT id, email, role FROM users
     WHERE password_hash LIKE '_pbkdf2-sha256_i=%'
       AND CAST(substr(password_hash, 18, instr(substr(password_hash, 18), char(36)) - 1) AS INTEGER) > 100000"
   ```

   （`$` はシェルが展開するので、SQL では `_`（任意の 1 文字）と `char(36)`（`$`）で表す。）

2. 対象に管理者がいれば、管理者 1 人に一時パスワードを設定する。ハッシュは手元で作り、`UPDATE` 文をファイルに書き出して流す
   （パスワードは対話入力で、シェル履歴にもファイルにも残らない）。

   ```sh
   node -e 'const c=require("crypto"),id=process.argv[1],rl=require("readline").createInterface({input:process.stdin,output:process.stderr});
   rl.question("temporary password: ",p=>{rl.close();const s=c.randomBytes(16),b=x=>x.toString("base64").replace(/=+$/,"");
   const h="$pbkdf2-sha256$i=100000$"+b(s)+"$"+b(c.pbkdf2Sync(p,s,100000,32,"sha256"));
   console.log(`UPDATE users SET password_hash = '"'"'${h}'"'"', updated_at = ${Date.now()} WHERE id = '"'"'${id}'"'"';`)})' '<管理者の id>' > reset-admin.sql
   npx void db execute --remote --file reset-admin.sql --yes
   rm reset-admin.sql
   ```

3. その管理者でログインし、自分のパスワードを変更する。残りの対象は、管理画面（ユーザー管理のパスワードリセット、
   `POST /api/v1/users/:id/reset-password`）で一時パスワードを設定して本人に伝える。本人は初回ログイン後に変更する。
4. 1. をもう一度実行し、0 件になったことを確かめる。

## 4. ローカル予行演習の記録（2026-12-05）

本番に触れずに §3 の手順を通しで実行した。旧実装は Node 22、新実装は Node 24。

1. 旧実装を一時 SQLite で起動し、ブラックボックス API スイートを流して実データを作った（組織 1、ユーザー 34、プロジェクト 34、
   テストケース 682、観測 1127、同期セッション 24 など。進行中の同期セッションを 8 件含む）。

   ```sh
   TMS_DB_PATH=$W/legacy.sqlite PORT=8899 SESSION_SIGNING_KEYS='{"k1":"…"}' npm run start:node   # 旧実装のチェックアウトで
   cd tests/regression && TMS_BASE_URL=http://127.0.0.1:8899 npx vitest run --config vitest.config.ts
   # Test Files  15 passed (15)   Tests  178 passed (178)
   ```

2. 旧実装を止め、3 ファイルを `backup/` に複製して書き出した。

   ```sh
   node scripts/export-sqlite-for-d1.mjs $W/backup/legacy.sqlite $W/export.sql
   # {"organizations":1,"users":34,"projects":34,"api_tokens":26,"test_cases":682,"test_case_identities":620,
   #  "test_case_observations":1127,"test_case_history":723,"sync_sessions":24}
   ```

   1.6 MB。境界値テストが作った約 100 KB の `parameters` を含む行は、`INSERT` 1 文と `UPDATE` 2 文に分割された（最長文 89,065 バイト）。

3. 空のローカル D1 を用意した（dev サーバーを空の保存先で起動するとマイグレーションが適用され、保存先が `.void/local-d1.json` に記録される）。

   ```sh
   VOID_PERSIST_TO=$W/state SESSION_SIGNING_KEYS='{"k1":"…"}' npx vite dev
   # [void] Applied 3 migration(s): 0000_numerous_moon_knight.sql, 0001_narrow_network.sql, 0002_clammy_rage.sql
   # （health が 200 になったら停止）
   npx void db status        # 3 件とも local: applied
   ```

4. 取り込んで照合した。

   ```sh
   npx void db execute --file $W/export.sql                 # ✓ SQL executed successfully.（終了コード 0）
   npx void db execute --json "PRAGMA foreign_key_check"    # results: []
   ```

   - 件数: 書き出し件数と 9 表すべて一致。`sync_sessions` の `status='active'` は 0 件、`sessions` は 0 件。
   - 内容: 旧 SQLite と D1 の全行を `rowid` 順に突き合わせ、9 表すべて同一（active→expired の変換以外に差分なし）。
   - ログイン: D1 に移った管理者のパスワードハッシュを旧実装の `verifyPassword` で検証し、正しいパスワードで
     `{"ok":true}`、誤りで `{"ok":false}`。
   - 二重取り込み: 同じファイルをもう一度流すと `x UNIQUE constraint failed: organizations.id`（終了コード 1）で止まり、件数は変わらない。
   - 新実装の dev サーバーをこの D1 で起動すると、組織があるため `GET /setup` は `302 /login`。

5. 分割の確認（合成データ）: バックアップの複製で 1 行の `parameters` を 216 KB、`given` を 88 KB、1 件の観測の
   `observed` を 432 KB（日本語・絵文字・`'`・`"`・`\` を含む）に書き換えて同じ手順を実行した。`UPDATE` 13 文に分割され
   （最長文 89,073 バイト）、取り込み後の全行突き合わせで 9 表すべて同一。

画面からのログイン確認（§3.2 の 6.）は、ログイン画面の実装後にステージング予行で行う。
