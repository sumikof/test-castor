# CLAUDE.md — 開発者・AI エージェント向け指示

TMS（構造化テストケース管理、Agentic QA のハブ）。Void 1.13.1 + React ページ + D1 + Durable Object + cron の Cloudflare Workers アプリ。
概要は [README.md](README.md)、構成の正本は [docs/architecture.md](docs/architecture.md)。

## レイアウトと依存ルール

```
routes/api/v1/**   REST API（薄いハンドラ）         ─┐
pages/**           画面: *.tsx 表示 / *.server.ts loader・actions ─┼─▶ src/server/**（業務・DB・認証） ─▶ src/domain/**（純粋関数）
middleware/NN.*.ts 横断処理（番号順）              ─┤        │
crons/, durable-objects/  Void 規約エントリ        ─┘        └─ void/db（Drizzle on D1）, void/env, @schema（db/schema.ts）
src/schemas/**  Zod 契約・列挙・エラーコード（どこからでも可）   src/ui/**  共有 React 部品（src/ui/server/** は loader/action 専用）
```

- 依存は `routes | pages | middleware | crons → src/server → src/domain` の一方向。`src/domain` と `src/schemas` は Void・DB を import しない。
- クライアントに届くコード（`pages/*.tsx`、`src/ui/**` の `server/` 以外）から `src/server/**`・`void/db`・`void/env`・zod を import しない。
  上限値は `src/schemas/limit-values.ts`、列挙は `src/schemas/enums.ts`（どちらも zod なし）から import する。
  `oxlint.config.ts` の `no-restricted-imports`（`src/domain/**` も対象、`import type` は可）が `npm run lint` で強制する（C2-04）。
- ログは `src/server/log.ts` の `log(level, msg, fields)` だけで出す（JSON 1 行、`request_id` 付き。`console.*` を直接使わない。秘密・Cookie・本文を fields に入れない）。
- 環境変数の正本は `env.ts`、DB 型の正本は `db/schema.ts`、エラーコードの正本は `src/schemas/errors.ts`、ロール要件の正本は `src/domain/rbac.ts` の能力表 `CAPABILITY_MIN_ROLE`（API・ページ・UI 表示の全部が読む）。

## 規約

### API ハンドラ（`routes/api/v1/**`）
- 薄く保つ: `requireApiActor(c, { auth, role: CAPABILITY_MIN_ROLE[...] })` → `resolveProject(actor, pid)` → `parseJsonBody(c, schema)` →
  `src/server/**` の関数 → `src/server/serializers.ts` で JSON 化。SQL やビジネスルールをハンドラに書かない。
- 想定内のエラーは `throw new ApiError(code, message, details?)` だけ。封筒 `{error:{code,message,details?,retryable}}` への変換は
  `middleware/02.api-errors.ts` が行う。`details` が無いときはキーを出さない。新しいエラーコードは足さない（外部契約。ADR-0007）。
- 入力は `parseInput` / `parseJsonBody`（422 `VALIDATION_FAILED`、不正 JSON も 422）。`defineHandler.withValidator` は使わない。
- `/api/v1` のパス・ステータス・JSON 形状は互換を保つ（衛星クライアントが依存）。変えるなら `docs/api-reference.md` / `docs/apis/*.md` も同時に更新。

### ページ（`pages/**`）
- 変更は**プレーンフォーム + 名前付きアクション**: `<form method="post" action="?name">`（`ValidatedForm`）、成功は 303 リダイレクト（PRG）+ `?flash=<固定キー>`。
  `useForm` / `<Form>` は JS 必須なので使わない。JS 無しで全操作が動くこと（回帰 `ui/40-nojs.spec.ts`）。
- 検証エラーは `formState()` に入力値を保存して `ValidationError`（`form.fail(...)`）→ ローダ再実行で 200 再描画。パターンは architecture §8。
- **ローダは副作用なし**（`<Link>` のプリフェッチと POST 後の再描画でも走る）。書き込みはアクションだけ。
- Void の `defer`（ストリーミング）は使わない。インライン `<script>`/`<style>` 要素・外部オリジン資源は CSP で禁止。
- ガード: ローダ・アクションの両方で `requirePageUser(c, '<capability>')` / `requirePageProject(user, pid)`（`src/server/auth/guards.ts`）。アクションで権限不足 → 同パスの GET へ 303 → 403 ページ。
- ボタンやリンクの出し分けはロール名を直接比べず `useCapabilities().allows('<capability>')`（`src/ui/components/frame.tsx`）。
- **`data-testid` は契約**: `docs/screens/**` のカタログと `tests/regression/` が使う。変えるなら両方を直す。URL・フラッシュ文言も同様。

### D1 の落とし穴（`tests/db/d1-patterns.test.ts` が実 D1 で固定）
- **G-01** 1 文あたり bind 変数 100 個まで → `src/server/db-utils.ts` の `chunk()` / `maxRowsPerInsert()` で分割。
- **G-02** `UPDATE … LIMIT` / `DELETE … LIMIT` 禁止（本番 D1 が拒否、Miniflare は通すので気付けない）→ `WHERE rowid IN (SELECT rowid … LIMIT n)`。
- **G-03** OCC は `db.batch([UPDATE … WHERE version = ?, 条件付き履歴 INSERT])` + 影響行数（`meta.changes`）で競合判定。`version = version + 1` は SQL で。
- **G-04** 同期 commit の観測参照は committed-JOIN フェンス（`status = 'committed' OR token = 自セッション`）を必ず通す。
- **G-05** ウィンドウ化した UPDATE には処理済み行を除外する述語を付ける（SQLite は同値 UPDATE も changes に数える → `more:true` が終わらない）。
- 原子性が必要なら `db.batch`。`db.run(sql\`…\`)` はバッチに入らない。資格情報付き要求は `setSession('first-primary')`（ミドルウェアが設定済み）。
- 時刻は epoch ms。`Date.now()` ではなく `src/server/clock.ts` の `now()`。
- スキーマ変更は `db/schema.ts` を直して `npx void db generate` → 生成 SQL をコミット。既存のマイグレーションは編集しない（`DROP INDEX` など破壊的な文は先頭に `-- void:allow-destructive` が要る）。

## コマンド

Node **24.22+** が必須（`node --version` が 22 なら `export PATH=/opt/node24/bin:$PATH`）。

| 目的 | コマンド |
|---|---|
| 依存導入 | `npm ci`（postinstall で `void prepare`） |
| 開発サーバ | `npm run dev`（要 `.env` の `SESSION_SIGNING_KEYS` と `SETUP_TOKEN`）または `docker compose up --build` |
| 品質ゲート（コミット前に必ず） | `npm run check`（oxlint → knip → oxfmt --check → tsc → unit/db テスト） |
| 単体・DB テストを絞る | `npx vitest run --project unit` / `--project db` / `npx vitest run <file> -t "<name>"` |
| 回帰スイート | `tests/regression/run.sh [api\|ui] [runner args]`（空の一時 D1 で dev サーバを起動。UI は Chromium が必要） |
| セキュリティプローブ | `tests/security/probe.sh` |
| 整形 | `npm run format`（`format:check` は `check` の一部。生成物 `void.lock.json` は `.oxfmtrc.json` で除外） |
| ローカル D1 | `npx void db status` / `execute "<sql>"` / `reset` |
| 定期処理を手動実行 | dev サーバに `POST /__void/scheduled`（ヘッダ `x-void-dev-trigger: $(cat .void/dev-trigger-token)`） |

## 注意点（gotchas）

- **dev サーバは 1 チェックアウトに 1 つ**: ポートは既定 5173 で `strictPort`（`VITE_PORT` で変更可）、ローカル D1 の場所は起動のたびに `.void/local-d1.json` に記録される。
  Docker 版とホスト版、別の `vite dev` を同時に動かさない。回帰スイート・プローブは終了時に `.void/local-d1.json` を元に戻す。
- `void db` は `.void/local-d1.json` が指す保存先を操作する（`VOID_PERSIST_TO` を付けても効かない）。"local D1 state … is stale" なら `npm run dev` を一度起動する。
- **`SETUP_TOKEN`（32 バイト以上）が無いと初期セットアップは常に 403**（fail-closed、開発用フォールバックなし。ADR-0012）。Docker は `compose.yaml` の既定値、回帰スイート・プローブは専用の値を渡す。
- **`env.ts` の `SESSION_SIGNING_KEYS` は optional 宣言**（Void 1.13 の不具合: 必須キーに `.env` の値があると `vite dev` が落ちる）。
  実行時は `src/server/config.ts` が fail-closed で検証するが、`void deploy` は未設定を検出しない → 本番は `docs/deployment.md` のチェックリストで確認。
- **本番の Workers は PBKDF2 の反復回数 100,000 超を拒否する**（ローカルの dev・テストのランタイムは通すので気付けない）。
  `PBKDF2_ITERATIONS` は 1〜100,000、`src/server/auth/password.ts` の導出処理が上限を強制する（ADR-0013）。本番特有の制限はスモーク（`scripts/smoke.sh`）で確かめる。
- `env.ts` から `src/` のモジュールを import しない（dev サーバーで環境変数が一切読めなくなり、`SETUP_TOKEN`・`SESSION_SIGNING_KEYS` が未設定扱いになる）。
- **`.env.example` などの `.env.*` を置かない**（Void の dev サーバが起動しなくなる）。`.env` 自体は gitignore 済みで任意。
- `vite preview` は空の D1 で起動し、シェルの環境変数を読まない（C1-02）。本番相当の確認は `npm run preview:local`。
- Cookie 認証の API 変更要求は Origin 検査（ADR-0006）。`X-CSRF-Token` は無視される（回帰ヘルパが旧実装向けに送るだけ）。
- Bearer 付き要求は Cookie を見ない。Bearer の解析は `src/server/auth/bearer.ts` だけ（ミドルウェアとガードで共有。SEC-01）。
- 署名鍵の secret は 32 バイト以上、鍵 ID は数字だけ不可。開発用の鍵は `compose.yaml` の既定値（ローカル専用）。

## コミット

- Conventional Commits（`feat:` `fix:` `perf:` `test:` `docs:` `build:` `refactor:`、必要ならスコープ `fix(ui):`）。本文に理由と関係する ID（C1-xx、SEC-xx、SC-xx、B-xx）を書く。
- 作業ツリーを他の人と共有していることがある: `git add -A` を使わず、変更したパスだけを `git add <path>` する。
- `npm run check` が通らない状態でコミットしない。挙動を変えたら関係する docs も同じコミットで直す。

## 仕様・記録の場所

| 何を | どこ |
|---|---|
| 構成・横断方針・UI パターン | `docs/architecture.md` |
| 設計判断 | `docs/adr/`（変えるときは新しい ADR で置き換え、旧 ADR は削除しない） |
| データ・状態機械 | `docs/data-model.md`、`db/schema.ts` |
| API 契約 | `docs/api-reference.md`、`docs/apis/*.md`、`docs/sync-protocol.md` |
| 画面・testid | `docs/screens.md`、`docs/screens/**` |
| 開発・デプロイ・運用 | `docs/development.md`、`docs/deployment.md`、`docs/operations.md` |
| 旧システムの仕様と移行時の仕様変更 | `docs/migration/feature-inventory.md`（旧）、`docs/migration/feature-mapping.md`（SC-xx、AC 差分） |
| 品質評価・セキュリティ評価 | `docs/quality/` |
| 回帰スイートの契約範囲 | `tests/regression/README.md` |
