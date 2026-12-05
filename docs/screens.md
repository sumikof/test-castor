# TMS 画面一覧・画面遷移図

## このドキュメントについて

ユースケース（docs/usecase.md）の全フローを実現するために必要な画面を洗い出し、画面間の遷移関係を定義する。

現設計スペックの UI 定義（§6）は 3 画面のみ（プロジェクト一覧、テストケース一覧、テストケース詳細）。本ドキュメントではユースケースを満たすために必要な全画面を列挙する。API 定義済みだが画面定義が未反映のものは「API定義済み」、設計スペックに未定義の画面は `[※]` で明示する。残る `[※]` は主に MVP 後の拡張機能（ダッシュボード、レポート、セルフサービスパスワードリセット等）に限定される。

> **実装との関係**: 各画面の詳細文書（`docs/screens/**`）の「API 呼び出し」節は、その画面が行う業務操作を `/api/v1` の言葉で書いたもの。
> 実装の UI はブラウザから JSON API を呼ばない。Void のページ（`pages/**`）が SSR し、変更は**プレーンフォームの名前付きアクション**（`POST <ページURL>?<アクション名>`）で受け、
> ページのローダ/アクションが API と同じ業務モジュール（`src/server/**`）を直接呼ぶ（[architecture.md §8](architecture.md#8-ui-パターン)）。
> 「ダイアログ」と書かれた画面（S-07、S-15、S-17、S-19、確認ダイアログ類）は独立した URL を持つページとして実装し、JS の有無にかかわらず同じ動作をする。
> `data-testid` とページ URL・フラッシュ文言は回帰スイート（`tests/regression/`）の契約で、各画面文書の testid 表が正本。

## 実装の対応表（pages と名前付きアクション）

| 画面 | GET（表示） | ページファイル（`pages/`） | POST（名前付きアクション） | 成功時 |
|---|---|---|---|---|
| S-01 初期セットアップ | `/setup` | `setup.*` | `/setup?setup` | 303 `/login?flash=setup_complete` |
| S-02 ログイン | `/login` | `login.*` | `/login?login` | 303 `/projects` |
| ログアウト（全画面のヘッダー） | — | `logout.*`（GET は 404） | `/logout?logout` | 303 `/login` |
| S-06 プロジェクト一覧 | `/projects` | `projects/index.*` | — | — |
| S-07 プロジェクト作成 | `/projects/new` | `projects/new.*` | `/projects/new?create` | 303 `/projects?flash=project_created` |
| S-08 テストケース一覧 | `/projects/:pid/testcases`（フィルタはクエリ） | `projects/[pid]/testcases/index.*` | — | — |
| S-15 一括操作の確認 | `…/testcases/bulk-confirm?action=…&ids[]=…` | `projects/[pid]/testcases/bulk-confirm.*` | `…/bulk-confirm?execute` | 303 一覧（結果は flash） |
| S-09 テストケース作成 | `…/testcases/new` | `projects/[pid]/testcases/new.*` | `…/testcases/new?create` | 303 詳細 `?flash=testcase_created` |
| S-10/12/13/14 詳細・Diff・Gherkin・履歴 | `…/testcases/:id`（`?tab=basic-info\|gherkin\|diff\|history\|identities`） | `projects/[pid]/testcases/[id]/index.*` | — | — |
| S-11 テストケース編集 | `…/testcases/:id/edit` | `projects/[pid]/testcases/[id]/edit.*` | `…/edit?save` | 303 詳細 `?flash=testcase_updated`（machine→human 遷移時は `testcase_ownership_transitioned`）。競合は 200 + `occ-conflict-banner` |
| 状態変更の確認（承認・差し戻し・アーカイブ・復帰） | `…/testcases/:id/status-confirm?to=…` | `projects/[pid]/testcases/[id]/status-confirm.*` | `…/status-confirm?changeStatus` | 303 詳細（flash は遷移ごと。競合は `occ_conflict`） |
| fingerprint 採用（drift 解消）の確認 | `…/testcases/:id/accept-fingerprint-confirm` | `projects/[pid]/testcases/[id]/accept-fingerprint-confirm.*` | `…/accept-fingerprint-confirm?accept` | 303 詳細の Diff タブ |
| S-16 API トークン一覧 | `/projects/:pid/tokens` | `projects/[pid]/tokens/index.*` | — | — |
| S-17 トークン発行・発行結果 | `…/tokens/new` | `projects/[pid]/tokens/new.*` | `…/tokens/new?issue` | **200**（平文を 1 回だけ表示、`Cache-Control: no-store`。リダイレクトしない） |
| トークン失効の確認 | `…/tokens/:id/revoke-confirm` | `projects/[pid]/tokens/[id]/revoke-confirm.*` | `…/revoke-confirm?revoke` | 303 `…/tokens?flash=token_revoked` |
| S-18 ユーザー一覧 | `/admin/users` | `admin/users/index.*` | — | — |
| S-19 ユーザー作成 | `/admin/users/new` | `admin/users/new.*` | `/admin/users/new?create` | 303 `/admin/users?flash=user_created` |
| S-19 ユーザー編集・パスワードリセット | `/admin/users/:id/edit` | `admin/users/[id]/edit.*` | `…/edit?save`, `…/edit?resetPassword` | 303 `/admin/users?flash=user_updated`（role 変更は `user_role_changed`）/ 303 編集画面 `?flash=user_password_reset` |
| S-20 プロフィール・パスワード変更 | `/profile` | `profile.*` | `/profile?changePassword` | 303 `/profile?flash=profile_password_changed` |
| エラー | 403 / 404 / 500 | `_error.*`, `_not-found.*` | — | — |

- 検証エラーはどのアクションも 200 で同じページを再描画し、フィールドの下にエラー（`aria-invalid` + testid `*-error`）と入力値を出す。
- 未ログインは 302 `/login?flash=session_expired`、権限不足は 403 ページ（`page-403-title`）。別オリジンからの POST は 403。
- S-03/S-04（パスワードリセット）、S-05（ダッシュボード）、S-21（レポート）は未実装（ページが無いので 404）。

### 画面文書と実装の testid の差異（修正済み）

回帰スイートの観察（`tests/regression/README.md`）に合わせ、画面文書を実装に揃えた:

| 画面 | 旧記載 | 実装（文書を修正） |
|---|---|---|
| S-08 | `sync-last-time` | `sync-last-time-{origin}`（origin ごと） |
| S-08 | `filter-search` | 未実装 `[※]`（描画されない） |
| S-08 | （記載なし） | `btn-apply-filters`（JS 無しでフィルタを適用する送信ボタン） |
| S-16 | `token-name` / `token-created-at` / `token-last-used` / `token-status` / `token-actions` | 各セルに `-{id}` が付く（`token-name-{id}` 等） |
| S-18 | `user-display-name` / `user-email` / `user-role` / `user-last-login` | 各セルに `-{id}` が付く（`user-email-{id}` 等） |

---

## 画面一覧

全 21 画面。設計スペック定義済み 10 画面、API定義済み 7 画面、未定義 4 画面。

| ID | 画面名 | 種別 | 対応 UC | スペック |
|---|---|---|---|---|
| S-01 | 初期セットアップ | ページ | UC-02 | API定義済み |
| S-02 | ログイン | ページ | UC-03 | API定義済み |
| S-03 | パスワードリセット要求 | ページ | UC-27 | [※] |
| S-04 | パスワードリセット実行 | ページ | UC-27 | [※] |
| S-05 | ダッシュボード | ページ | UC-22 | [※] |
| S-06 | プロジェクト一覧 | ページ | UC-04, UC-29 | 定義済み |
| S-07 | プロジェクト作成 | ダイアログ | UC-04 | 定義済み(一覧内) |
| S-08 | テストケース一覧 | ページ | UC-07〜12,14,16〜19 | 定義済み |
| S-09 | テストケース作成 | ページ | UC-08, UC-09 | API定義済み |
| S-10 | テストケース詳細 | ページ | UC-10,11,13,15,20,21,28 | 定義済み |
| S-11 | テストケース編集 | ページ内モード | UC-10, UC-13 | 定義済み(詳細内) |
| S-12 | 構造化 Diff ビュー | タブ | UC-15 | 定義済み(詳細内) |
| S-13 | Gherkin ビュー | タブ | UC-20 | 定義済み(詳細内) |
| S-14 | 変更履歴 | タブ | UC-21 | 定義済み(詳細内) |
| S-15 | 一括操作確認 | ダイアログ | UC-12 | API定義済み |
| S-16 | API トークン一覧 | ページ | UC-06, UC-24 | 定義済み |
| S-17 | トークン発行結果 | ダイアログ | UC-06 | 定義済み |
| S-18 | ユーザー一覧 | ページ | UC-05, UC-25 | API定義済み |
| S-19 | ユーザー作成・編集 | ダイアログ | UC-05, UC-25 | API定義済み |
| S-20 | プロフィール・パスワード変更 | ページ | UC-26 | API定義済み |
| S-21 | レポート・エクスポート | ページ | UC-23 | [※] |

**種別の定義:**
- **ページ:** 独立した URL を持つ全画面表示
- **タブ:** 親ページ内のタブ切替で表示
- **ダイアログ:** 親ページ上にオーバーレイ表示。操作完了後に閉じる
- **ページ内モード:** 同一ページの表示/編集モード切替

---

## 共通レイアウト

### グローバルヘッダー `[※]`

全認証済みページに共通のヘッダー。

```
┌─────────────────────────────────────────────────────────────┐
│ TMS ロゴ    [ダッシュボード] [プロジェクト]                  │
│                                    [ユーザー管理(admin)]     │
│                                    ○ 田中太郎 ▼             │
│                                      ├ プロフィール         │
│                                      └ ログアウト           │
└─────────────────────────────────────────────────────────────┘
```

- ナビゲーション: ダッシュボード、プロジェクト一覧
- ユーザー管理リンク（admin ロールのみ表示）
- ユーザーメニュー（プロフィール、ログアウト）

### プロジェクトコンテキストヘッダー `[※]`

プロジェクト配下の画面に表示。プロジェクト内のナビゲーション。

```
┌─────────────────────────────────────────────────────────────┐
│ ← プロジェクト一覧    payment-service                       │
│ [テストケース] [API トークン(admin)] [設定(admin)]           │
└─────────────────────────────────────────────────────────────┘
```

### パンくずリスト `[※]`

現在位置を示す。プロジェクト配下の深い階層で特に必要。

```
プロジェクト > payment-service > テストケース > 有効期限切れカードで決済を試みると...
```

### 通知・トースト `[※]`

操作結果のフィードバック。画面右上に一時表示。

- 成功: 「テストケースを承認しました」「トークンを発行しました」
- エラー: 「更新が競合しました。最新の内容を確認してください」（OCC 409）
- 警告: 「このテストケースを編集すると、以後 Discovery による自動更新が停止します」

---

## 各画面の詳細ドキュメント

各画面のワイヤーフレーム、要素カタログ（data-testid・バリデーション・条件付き表示）、API コール、エラー状態の詳細は `docs/screens/` 配下の個別ドキュメントを参照。

| グループ | ディレクトリ | 画面 |
|---|---|---|
| 認証 | [auth/](./screens/auth/) | S-01 初期セットアップ、S-02 ログイン、S-03〜S-04 パスワードリセット |
| メイン | [main/](./screens/main/) | S-05 ダッシュボード、S-06 プロジェクト一覧、S-07 プロジェクト作成 |
| テストケース管理 | [testcase/](./screens/testcase/) | S-08 一覧、S-09 作成、S-10 詳細、S-11 編集、S-12 構造化Diff、S-13 Gherkin、S-14 変更履歴、S-15 一括操作 |
| プロジェクト設定 | [project-settings/](./screens/project-settings/) | S-16 APIトークン一覧、S-17 トークン発行結果 |
| 管理 | [admin/](./screens/admin/) | S-18 ユーザー一覧、S-19 ユーザー作成・編集、S-20 プロフィール、S-21 レポート |

---

## 画面遷移図

### 全体遷移図

```mermaid
flowchart TD
    subgraph 認証
        S01[S-01 初期セットアップ]
        S02[S-02 ログイン]
        S03[S-03 パスワード\nリセット要求]
        S04[S-04 パスワード\nリセット実行]
    end

    subgraph メイン
        S05[S-05 ダッシュボード]
        S06[S-06 プロジェクト一覧]
        S07[S-07 プロジェクト作成]
    end

    subgraph テストケース管理
        S08[S-08 テストケース一覧]
        S09[S-09 テストケース作成]
        S10[S-10 テストケース詳細]
        S11[S-11 テストケース編集]
        S12[S-12 構造化Diff]
        S13[S-13 Gherkin]
        S14[S-14 変更履歴]
        S15[S-15 一括操作確認]
    end

    subgraph プロジェクト設定
        S16[S-16 APIトークン一覧]
        S17[S-17 トークン発行結果]
    end

    subgraph 管理
        S18[S-18 ユーザー一覧]
        S19[S-19 ユーザー作成・編集]
        S20[S-20 プロフィール]
        S21[S-21 レポート]
    end

    %% 認証フロー
    S01 -->|セットアップ完了| S02
    S02 -->|ログイン成功| S05
    S02 -->|パスワード忘れ| S03
    S03 -->|メール送信| S02
    S04 -->|リセット完了| S02

    %% メインナビゲーション
    S05 -->|プロジェクト選択| S08
    S05 <-->|ナビ| S06
    S06 -->|プロジェクト選択| S08
    S06 -->|新規作成| S07
    S07 -->|作成完了| S06

    %% テストケースフロー
    S08 -->|行クリック| S10
    S08 -->|新規作成| S09
    S08 -->|一括操作| S15
    S09 -->|作成完了| S10
    S10 -->|編集| S11
    S10 -->|タブ切替| S12
    S10 -->|タブ切替| S13
    S10 -->|タブ切替| S14
    S11 -->|保存/キャンセル| S10
    S15 -->|実行/キャンセル| S08

    %% プロジェクト設定
    S08 <-->|設定タブ| S16
    S16 -->|発行| S17
    S17 -->|閉じる| S16

    %% 管理
    S05 <-->|ナビ| S18
    S18 -->|追加/編集| S19
    S19 -->|完了| S18
    S05 <-->|ナビ| S21
    S05 -->|ユーザーメニュー| S20
```

### ユースケース別遷移フロー

#### フロー A：初回導入（UC-02 → UC-06）

```
S-01 初期セットアップ
  ↓ セットアップ完了
S-02 ログイン
  ↓ ログイン成功
S-05 ダッシュボード
  ↓ プロジェクト一覧へ
S-06 プロジェクト一覧
  ↓ 新規作成
S-07 プロジェクト作成ダイアログ
  ↓ 作成完了
S-06 プロジェクト一覧
  ↓ プロジェクト選択
S-08 テストケース一覧
  ↓ 設定タブ
S-16 APIトークン一覧
  ↓ 発行
S-17 トークン発行結果ダイアログ
```

#### フロー B：Discovery 取り込み → レビュー → 承認（UC-07 → UC-11）

```
S-02 ログイン
  ↓
S-05 ダッシュボード（未レビュー: 28件 をクリック）
  ↓
S-08 テストケース一覧（status=draft, ownership=machine でフィルタ済み）
  ↓ テストケース選択
S-10 テストケース詳細（machine 所有の draft）
  ↓ 編集ボタン
S-11 テストケース編集（machine→human 遷移の警告表示）
  ↓ 保存
S-10 テストケース詳細（human 所有に遷移済み）
  ↓ ステータスを approved に変更
S-10 テストケース詳細（approved）
  ↓ ← 一覧に戻る
S-08 テストケース一覧（次のテストケースへ）
```

#### フロー C：drift 検知 → 対応（UC-14 → UC-15）

```
S-05 ダッシュボード（drift: 3件 をクリック）
  ↓
S-08 テストケース一覧（drift=あり でフィルタ済み）
  ↓ テストケース選択
S-10 テストケース詳細（drift バッジ表示）
  ↓ 構造化Diff タブ
S-12 構造化Diffビュー（canonical vs 最新観測の差分表示）
  ↓ 判断分岐
  ├─ コード側が正しい場合: accept-fingerprint → drift 解消 → S-10
  ├─ テスト仕様の更新が必要: S-11 編集 → 保存 → accept-fingerprint → S-10
  └─ コード側がバグ: そのまま S-08 に戻る
```

#### フロー D：stale 検知 → アーカイブ（UC-16）

```
S-05 ダッシュボード（stale: 4件 をクリック）
  ↓
S-08 テストケース一覧（stale=あり でフィルタ済み）
  ↓ テストケース選択
S-10 テストケース詳細（stale バッジ表示、origin ドリルダウン）
  ↓ 判断分岐
  ├─ テスト不要: アーカイブボタン → archived → S-08
  ├─ リネーム: S-08 に戻り新テストケースを探す → 旧をアーカイブ
  └─ 一時的: そのまま S-08 に戻る（次の同期で自動解除を待つ）
```

#### フロー E：一括承認（UC-12）

```
S-08 テストケース一覧
  ↓ フィルタ設定（status=draft, category=normal）
  ↓ 全選択チェックボックス
  ↓ 一括操作メニュー「承認」
S-15 一括操作確認ダイアログ（15件を承認しますか？）
  ↓ 実行
S-08 テストケース一覧（トースト: 15件を承認しました）
```

---

## 設計スペックとの差分

### 画面の API 対応状況

設計スペック §6 の 3 画面に対して追加した画面と、それぞれの API 定義状況。

| 区分 | 追加画面 | 必要性 | API 対応 |
|---|---|---|---|
| **MVP 必須** | S-01 初期セットアップ | 初回の admin 作成手段がない | `POST /api/v1/setup` |
| **MVP 必須** | S-02 ログイン | 認証が存在する以上ログイン画面は必須 | `POST /api/v1/auth/login` |
| **MVP 必須** | S-09 テストケース作成 | 手動登録（UC-08）の UI | `POST .../testcases` |
| **MVP 必須** | S-16 API トークン一覧 | §5.1a で API 定義済みだが UI 導線がない | `GET/POST .../tokens` |
| **MVP 必須** | S-17 トークン発行結果 | 平文の 1 回限り表示に専用 UI が必要 | `POST .../tokens` レスポンス |
| **MVP 必須** | S-18 ユーザー一覧 | User を第一級で持つ以上、管理 UI が必要 | `GET /api/v1/users` |
| **MVP 必須** | S-19 ユーザー作成・編集 | チームメンバーの追加手段がない | `POST/PATCH /api/v1/users` |
| **MVP 推奨** | S-15 一括操作確認 | 大量テストケースの効率的処理 | `POST .../testcases/bulk` |
| **MVP 推奨** | S-20 プロフィール・パスワード変更 | パスワード変更の導線 | `PATCH /api/v1/auth/password` |
| **MVP 後** | S-05 ダッシュボード | 一覧のフィルタで代替可。規模拡大時に必要 | `[※]` UI 専用集計 API 未定義 |
| **MVP 後** | S-21 レポート・エクスポート | 品質メトリクスの可視化 | `[※]` 集計・エクスポート API 未定義 |
| **MVP 後** | S-03, S-04 パスワードリセット | 管理者手動リセットで代替可 | `[※未実装]` `POST .../password-reset-request` |

### 既存画面への機能追加

| 画面 | 追加要素 | 理由 | API 対応 |
|---|---|---|---|
| S-08 テストケース一覧 | 所有権・drift・stale・target フィルタ | ユースケース上不可欠なフィルタ条件 | `GET .../testcases?ownership=&drift=&target=` |
| S-08 テストケース一覧 | チェックボックス + 一括操作バー | 大量取り込み結果の効率的処理 | `POST .../testcases/bulk` |
| S-08 テストケース一覧 | 同期結果サマリー | 再同期後に何が変わったかの把握手段 | `GET .../sync/status` の `last_summary` |
| S-10 テストケース詳細 | Identity 情報タブ | per-origin の stale 状態確認 | `GET .../testcases/:id/identities` |
| S-10 テストケース詳細 | 復帰ボタン（archived → draft） | アーカイブからの復帰操作 | `PATCH .../testcases/:id` (status) |
| S-10 テストケース詳細 | 構造化 Diff | canonical vs 最新観測の差分表示 | `GET .../testcases/:id/diff` |
| S-11 テストケース編集 | machine→human 遷移の警告 | 不可逆遷移の意図しない発動を防止 | `PATCH .../testcases/:id` (ownership) |
| S-12 構造化 Diff ビュー | accept-fingerprint | drift 解消操作 | `POST .../testcases/:id/accept-fingerprint` |
| S-13 Gherkin ビュー | コピー・エクスポートボタン | 仕様書としての共有に必要 | `GET .../testcases/:id?format=gherkin` |

### 共通要素の追加（UI 設計のみ）

API エンドポイント不要の純粋な UI 要素。

| 要素 | 理由 | 状況 |
|---|---|---|
| グローバルヘッダー・ナビゲーション | 画面間の遷移導線 | UI 設計済み |
| プロジェクトコンテキストヘッダー | プロジェクト内のタブナビゲーション | UI 設計済み |
| パンくずリスト | 深い階層での現在位置表示 | UI 設計済み |
| 通知・トースト | 操作結果のフィードバック（成功、OCC 競合、警告） | UI 設計済み |
