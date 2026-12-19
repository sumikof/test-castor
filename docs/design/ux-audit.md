# UX 監査（UI/UX リデザインの前提資料）

対象: `pages/**`、`src/ui/**`（`app.css` 含む）、`docs/screens*.md`、`docs/usecase.md`、`tests/regression/ui/**`（2026-12 時点の main）。
目的: リデザインで**守るべき契約**と**直すべき問題**を一枚にまとめる。コードは変更していない。

---

## 1. プロダクトと利用者

**目的**: 衛星サービス（Discovery 等）がコードから抽出したテストケースを構造化（title / target / category / Given・When・Then / parameters / tags）して保管し、
人がレビュー・承認し、コード側の変化（drift）や消失（stale）を追う。Agentic QA のハブ。

| ロール | 権限（`src/domain/rbac.ts` の `CAPABILITY_MIN_ROLE`） | 画面上の差 |
|---|---|---|
| admin | 全部 + `project.write` + `token.manage` + `user.manage` | 「新規プロジェクト」、`nav-admin-users`、`nav-tokens` / `nav-settings` |
| editor | `testcase.write`（作成・編集・状態変更・一括・drift 解消） | 「+ 新規作成」、行チェックボックス・一括バー、ステータス `<select>`、編集・アーカイブ・復帰、drift 受け入れ |
| viewer | 読み取りのみ | ステータスはバッジ（`<span>`）、チェックボックス無し、操作ボタン無し |

**主要タスク（頻度の高い順、usecase.md より）**
1. **機械取り込み分のレビュー**（UC-10/17）: 一覧で `status=draft & ownership=machine` → 詳細で内容確認 → 承認 / 編集。
2. **承認**（UC-11）: 詳細のステータス select で approved → 確認ダイアログ。
3. **一括承認・アーカイブ・復帰**（UC-12）: 一覧でチェック → 一括メニュー → 確認。
4. **drift 解消**（UC-15）: drift バッジ → 構造化 Diff タブ → 「この観測を正として受け入れる」または編集。
5. **stale 対応**（UC-16）: stale バッジ → Identity タブで origin 確認 → アーカイブ。
6. **検索・絞り込み**（UC-18/19）: target 部分一致、状態・カテゴリ・所有権・drift・stale。
7. Gherkin コピー（UC-20）、変更履歴（UC-21）。
8. 低頻度: 手動作成（UC-08/09）、トークン発行・失効（UC-06/24）、ユーザー管理（UC-05/25）、パスワード変更（UC-26）、初期セットアップ（UC-02）。

未実装（404）: S-03/04 パスワードリセット、S-05 ダッシュボード、S-21 レポート。

---

## 2. 画面ごとの現状

共通: `pages/layout.tsx` = スキップリンク「本文へスキップ」→ `GlobalHeader`（ログイン時のみ）→ `<main id="main" data-testid="main">`。
`PageFrame` = （プロジェクト配下なら）`ProjectContextHeader` → （あれば）`Breadcrumb` → `Toast`（`?flash=`）→ 本文。
「ダイアログ」は全部**独立 URL のページ**で、背景に親ページを丸ごと SSR し、その上に `.dialog-backdrop` を重ねる（JS 無しで動く）。
タイトルは `%s - TMS`、`<html lang="ja">`。

### 2.1 認証系
| 画面 / URL | 表示内容・操作 | 状態 |
|---|---|---|
| S-01 `/setup`（未セットアップ時は全 URL がここへ） | `.auth-card`、h1「TMS セットアップ」。セットアップトークン(password, hint)・組織名・管理者メール・パスワード・パスワード確認・表示名。ボタン「セットアップ開始」。action `?setup` | フィールド下エラー（クライアントは blur で、サーバは 200 再描画）。トークンは再表示しない。成功 → `/login?flash=setup_complete` |
| S-02 `/login` | ロゴ画像 `/logo.svg`、h1「TMS ログイン」、メール・パスワード、注記「パスワードを忘れた場合は管理者に…」、「ログイン」。action `?login` | 失敗: `role="alert"` の `login-error`（メールは保持）。未ログインで保護ページ → `?flash=session_expired` |
| ログアウト | ヘッダのユーザーメニュー内 `<form method=post action="/logout?logout">` | → `/login` |
| 403 / 404 / 500 | `.auth-card` / `.empty-state` に見出し + 一文 | 404 は「プロジェクト一覧へ戻る」リンク |

### 2.2 S-06 プロジェクト一覧 `/projects`（+ S-07 `/projects/new`）
- h1「プロジェクト一覧」、admin のみ「新規プロジェクト」（`<Link>`）。
- 表: 名前（リンク → テストケース一覧）/ リポジトリ（外部リンク `target=_blank`、無ければ「—」）/ テスト数。行単位の他情報（draft・drift 件数など）は無い。
- 空: 「プロジェクトがありません」+ admin のみ「最初のプロジェクトを作成しましょう」。
- S-07 ダイアログ: プロジェクト名（必須）・リポジトリ URL（任意、`type=url`）、キャンセル / ✕ / 作成。action `?create` → `/projects?flash=project_created`。

### 2.3 S-08 テストケース一覧 `/projects/:pid/testcases`
- コンテキストヘッダ「← プロジェクト一覧」+ プロジェクト名 + nav（テストケース / admin: API トークン・設定〔同じ URL〕）。
- ページヘッダ: 「← {プロジェクト名}」（→ `/projects`）+ editor 以上「+ 新規作成」。**h1 は visually-hidden**。
- 同期サマリー（origin がある時のみ）: origin ごとに「最終同期: 日時（新規 n / 変更 n / stale n）」、集計リンク「新規: n件」(→ `status=draft&ownership=machine`)・「drift: n件」(→ `drift=true`)・「stale: n件」(→ `is_stale=true`)。
- フィルタ（GET フォーム `role=search`）: ステータス / カテゴリ / 所有権 / drift(あり・なし) / stale(あり・なし) の `<select>`（先頭「すべて」= `all`）+ target 検索 + 「絞り込む」。JS 有効時は select 変更で即適用。下に「フィルタをクリア」リンク。
- 「該当件数: N件」。
- 一括バー（editor 以上かつ行あり）: 全選択チェック（JS 無しは disabled）、「選択中: N件」、「承認 ▼」ボタン → メニュー（承認 / アーカイブ / 復帰。JS 無しは常時表示）。GET で `bulk-confirm` へ。
- 表: [選択] / タイトル（リンク、320px で省略）/ target / カテゴリ（短縮ラベル「正常・異常・境界・エラー」）/ ステータス（英語 enum バッジ + 所有権絵文字 👻/👤 + ⚡drift + 🔺stale）/ 更新日時（相対表記）。並べ替え無し。
- ページ送り: 「先頭に戻る」（2 ページ目以降）・「次へ」（最終ページは `aria-disabled` の span）。既定 20 件、`?limit=`、`?cursor=`。
- 空: 未絞り込み「テストケースがありません」+「最初のテストケースを作成しましょう」/ 絞り込み時「該当するテストケースがありません」。
- 一括結果トースト `?flash=bulk_result&action=&updated=&skipped=&errors=` →「N件のテストケースを承認しました」等。

### 2.4 S-15 一括確認 `…/testcases/bulk-confirm?action=&ids[]=`
一覧（同じクエリ）を背景に、ダイアログ「一括操作の確認」:「N 件のテストケースを」「『承認』しますか？」、警告リスト（approve: 所有権 machine→human、自動更新停止 / archive: データは削除されない / restore: draft に戻り再レビュー）、キャンセル・実行（POST `?execute`）。

### 2.5 S-09 テストケース作成 `…/testcases/new`
パンくず（プロジェクト > 名前 > テストケース > 新規作成）、h1「テストケース作成」。タイトル*・対象（hint 例）・カテゴリ select・Given*・When*・Then*（textarea）・
パラメータ fieldset（name / inputs(JSON) / expected の行、「+ 行を追加」「削除」。JS 無しは `<noscript>` の空行 1 つ）・メタデータ fieldset（タグチップ、Enter/「+ 追加」）。
キャンセル（リンク）/ 作成。`form-error` 全体エラー。成功 → 詳細 `?flash=testcase_created`。

### 2.6 S-10/12/13/14 詳細 `…/testcases/:id?tab=`
- パンくず、「← テストケース一覧」、h1 タイトル。
- ステータス行: editor 以上は `<select id=select-status>`（遷移可能な状態のみ。JS 有効時は変更で確認ページへ遷移、JS 無しは「変更」ボタン）/ viewer はバッジ。所有権「👻 machine / 👤 human」、⚡ drift、🔺 {origin}。
- 操作（editor 以上）: 編集・アーカイブ（非 archived）/ 復帰（archived）。**「承認」は select の中にしか無い。**
- タブ（リンク、`?tab=`）: 基本情報 / Gherkin / 構造化Diff（drift 時「●」）/ 変更履歴 / Identity情報。
  - 基本情報: 対象・カテゴリ・Given/When/Then（h2）・パラメータ表・メタデータ（タグ）・作成元・信頼度・ソース参照・作成/更新日時（UTC）・バージョン。
  - Gherkin: Feature/Scenario(Outline)/Given/When/Then 行 + Examples 表、「クリップボードにコピー」（JS 時のみ表示）。
  - 構造化Diff: drift 無し →「現在 drift は発生していません」+ canonical。drift 有り → ヘッダ文・origin・観測日時・Given/When/Then/Parameters ごとに `- 旧` / `+ 新` または「(変更なし)」、editor 以上「この観測を正として受け入れる」。
  - 変更履歴: 日時・🤖/👤・actor・操作バッジ（作成/更新/ステータス変更/取り込み）・差分（field: before → after）、「もっと見る」。
  - Identity: origin / external_ref / stale / 最終観測 の表、空文言。
- 確認ページ（DetailShell + ダイアログ）: `status-confirm?to=`（承認 / 差し戻し / アーカイブ / 復帰。POST `?changeStatus`、競合 → `?flash=occ_conflict`）、`accept-fingerprint-confirm`（「drift の解消」、POST `?accept`）。

### 2.7 S-11 編集 `…/testcases/:id/edit`
- machine 所有: まず警告ダイアログ「編集の確認」（キャンセル / 編集を続ける → `?confirmed=1`）。背景は基本情報。
- フォーム: DetailShell 内（タブはどれも非アクティブ）、「バージョン: N」、S-09 と同じ項目（`edit-` 接頭辞）、キャンセル / 保存（POST `?save`）。
- 競合: 200 + `occ-conflict-banner`「他のユーザーが先に更新しました…」+「最新の内容を読み込む」。成功 → `testcase_updated` / `testcase_ownership_transitioned`（warn）。

### 2.8 S-16/17 API トークン `/projects/:pid/tokens`（admin）
h1「API トークン」、「+ 発行」。表: 名前 / 作成日 / 最終使用（未使用）/ 状態（有効・失効済みバッジ）/ 操作（失効）。注記「※ トークンの平文は発行時に1回だけ表示されます」。
`tokens/new`: 発行ダイアログ（トークン名）→ POST `?issue` は **200 で結果ダイアログ**（警告・平文 `<code>`・コピー・名前・プロジェクト・「閉じる」= 通常 `<a>` で `?flash=token_issued`）。結果ダイアログは ✕/Escape 無し。
`tokens/:id/revoke-confirm`: 「トークン「名前」を失効させますか？…」キャンセル / 失効 → `flash=token_revoked`。

### 2.9 S-18/19 ユーザー管理 `/admin/users`（admin）
h1「ユーザー管理」、「+ 追加」。表: 表示名（リンク → 編集）+ 自分の行に「あなた」/ メール / ロール（管理者・編集者・閲覧者バッジ）/ 最終ログイン（無ければ「—」）。
`new`: メール・表示名・ロール select（値・表示とも英語 `admin/editor/viewer`、既定 editor）・初期パスワード → 追加。
`:id/edit`: メール（読み取り専用）・表示名・ロール（自分は disabled + hint）・ロール変更警告（変更時のみ表示）→ 保存。`<details>`「パスワードリセット」内に新パスワード + 実行。無効化ボタン（disabled「未実装」）。

### 2.10 S-20 プロフィール `/profile`
h1「プロフィール」、`<dl>` 表示名・メール・ロール。h2「パスワード変更」: 現在・新規（「8文字以上」ポリシー表示が満たすと緑）・確認 → 変更（`?changePassword` → `flash=profile_password_changed`）。

---

## 3. 回帰スイートの契約（リデザインで壊してはいけないもの）

正本: `docs/screens/**` の testid 表と `tests/regression/ui/*.spec.ts`。Playwright は `getByTestId` のみをセレクタに使う（`getByRole`・ラベル・CSS クラスによる検索は無い）が、
以下のとおり**要素型・テキスト・属性・URL**にも依存している。設定: Desktop Chrome（1280×720）、`locale ja-JP`、`timezoneId UTC`、workers 1。

### 3.1 testid 一覧（`{id}` は動的）
- **共通**: `global-header` `global-header-logo` `global-nav` `nav-projects` `nav-admin-users` `user-menu` `user-menu-toggle` `user-menu-profile` `logout-form` `user-menu-logout` `main`
  `project-context-header` `project-context-back` `project-context-name` `project-context-nav` `nav-testcases` `nav-tokens` `nav-settings` `breadcrumb` `breadcrumb-item-{i}` `toast`
  `dialog-overlay`（既定の背景）`page-403-title` `page-403-message` `page-404-title` `page-error-title` `page-error-message`
- **S-01**: `setup-title` `setup-form` `setup-token` `setup-token-hint` `setup-org-name` `setup-admin-email` `setup-admin-password` `setup-admin-password-confirm` `setup-admin-display-name` `setup-submit` と各 `*-error`
- **S-02**: `login-logo` `login-title` `login-error` `login-form` `login-email` `login-password` `login-forgot-password` `login-submit`（+ `login-email-error` `login-password-error`）
- **S-06/07**: `page-title` `project-create-button` `project-empty-state` `project-empty-create` `project-table` `project-table-header-{name,repo,count}` `project-row-{id}` `project-name-{id}` `project-repo-{id}` `project-testcase-count-{id}`
  `project-create-dialog` `project-create-dialog-title` `project-create-dialog-close` `project-create-form` `project-name-input` `project-name-label` `project-name-error` `project-repo-input` `project-repo-label` `project-repo-hint` `project-repo-error` `project-create-cancel` `project-create-submit`
- **S-08**: `link-back-to-project` `project-name` `btn-create-testcase` `testcase-list-section` `sync-summary` `sync-last-time-{origin}` `sync-new-count` `sync-drift-count` `sync-stale-count`
  `filter-form` `filter-status` `filter-category` `filter-ownership` `filter-drift` `filter-stale` `filter-target` `btn-apply-filters` `btn-clear-filters` `testcase-count`
  `bulk-bar` `checkbox-select-all` `selected-count` `btn-bulk-action` `bulk-action-{approve,archive,restore}` `testcase-table` `th-{title,target,category,status,updated}`
  `testcase-row-{id}` `checkbox-row-{id}` `cell-title-{id}` `cell-target-{id}` `cell-category-{id}` `cell-status-{id}` `cell-ownership-{id}` `badge-drift-{id}` `badge-stale-{id}` `cell-updated-{id}`
  `pagination` `link-back-to-top` `btn-next-page` `empty-state` `empty-state-create` `empty-state-filtered`
- **S-15**: `bulk-confirm-dialog` `bulk-confirm-title` `bulk-confirm-count` `bulk-confirm-action-name` `bulk-confirm-warning-{ownership,auto-update,archive,restore}` `bulk-confirm-form` `bulk-confirm-cancel` `bulk-confirm-execute`
- **S-09/S-11 フォーム**（S-11 は全部 `edit-` 接頭辞）: `page-title` `form-error` / `edit-form-error` `testcase-create-form` / `testcase-edit-form` `input-title` `error-title` `input-target` `hint-target` `error-target` `select-category` `error-category`
  `textarea-{given,when,then}` `error-{given,when,then}` `section-parameters` `param-row-{i}` `param-name-{i}` `param-inputs-{i}` `param-expected-{i}` `error-param-inputs-{i}` `error-param-expected-{i}` `btn-param-remove-{i}` `btn-param-add`
  `section-metadata` `tag-{value}` `input-tags` `btn-tag-add` `btn-cancel` `btn-create` / `edit-btn-cancel` `edit-btn-save`
  S-11 固有: `testcase-edit-mode` `edit-display-version` `occ-conflict-banner` `btn-reload-latest` `dialog-machine-warning`（**オーバーレイ**の testid）`machine-warning-dialog` `machine-warning-text` `machine-warning-btn-cancel` `machine-warning-btn-continue`
- **S-10 詳細**: `link-back-to-list` `testcase-title` `status-select-form` `select-status` `display-ownership` `badge-drift` `badge-stale` `btn-edit` `btn-archive` `btn-restore` `tab-bar` `tab-{basic-info,gherkin,diff,history,identities}` `tab-panel`
  基本情報: `testcase-basic-info` `display-target` `display-category` `display-given` `display-when` `display-then` `display-parameters` `param-display-row-{i}` `display-metadata` `display-tag-{t}` `display-origin` `display-confidence` `display-source-ref` `display-created-at` `display-updated-at` `display-version`
  Gherkin: `gherkin-tab-content` `gherkin-content`（`data-raw` 属性に全文）`gherkin-feature` `gherkin-scenario` / `gherkin-scenario-outline` `gherkin-given` `gherkin-when` `gherkin-then` `gherkin-examples` `btn-copy-gherkin`
  Diff: `diff-tab-content` `diff-no-drift` `canonical-{given,when,then,parameters}` `diff-header` `diff-origin` `diff-observed-at` `diff-section-{given,when,then,parameters}` `diff-line-removed` `diff-line-added` `diff-no-change` `btn-accept-fingerprint`
  履歴: `history-tab-content` `history-empty` `history-list` `history-entry` `history-datetime` `history-actor-icon` `history-actor` `history-action` `history-initial-import` `history-delta` `history-delta-field` `history-delta-before` `history-delta-after` `btn-load-more-history` `history-loading`
  Identity: `identity-tab-content` `identity-empty` `identity-table` `identity-row-{id}` `identity-origin-{id}` `identity-ref-{id}` `identity-stale-{id}` `identity-last-seen-{id}`
  確認: `dialog-confirm-{approve,revert,archive,restore}` `status-confirm-form` `dialog-confirm-accept-fp` `accept-fingerprint-confirm-form` `btn-dialog-cancel` `btn-dialog-confirm`
- **S-16/17**: `token-list-title` `token-issue-button` `token-list-empty` `token-table` `token-row-{id}` `token-name-{id}` `token-created-at-{id}` `token-last-used-{id}` `token-status-{id}` `token-actions-{id}` `token-revoke-button-{id}` `token-list-note`
  `token-issue-dialog` `token-issue-title` `token-issue-dialog-close` `token-issue-form` `token-issue-name-input` `token-issue-name-error` `token-issue-cancel` `token-issue-submit`
  `token-result-dialog` `token-result-title` `token-result-warning` `token-result-plaintext` `token-result-copy` `token-result-name` `token-result-project` `token-result-close`
  `token-revoke-confirm-dialog` `token-revoke-confirm-message` `token-revoke-confirm-form` `token-revoke-confirm-cancel` `token-revoke-confirm-execute`
- **S-18/19**: `user-list-title` `user-add-button` `user-list-empty` `user-table` `user-row-{id}` `user-row-current` `user-display-name-{id}` `user-email-{id}` `user-role-{id}` `user-last-login-{id}`
  `user-create-dialog` `user-edit-dialog` `user-dialog-title` `user-create-dialog-close` `user-edit-dialog-close` `user-create-form` `user-edit-form` `user-email-input` `user-email-error` `user-email-readonly` `user-display-name-input` `user-display-name-error`
  `user-role-select` `user-role-change-warning` `user-password-input` `user-password-error` `user-dialog-cancel` `user-dialog-submit-create` `user-dialog-submit-edit`
  `user-password-reset-disclosure` `user-password-reset-button` `user-reset-password-form` `user-reset-password-input` `user-reset-password-error` `user-reset-password-cancel` `user-reset-password-submit` `user-disable-button`
- **S-20**: `profile-title` `profile-display-name` `profile-email` `profile-role` `password-change-heading` `password-change-form` `password-current-input` `password-current-error` `password-new-input` `password-new-error` `password-policy-length` `password-confirm-input` `password-confirm-error` `password-change-submit`

### 3.2 testid 以外の依存（要素型・属性・テキスト）
**要素型・操作**
- `select-status` `filter-*`（target 以外）`select-category` / `edit-select-category` `user-role-select` は **ネイティブ `<select>`**（`selectOption` / `toHaveValue`）。option の **value** が契約: 状態 `draft|approved|archived`、カテゴリ `normal|abnormal|boundary|error_handling`、所有権 `machine|human`、フィルタ先頭 `all`、ロール `admin|editor|viewer`。
- archived のとき `select-status` に `option[value="approved"]` が**無い**こと。viewer では `select-status` が select **ではない**（`select[data-testid="select-status"]` が 0）かつテキストが厳密に `draft`。
- JS 無し: `status-select-form` の中に `button[type="submit"]` があり、押すと確認ページへ（GET フォーム）。JS 有効時は select 変更だけで確認ダイアログが出る（ボタンは hidden）。
- `checkbox-row-{id}` `checkbox-select-all` は `<input type=checkbox>`（`.check()`）。**viewer の一覧ページには `input[type="checkbox"]` が 1 つも無いこと**（フィルタ等をチェックボックスで作ると壊れる）。
- `btn-bulk-action` は選択 0 件で `disabled`、選択後 enabled、クリックで `bulk-action-*` が出る（クリック可能な要素）。
- `user-password-reset-button` クリックで `user-reset-password-input` が見える（現状 `<details><summary>`）。`user-role-change-warning` は select 変更で表示 / 非表示（`toBeHidden` = DOM にあって非表示でもよい）。
- `user-role-select` は自分の行で `disabled`。新規時の既定値 `editor`。
- `input-tags` で Enter → チップ `tag-{value}` 追加（フォーム送信しない）。`filter-target` で Enter → フォーム適用（URL に `target=`）。
- 遷移系は `<a href>`（JS 無しでクリック遷移）: `project-create-button` → `/projects/new`、`btn-create-testcase` → `…/new`、`user-display-name-{id}` → 編集ダイアログ、`tab-*`、`sync-*-count`、`btn-next-page`、`link-back-to-top`、`btn-clear-filters`、`btn-edit`、`btn-archive`、`btn-restore`、`btn-accept-fingerprint`、`btn-reload-latest`、`token-revoke-button-{id}`、各キャンセル。
- `token-result-close` は**ドキュメント全体の再読込**（`page.content()` に平文が残らないこと）。
- `*-error` 要素はエラーが無くても **DOM に存在**（`toBeEmpty()` は要素が無いと失敗）。
- `btn-create`（ほか POST の submit）は class `btn` を持つ: 送信中 `is-loading` クラス + `aria-busy`、フォームに `data-submitting`、15 秒で解除（60 spec が DOM を直接読む）。二重クリックで 1 件のみ作成。

**テキスト（完全一致 = toHaveText / 部分一致 = toContainText）**
- 完全一致: `cell-status-{id}` = `approved|archived|draft`（**英語 enum そのまま**）、`display-category` = `境界値`/`異常系`、`display-origin` = `manual`、`history-action` = `作成`、`history-actor-icon` = `🤖`、
  `testcase-count` = 数字のみ、`project-testcase-count-{id}` = 数字のみ、`project-name` = プロジェクト名、`testcase-title`・`display-target`・`display-given/when/then`・`canonical-given` = 値そのもの、
  `diff-origin` = origin、`identity-origin-*` / `identity-ref-*` = 値、`token-result-name` / `token-result-project`、`user-email-readonly`、`user-display-name-{id}`、`user-last-login-{id}` = `—`、`profile-email` / `profile-display-name`、`profile-role` = `編集者`。
- 部分一致: `cell-ownership-{id}` ⊃ `👻`（machine）、`display-ownership` ⊃ `machine`/`human`、`display-version` / `edit-display-version` ⊃ 版数、`user-menu-toggle` ⊃ 表示名、`sync-new/drift/stale-count` ⊃ 件数、
  `selected-count` / `bulk-confirm-count` ⊃ 件数、`identity-stale-*` ⊃ `stale`、`token-status-{id}` ⊃ `有効` / `失効済み`、`user-role-{id}` ⊃ `管理者`/`編集者`/`閲覧者`、
  `gherkin-feature` ⊃ `Feature: …`、`gherkin-given` ⊃ `Given …` 等、`param-display-row-0` ⊃ name、`token-revoke-confirm-message` ⊃ トークン名、`user-row-{id}` ⊃ メール。
- エラー文言: `セットアップトークンが正しくありません`、`既に使用されています`、`パスワードが一致しません`、`現在のパスワードが正しくありません`。
- トースト（`toast`、⊃）: `セットアップが完了しました` `プロジェクトを作成しました` `テストケースを作成しました` `テストケースを更新しました` `human`（所有権遷移）`テストケースを承認しました` `下書きに戻しました` `アーカイブしました` `復帰しました`
  `更新が競合しました` `drift を解消しました` `2件`（一括）`トークンを発行しました` `失効しました` `ユーザー「…」を追加しました` `… のロールを 閲覧者 に変更しました` `ユーザー情報を更新しました` `… のパスワードをリセットしました` `パスワードを変更しました。他の端末では再ログインが必要です`。文言の正本は `src/ui/flash.ts`。

**前方一致セレクタ（同じ接頭辞の testid を増やすと件数が変わる）**
`[data-testid^="testcase-row-"]`（行数）、`^="checkbox-row-"`（行数）、`^="project-name-"`、`^="user-row-"`（`user-row-current` を子に持つ行）、`^="user-role-"`、`^="user-display-name-"`、`^="token-name-"`、`^="sync-last-time"`（=1）、`^="identity-row-"`（=1）、`^="identity-origin-"` `^="identity-ref-"` `^="identity-stale-"`。
→ 例: `testcase-row-actions` や `user-row-menu` のような testid を新設してはいけない。

**URL・遷移**
- 未セットアップ時 `/` `/login` `/projects` → `/setup`、完了後 `/setup` `/` → `/login`、ログイン済み `/login` `/` → `/projects`。検証失敗は `/setup(\?setup)?`（`?action` 付き URL の 200 再描画）。
- クエリ名: `status` `category` `ownership` `drift=true` `is_stale=true` `target` `cursor` `limit` `tab=gherkin|history|diff|identities`。`?tab=` の直リンクで該当タブが出ること。
- ダイアログ URL: `/projects/new`、`…/testcases/new`、`…/testcases/[uuid]`（作成後）、`/admin/users`、`/profile`、`…/tokens`。キャンセル / 閉じた後はダイアログ testid が 0 件（= 親 URL に戻る）。
- 権限: editor の `/admin/users` は `page-403-title`。

### 3.3 レスポンシブ / 長文（50・60 spec）
- **50-responsive**: viewport **390×844**、`/login`（未ログイン）`/projects` テストケース一覧・詳細・作成 `/tokens` `/admin/users` `/profile` の 8 画面で
  `document.documentElement.scrollWidth <= innerWidth + 1`（**ページ全体の横はみ出し禁止**。表の内側スクロール `.table-scroll` は可）。リダイレクトされず当該パスに居ること。
  テストデータ: 長い target（`com.example.very.long.package.name.ResponsiveService#methodWithAVeryLongName`）、長いプロジェクト名・リポジトリ URL、トークン、viewer ユーザー。
- **60-long-text**: 詳細ページを **1280×900 と 390×900** で、空白の無い 400 字 URL・300 字トレース・150 字タイトル・300 字 target・90 字パラメータ名・500 字 inputs/expected・60 字タグでも横はみ出し無し。
  + 二重送信防止（上記 `is-loading` / `aria-busy` / `data-submitting`、15 秒解除）。

### 3.4 JS 無効（40-nojs ほか）で必須の動作
ログイン、`/projects/new` のフルページダイアログ + サーバ検証、テストケース作成（サーバ検証で `error-title`、入力値保持）、ステータス変更（select + submit → 確認ページ → 確定）、
フィルタ（select + `btn-apply-filters`）、セットアップ（サーバ検証）。デザイン上の開閉 UI はすべて `<a>` / `<details>` / フォームで JS 無しでも成立させる必要がある。

---

## 4. 現状の UI/UX 問題

### 4.1 情報階層・主要タスクの導線
1. **承認が主要タスクなのにボタンが無い**: 詳細では「承認」は `<select>` の選択肢の中だけ。アーカイブ（破壊的寄り）の方がボタンとして目立つ。select が変更即遷移するのも慣習外。
2. **レビュー待ちの入口が弱い**: プロジェクト一覧はテスト数しか出さず、draft / drift / stale の滞留が見えない（ダッシュボード S-05 未実装）。同期サマリーはテキスト羅列で、件数リンクがリンクに見えにくい。
3. **一覧の h1 が非表示**で、プロジェクト名がコンテキストヘッダ・「← {名前}」の 2 か所に出る。詳細は戻り導線が 3 重（コンテキスト「← プロジェクト一覧」、パンくず、「← テストケース一覧」）。
4. 詳細の基本情報が `<p>` の縦積み（「対象:」「作成元:」などのラベル文字列）で、メタ情報（作成元・信頼度・ソース参照・日時・版）が末尾に埋もれる。Given/When/Then の対比が弱い。
5. 編集モードが詳細シェル内に出るが、タブがどれもアクティブでなく現在地が曖昧。保存ボタンはフォーム最下部のみ（長いフォームで遠い）。
6. drift の Diff は縦積みの `-`/`+` 行のみ。Parameters は JSON 1 行で比較困難。受け入れボタンが最下部。

### 4.2 一覧の密度・操作性
7. フィルタ 6 項目が常時フル表示（モバイルではすべて 100% 幅で縦積み → 結果まで長いスクロール）。適用中フィルタの要約・個別解除が無く、「フィルタをクリア」は hint 色のリンク。JS 有効時も「絞り込む」ボタンが残る。
8. 一括メニューのボタン文言が「**承認 ▼**」だがアーカイブ・復帰も含む。メニューは Esc / 外側クリックで閉じない。JS 無しでは 3 アクションが常に露出、全選択は disabled。
9. 並べ替え無し（UC-17 の「作成日順で直近取り込み分」不可）。タイトルは 320px 固定で省略（全文は title 属性のみ）。ステータス列に状態・所有権・drift・stale を詰め込み、意味は絵文字 + `title` 属性頼み。
10. ページ送りはカーソル式で「次へ」「先頭に戻る」のみ（総ページ・前へ無し）。

### 4.3 一貫性
11. **言語と表記の混在**: ステータス・所有権は英語 enum（draft / machine）、カテゴリは和訳（一覧は短縮「境界」、詳細は「境界値」）。ロールは一覧・プロフィールで和訳、作成・編集の select は英語。日時は UTC 固定・タイムゾーン表記なし、一覧だけ相対表記。
12. 絵文字アイコン（👻👤⚡🔺🤖●▼✕）が OS ごとに見た目が変わり、色の意味と合わない（drift = 警告黄、stale = 危険赤、**admin ロール = 危険赤**）。
13. ナビの重複: コンテキストナビ「API トークン」と「設定」が同じ URL。
14. CSS の負債: `.btn` が既定 `width:100%` で 10 か所以上で `width:auto` に戻している。使われていないセレクタ（`#dialog-root`、`pre[data-testid='gherkin-content']`、`.diff-tab-content`）、
    「Task NN のプレースホルダ」コメント、**testid をスタイルに使用**（`[data-testid='password-policy-length']` `[data-testid='dialog-machine-warning'] p` `.filter-panel [data-testid='btn-clear-filters']`。ファイル冒頭の方針と矛盾）。
    デザイントークンは色・余白・角丸のみで、文字サイズ・影・z-index はハードコード。
15. 未実装の「ユーザー無効化」ボタンが disabled で常時表示。

### 4.4 アクセシビリティ
16. ダイアログ: `role=dialog aria-modal` だが初期フォーカス移動・フォーカストラップ・背景の `inert` が無い。背景の親ページが DOM 上で先に読まれる。Escape は JS 時のみ、✕ はダイアログによって有無が違う。
17. トースト: `position:fixed` 右上で**自動で消えず閉じるボタンも無い**。ヘッダ右端のユーザーメニューと重なる位置。SSR 時点で存在する `role=status` は読み上げられないことが多い。
18. 状態の伝達が絵文字頼み: `cell-ownership` の `<span aria-label>`（role 無しの span の aria-label は読まれないことが多い）、Diff タブの「●」も同様。
19. コントラスト: archived / revoked バッジ（#8b93a1 on #eef0f4）≈ 2.7:1 で AA 未満。muted 文字の 0.78rem バッジも小さい。
20. 一覧の h1 非表示、詳細の field 見出しが h2 乱立（Given/When/Then/パラメータ/メタデータ）で見出し構造が平板。

### 4.5 レスポンシブ
21. ブレークポイントは 640px の 1 つだけで、ほぼ「flex-wrap にする」対応。テストケース表（6 列）はモバイルで横スクロール表示のまま（カード化なし）。タブバーは横スクロールだが手掛かり無し。
22. ヘッダ・コンテキストヘッダ・パンくず・ページヘッダが積み重なり、390px では本文開始まで 1 画面近く消費する。
23. `main` の max-width 1080px 固定で、ワイド画面でも一覧の情報量が増えない。

---

## 5. リデザインの技術的制約

- **CSP（本番、`middleware/01.security.ts`）**:
  `default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`
  → インライン `<script>` / `<style>` 要素不可、外部 CDN・Google Fonts・外部画像不可（フォントは自前ホストかシステムフォント、画像は `public/` か data: URI）。
  `style` **属性**は許可されている（Void のルータ用）が、テーマは CSS クラスで行うこと。dev サーバは CSP を送らないので、`npm run preview:local` / `tests/security/probe.sh` で確認する。
  ほかに `X-Frame-Options: DENY`、`Referrer-Policy: same-origin` 等（`void.config.ts`）。
- **CSS の読み込み**: `src/ui/app.css` 1 ファイルを `pages/layout.tsx` が `import`、Vite が自オリジンの静的 CSS として出力。CSS フレームワークやプリプロセッサは未導入（導入するならビルドに収まり自オリジン配信であること）。
  ファイル分割は可能だが、すべて layout から import する形を保つ。
- **JS 無しで全操作が動くこと**（`ui/40-nojs.spec.ts`、architecture §8）: 変更は `<form method="post" action="?名前">`（`ValidatedForm`）+ 303 PRG + `?flash=<固定キー>`。
  ダイアログは独立 URL のページ（背景に親を SSR）。開閉 UI は `<a>` / `<details>` / GET フォーム。JS 専用機能（コピー、行追加、タグチップ、メニュー開閉、select 即時適用）は**付加的**に（`useHydrated` で SSR 時は hidden / 代替 UI）。
  `useForm` / `<Form>` / `defer` 禁止。ローダは副作用なし。
- **クライアントに届くコード**から `src/server/**`・`void/db`・`void/env`・zod を import しない（`oxlint` の `no-restricted-imports`）。列挙は `src/schemas/enums.ts`、上限は `src/schemas/limit-values.ts`。
- **権限による出し分け**は `useCapabilities().allows('<capability>')`（`src/ui/components/frame.tsx`）。ロール名を直接比較しない。
- **共有部品（変更はほぼ全画面に波及）**:
  `frame.tsx`（GlobalHeader / ProjectContextHeader / Breadcrumb / Toast / PageFrame / useCapabilities）、`dialog.tsx`（Dialog / DialogActions / CancelLink / SubmitButton）、
  `fields.tsx`（TextField / TextAreaField / SelectField / FieldError / ValidatedForm、`data-err-*` によるクライアント検証）、`copy.tsx`、`hydrated.ts`（useHydrated / replayEarlyChange）、`submit-guard.ts`（二重送信防止、`.btn` 依存）、
  `testcase-list.tsx`、`testcase-detail.tsx`（DetailShell / TabPanel / BasicInfoView）、`testcase-fields.tsx`、`projects.tsx` `tokens.tsx` `users.tsx`（一覧 + ダイアログ背景を兼ねる）。
  文言・ラベルの正本: `src/ui/flash.ts`（トースト）、`src/ui/messages.ts`（検証）、`src/ui/format.ts`（カテゴリ・ロール・一括・履歴ラベル、日時）、`src/ui/status-change.ts`（確認ダイアログ）。
- **日時表示**は SSR とハイドレーションで一致させるため UTC 固定・`now` はローダから渡す（ブラウザのタイムゾーンで描くとハイドレーション差分が出る）。
- `data-testid`・URL・フラッシュ文言を変える場合は `docs/screens/**` と `tests/regression/` を同時に直す（CLAUDE.md）。回帰スイートは旧実装でも通る契約なので、**原則変えない**前提で設計する。
