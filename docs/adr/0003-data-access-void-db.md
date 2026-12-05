# ADR-0003 データアクセスは `void/db`（Drizzle on D1）に一本化し、ストレージ抽象を廃止

- 状態: Accepted（2026-12-05）

## 状況
旧構成は `Storage` インターフェース（約 60 メソッド）+ 共有実装 + 3 アダプタ（D1 / better-sqlite3 / libSQL）+ 共有契約テストで、
オンプレ Node 実行のためにドライバ差を吸収していた。

## 決定
- DB は Cloudflare D1 のみ。アクセスは `void/db` の `db`（Drizzle）を業務モジュール（`src/server/**`）から直接使う。
- スキーマは `db/schema.ts`、マイグレーションは `db/migrations/`（旧 `migrations/` の 0000–0002 と `meta/` を**内容を変えずに移動**）。
- 本番 D1 の適用履歴（wrangler の `d1_migrations` 表）を引き継ぐため `void.config.ts` で `migrations_dir: 'db/migrations'`, `migrations_table: 'd1_migrations'` を指定。
- 原子性が必要な複数文（楽観ロック更新 + 履歴 INSERT 等）は `db.batch([...])`（D1 では暗黙トランザクション）で実行し、影響行数で競合を判定する。
- D1 の 1 文あたり bind 変数 100 個制限、`UPDATE/DELETE … LIMIT` 禁止（`rowid IN (SELECT … LIMIT n)` を使う）、ウィンドウ更新の自己除外述語は維持する。

## 理由
- Void の DB 統合（ローカル D1・マイグレーション自動適用・デプロイ時プロビジョニング）を素直に使える。
- 単一ドライバになり、抽象インターフェース・アダプタ・契約テストの重複を削除できる。

## 却下した代替案
- ストレージ抽象 + ビルド時エイリアスで Node/better-sqlite3 も継続（Architect 案）: ADR-0004 参照。

## 影響
- テストは `void/db` を Miniflare の実 D1 で置き換えて実行する（ADR-0010）。
- `db.run(sql\`…\`)` は `db.batch` に入れられない（上流挙動）。バッチ内はクエリビルダか `sql` 断片を埋め込んだビルダを使う。
