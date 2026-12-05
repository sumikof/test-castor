# ADR-0012 初期セットアップを一度きりの秘密 `SETUP_TOKEN` で保護する

- 状態: Accepted（2026-12-05、改善サイクル 3 の C3-01）

## 状況
初期セットアップ（`/setup`、`POST /api/v1/setup`）は組織が 0 件の間は無認証で、最初に呼んだ者が管理者になる（旧仕様 feature-inventory §3.11、SEC-10）。
セットアップはセッションを作らないので `SESSION_SIGNING_KEYS` が未設定でも成功する。GitHub Actions からのデプロイ（`deploy.yml`）で
workers.dev の公開 URL ができると、運用者がセットアップするまでの間に第三者が組織と管理者を先取りできる（`docs/quality/cycle-3-evaluation.md` C3-01）。
リポジトリは公開されているので、Worker 名（`tms-web-service`）から URL を推測することも難しくない。

## 決定
- Worker secret `SETUP_TOKEN` を新設する。組織が 0 件の間、セットアップ要求はこの値を提示しなければならない。
  - API: ヘッダ `X-Setup-Token: <値>`。無い・不一致・サーバ側未設定はいずれも **403 `FORBIDDEN`**（既存コード。新しいエラーコードは足さない、ADR-0007）。
    判定は本文の検証より前に行う（未認証の相手に 422 の詳細を返さない）。
  - ページ: フォーム欄 `setup_token`（`data-testid="setup-token"`、`type="password"`）。不一致・未入力・未設定はその欄のフィールドエラーとして
    200 で再描画する（他の欄と同じ PRG + `ValidationError` パターン。入力値は再表示しない）。
  - 組織が既にあるときは従来どおり（API は本文が正しければ 409 `SETUP_ALREADY_COMPLETE`・不正なら 422、`/setup` の GET は `/login` へ 302、アクションは 303 `/login?flash=setup_already_complete`）。
    トークンの有無に関係なく同じ応答なので、セットアップ後に secret を消してもよい。
- **fail-closed・開発用フォールバックなし**: `SETUP_TOKEN` が未設定・空白・32 バイト未満なら、どのビルド（dev・preview・本番）でもセットアップを拒否する
  （`src/server/config.ts` `getSetupToken()`）。`SESSION_SIGNING_KEYS`（SC-20）と同じ方針。
  ローカルでは `compose.yaml` の既定値、`tests/regression/run.sh`・`tests/security/probe.sh` がそれぞれ専用の値を dev サーバに渡し、テストにも同じ値を渡す。
  ホストの `npm run dev` は `.env` に `SETUP_TOKEN` を書く（Docker の開発用シードを使うならセットアップ自体が不要）。
- 比較は両方を SHA-256 にしてから定数時間比較する（`src/server/setup.ts` `verifySetupToken()`。長さも漏らさない）。前後の空白は無視する（コピー&ペースト）。
- `env.ts` では optional 宣言（Void 1.13 の dev の不具合: 必須キーに `.env` の値があると `vite dev` が落ちる）。そのため `void deploy` は未設定を検出しないが、
  未設定ならセットアップできないだけで、先取りの危険は生じない（fail-closed）。

## 理由
- デプロイの順序や速さ（「公開したらすぐセットアップ」）に頼らずに、先取りを構造的に防げる。Worker secret 1 つで足り、追加のインフラが要らない。
- 秘密を知っているのは `void secret put` を実行した運用者だけ。総当たりは 32 バイト以上の値に対して現実的でない。
- 既存の 403 `FORBIDDEN` と既存のフォームエラーの仕組みで表現でき、外部契約（エラーコード列挙）を増やさない。

## 却下した代替案
- **dev ビルドでは不要にする**（`import.meta.env.DEV` で分岐）: 回帰スイート（dev サーバに対して流す）で拒否経路を黒箱検証できなくなり、
  本番と dev で挙動が分かれる。値を渡す側（compose・run.sh・probe）の変更は数行で済む。
- **初回だけ `workers_dev: false` / Cloudflare Access の背後で公開し、セットアップ後に開く**: 手順に依存し、設定を戻し忘れる・戻す前に公開される余地が残る。
  Cloudflare 側の設定はリポジトリで検証できない。
- **招待リンク・メール確認フロー**（R-14）: 単一組織・一度きりの操作に対して過剰。
- **ヘッダではなく JSON 本文に `setup_token` を足す**: 本文スキーマ（`setupInput`）と文書の契約が変わり、本文検証より先に判定できない。

## 影響（意図的な仕様変更 SC-30）
- `POST /api/v1/setup` は組織 0 件の間 `X-Setup-Token` が必須（無い・誤り → 403 `FORBIDDEN`）。`/setup` 画面に「セットアップトークン」欄
  （`setup-token`、`setup-token-hint`、`setup-token-error`）が増える。
- 運用者はデプロイ後・セットアップ前に `void secret put SETUP_TOKEN` を行う（`docs/deployment.md` §3・§9）。値を知らない者はセットアップできない。
- 旧実装に対する回帰スイートの実行（`run-against-legacy.sh`）では `TMS_SETUP_TOKEN` を設定しないこと（拒否の検査は skip される）。UI の `setup-token` 欄は旧実装に無い。
