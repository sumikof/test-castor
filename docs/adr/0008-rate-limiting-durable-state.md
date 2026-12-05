# ADR-0008 レート制限は Void Durable State で実装

- 状態: Accepted（2026-12-05）

## 状況
旧実装は isolate ローカルのメモリ（固定ウィンドウ）で、Workers の複数 isolate 間で共有されず、期限切れバケットが解放されない（B-07）。

## 決定
`durable-objects/rate-limiter.ts`（`defineDurableState`）でキーごとの固定ウィンドウカウンタを持つ。
- ログイン: `(email, IP)` ごとに失敗 5 回 / 15 分（失敗のみ計上、既存仕様）。
- 現パスワード検証（プロフィールのパスワード変更・`PATCH /api/v1/auth/password`）: ユーザーごとに同じ閾値（B-20 修正）。
- 衛星同期: トークンごとに 120 リクエスト / 分。
閾値・ウィンドウは環境変数で変更可能（既存の変数名を維持）。
- 呼び出しは 1 往復で原子的に行う（`hit(key)`＝加算して許否を返す、ログインは `check` と `recordFailure` の 2 操作で、いずれも DO 内で原子的）。
- キーごとの DO インスタンスはウィンドウ終了時刻にアラームでストレージを消去し、状態が無限に残らないようにする。
- DO 呼び出しが失敗した場合は可用性を優先して **fail-open + エラーログ**とする（ログインは PBKDF2 の計算コストで総当たりが抑制されるため）。同期も同様。
- 本番の既存 Worker に DO クラスを追加するデプロイはロールバック不可の変更を含むため、カットオーバー手順書（`docs/deployment.md`）に記載し、ステージングで事前検証する。

## 理由
- 全 isolate で一貫した制限になり、状態は Durable Object のストレージで期限管理される。Void 標準機能で追加インフラ不要。
- Workers Rate Limiting バインディングは期間が 10/60 秒に限られ、「失敗のみ 15 分」を表現できない。

## 影響
- Durable Object へのサブリクエストが 1 回増える（ログイン・同期要求時のみ）。

## 実装時の補足（2026-12-05）
`defineDurableState` はアラーム実行後に状態を書き戻すため、ウィンドウ終了時の `deleteAll()` で消したキーが再保存されてしまう。
そのため `durable-objects/rate-limiter.ts` は Void の `defineDurableObject` でネイティブ Durable Object クラスを定義する（バインディング名 `RATE_LIMITER`、
マイグレーションタグは `void.lock.json` に記録）。dev サーバ上で 5 回失敗→6 回目 429（`Retry-After: 900`）、別 IP は非制限、アラーム後ストレージ空を実測確認済み。
