# QA レポート — UI リデザイン（After）

実施日: 2026-12-06 / 対象: 作業ツリーのリデザイン実装（`main` 未コミット差分）/ 担当: QA
前提: 回帰スイートは実施済み（UI 52/52、API 186/186）。本レポートはその外側（アクセシビリティ・レイアウト・JS 有効時の操作・性能）を見る。
基準: `DESIGN.md`（§7 レスポンシブ、§8 WCAG 2.2 AA）、`docs/design/ux-audit.md`（§3 契約、§4 旧問題）。

---

## 0. 結論

- **P0 なし**。契約（testid・URL・フラッシュ文言・要素型）を壊すもの、データ破壊、操作不能は見つからなかった。
- **P1 3 件**: ①ダイアログの背景が `inert` でなくフォーカスが背景へ抜ける（ダイアログに隠れたコントロールにフォーカスが乗る）、②「新規 N」チップの件数とリンク先の件数が一致しない（0 と表示、リンク先は 18 件）、③タブレット幅（834px）の一覧でタイトル・対象が大きく省略され、全文が `title` 属性（タッチでは見られない）にしか無い。
- axe-core の自動検査で残った違反は 1 種類（ユーザーメニューの `label-content-name-mismatch`）だけ。ページ全体の横スクロール・意図しない文字切れは 4 幅すべてで 0。文字コントラストは無効状態を除き全組み合わせ 4.5:1 以上。
- ux-audit §4 の旧問題のうち、#1（承認ボタン）#3 #20（h1）#12 #19（色・コントラスト）#17（トースト）#21 #23（レスポンシブ・最大幅）は解消。**#7（JS 有効時も「適用」が残る、モバイルのフィルタ縦積み）#16（ダイアログのトラップ・inert）は未解消**、#11（日時のタイムゾーン、表記混在）は一部未解消。

---

## 1. 方法

| 項目 | 方法 | 成果物 |
|---|---|---|
| スクリーンショット | `node tests/regression/capture/screens.mjs docs/design/screenshots/after`（1440×900 / 834×1112 / 390×844、ハイドレーション前 = JS 無しの状態） | `docs/design/screenshots/after/{desktop,tablet,mobile}/*.png`、`after/report.json` |
| axe-core 4.x | Playwright 1.65.2（`tests/regression/node_modules`）+ `axe.min.js` を `addScriptTag`。タグ `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa`。**ハイドレーション後**（`networkidle` + 500ms）に実行。1280×900 と 390×844 の 33 画面 | スクラッチ `axe/audit.json` |
| 横スクロール・文字切れ | 上と同じスクリプトで 1280 / 390 / 834 / 1440 の 4 幅 × 33 画面。`scrollingElement.scrollWidth > innerWidth`、`overflow:hidden/clip` かつ `scrollWidth > clientWidth` の要素を抽出し、`text-overflow:ellipsis` は「意図した省略」として別集計 | 同上 |
| タッチ対象 | 390px で可視の操作要素の矩形。24×24 未満は WCAG 2.5.8 の間隔例外（中心から半径 12px に他の対象が無いか）を判定 | 同上 |
| コントラスト | (a) `tokens.css` の全組み合わせを計算、(b) 1280px の全画面で表示中のテキストノードの実際の前景色 × 実効背景色（祖先の背景を合成）を収集 | 同上 |
| キーボード | Tab を最大 150 回押し、フォーカス順・`outline`・フォーカス対象が他要素に隠れていないか（`elementFromPoint`）・ダイアログ外へ出るかを記録。ログイン / 一覧 / 詳細 / ユーザー編集ダイアログ / 一括確認ダイアログ × 1280・390 | スクラッチ `axe/keyboard.json` |
| 機能スモーク（JS 有効） | editor で drift 絞り込み → 行選択 → 一括承認（確認経由）→ 詳細 → 全タブ → ステータス変更（キャンセル / 確定 / 戻す）→ 編集 + キャンセル → machine 編集警告。viewer で書き込み UI の不在と直 URL の 403。コンソールエラー・5xx を収集 | スクラッチ `axe/smoke.json`、`axe/shots/*.png` |
| 性能 | editor でキャッシュ無効の一覧ページ初回表示（CDP Network）。CSS は `esbuild --minify` で本番相当サイズを推定 | `smoke.json` の `perf` |

スクラッチ（再現用スクリプトと生データ）: `C:/Users/sumik/AppData/Local/Temp/claude/s/649252766252/scratchpad/axe/`（`audit.mjs` `keyboard.mjs` `smoke.mjs` `probe*.mjs`）。一時領域なので必要なら移すこと。

### 1.1 実施上の注意（データへの影響）
- スモークで **2 件の machine draft を一括承認した**（`e9dcf2cb…`、`e8994980…` → approved / human。所有権遷移は戻せない）。`c7fd7ea3…` は承認 → 下書きへ戻した（version が 2 上がっている）。
  そのため `docs/design/screenshots/before/seed.json` の `discovered.machineDraft` / `bulkIds` は現データでは machine draft ではない。次回キャプチャは `discover()` が選び直すので問題ないが、before と同じ行で比較したい場合は注意。
- キャプチャ（25-tokens-issued）は実行のたびに使い捨てトークンを 3 件発行・失効する。トークン一覧には失効済みが 14 件たまっている（`mobile/23-tokens.png`）。
- **S-01 セットアップ（01 / 01b）は撮れていない**。インスタンスがセットアップ済みで `/setup` が `/login` へリダイレクトするため（`after/report.json` の `skipped`）。空の D1 で別途撮る必要がある。

---

## 2. 結果

### 2.1 スクリーンショット

| 幅 | 撮影数 | ページ全体の横はみ出し | スキップ |
|---|---|---|---|
| desktop 1440 | 32 | 0 | 01 / 01b（セットアップ済み） |
| tablet 834 | 32 | 0 | 同上 |
| mobile 390 | 32 | 0 | 同上 |

### 2.2 axe-core（ハイドレーション後、33 画面 × 2 幅）

| ルール | 種別 | 影響 | 画面数 | 対象 |
|---|---|---|---|---|
| `label-content-name-mismatch` | **violation**（1280） / incomplete（390） | serious | 31 / 31（ログイン系以外の全画面） | `summary[data-testid="user-menu-toggle"]`（`aria-label="ユーザーメニュー（{表示名}）"`） |
| `aria-prohibited-attr` | incomplete | — | 24（詳細系 12 画面 × 2 幅） | `.case-markers`（role の無い `div` に `aria-label="状態"`） |
| `color-contrast` | incomplete | — | 42 | フィルタ / ステータス / カテゴリの `<select>`（キャレットが背景画像のため axe が判定不能）。手計算で文字 `#171717` on `#ffffff` = 17.9:1 で合格 |

それ以外（`region`、`landmark-*`、`heading-order`、`label`、`button-name`、`link-name`、`aria-*`、`target-size` など）は全画面で違反なし。各ページの可視 `h1` はちょうど 1 つ（全 33 画面 × 4 幅で確認）。

### 2.3 横スクロール・文字切れ（4 幅 × 33 画面 = 132 ケース）

| 検査 | 結果 |
|---|---|
| ページ全体の横はみ出し（`scrollWidth > innerWidth`） | **0 / 132** |
| 意図しない文字切れ（`overflow:hidden` で省略記号なし） | **0 / 132** |
| 意図した省略（ellipsis） | 1280・1440: `cell-target-*` 2 行（`GET /v0/payments/{id}` 151/144px、`POST /payments/{id}/refunds` 194/144px）。834: タイトル 16 行・対象 4 行・`cell-ownership-*` 6 行（102/100px）・`span.pill.pill-approved`（76/72px、`title` 無し）。390: 0 |
| スクロール領域内の切れ | 390 の詳細のタブ列（`.tabs`）が横スクロールで、右端の「Identity 1」の件数バッジが画面端で切れる（`mobile/14-testcase-detail-diff.png`） |

### 2.4 タッチ対象（390px）

24×24 未満で、**間隔例外も満たさない操作要素は 0**（2.5.8 は合格）。ただし例外頼みの小さい対象が多い:

| 要素 | 実寸 | 画面 |
|---|---|---|
| `checkbox-row-{id}`（行カードのチェックボックス。ラベルで包まれていない） | 24×18 | 一覧 06 / 07 / 09 |
| `breadcrumb-item-0..3` | 高さ 16 | 作成・詳細・編集 14 画面 |
| `project-context-back`「プロジェクト一覧」 | 96×16 | 一覧・トークン 9 画面 |
| `global-header-logo` | 64×20 | ログイン後の全画面 |
| `tab-diff`「Diff」 | 22×36 | 詳細系 |
| `user-display-name-{id}` | 高さ 18 | ユーザー一覧 |

### 2.5 コントラスト

**実測（1280px の全画面で表示中のテキスト、27 組）**: 無効状態 2 組を除き全部 4.5:1 以上。最小は `#6e6e73 on #f6f6f6`（タブの件数バッジ、4.69:1）。

| 前景 on 背景 | 比 | 用途 | 判定 |
|---|---|---|---|
| `#76767b` on `#fafafa` | 4.33 | 無効の「一括操作」ボタン | 無効要素のため 1.4.3 対象外 |
| `#76767b` on `#ffffff` | 4.52 | 無効の「次へ」 | 合格 |
| `#6e6e73` on `#f6f6f6` | 4.69 | `.count-badge`（タブの件数） | 合格 |
| `#6e6e73` on `#faf9f9` | 4.83 | 一括バーの「すべて選択」 | 合格 |
| `#6e6e73` on `#fafafa` | 4.86 | コードカードのラベル、プロパティ見出し | 合格 |
| `#6e6e73` on `#ffffff` | 5.07 | 補足・列見出し・hint | 合格 |
| `#94512c` on `#fff6ec` | 5.66 | drift マーカー・バナー | 合格 |
| `#85582b` on `#f7f6f5` | 5.68 | 作成元（agent）ピル | 合格 |
| `#146c3f` on `#e8f6ee` | 5.81 | 「新規」チップ | 合格 |
| `#8f4f2d` on `#f7f6f5` | 5.85 | archived ピル | 合格 |
| `#146c3f` on `#ecfdf5` | 6.14 | Diff 追加行 | 合格 |
| `#1f5c94` on `#f0f7ff` | 6.45 | draft ピル | 合格 |
| `#b91c1c` on `#ffffff` | 6.47 | フィールドエラー | 合格 |
| `#525257` on `#f5f5f5` | 7.13 | approved / human ピル | 合格 |
| `#991b1b` on `#fef2f2` | 7.60 | Diff 削除行 | 合格 |
| `#171717` on 各地 | 16.4〜17.9 | 本文 | 合格 |
| `#ffffff` on `#111111` / `#2b2b2e` | 18.9 / 14.1 | 主ボタン（通常 / ホバー） | 合格 |

**トークン計算（非テキスト、3:1 基準）**: `--line-input #8e8e93` on 白 3.26 / on `#fafafa` 3.12（合格、余裕は小さい）、`--focus-ring #1d5c9e` on 白 6.83（合格）、`--error-line` on `#fffafa` 4.67（合格）。
`--ink-secondary` on `--bg-pressed`（4.37）/ `--bg-pill-hover`（4.45）は 4.5 未満だが、該当するホバー状態（`.btn-text.muted`、`.dialog-close`、`.user-menu > summary`）はいずれも文字色を `--ink-primary` に切り替えているので実害なし。今後この組み合わせを作らないこと。
旧問題 #19（archived / revoked バッジ 2.7:1）は解消（archived 5.85:1、失効済み 7.13:1）。

### 2.6 キーボード

| ページ | 幅 | Tab 停止数 | フォーカス表示 | 到達しない操作要素 | 問題 |
|---|---|---|---|---|---|
| ログイン | 1280 / 390 | 4 | 全部 2px `#1d5c9e` | なし | なし |
| 一覧（editor） | 1280 / 390 | 60 / 59 | 全部あり | 閉じた `<details>` の中だけ（期待どおり） | なし。順序はスキップリンク → ヘッダー → サブナビ → 新規 → 要対応チップ → フィルタ → 一括 → 行 |
| 詳細（editor） | 1280 / 390 | 17 / 16 | 全部あり | 同上 | 順序が「編集 → ステータス select → アーカイブ → Diff を確認 → 受け入れる → タブ」。タブより前に操作が並ぶのは妥当 |
| ユーザー編集ダイアログ | 1280 / 390 | 15 / 13 | 全部あり | パスワードリセット（閉じた `<details>`） | **初期フォーカスはダイアログに入るが、末尾から Tab で背景ページへ抜ける**。背景の 9 / 7 要素にフォーカスが乗り、うち 390 では 4 要素がダイアログ本体の真下に完全に隠れる |
| 一括確認ダイアログ | 1280 / 390 | 63 / 62 | 全部あり | 同上 | **同上。背景の 60 / 59 要素にフォーカスが乗り、1280 で 3 要素（`filter-ownership` `filter-drift` `filter-stale`）、390 で 5 要素がダイアログ本体に完全に隠れる** |

Escape: 一括メニュー・machine 編集警告・ステータス確認ダイアログは Escape で閉じる（JS 時）。**ユーザーメニュー（`<details>`）は Escape で閉じない**（外側クリックでは閉じる）。

### 2.7 機能スモーク（JS 有効、1280×900）

| # | 手順 | 結果 | 備考 |
|---|---|---|---|
| 1 | drift の select を「あり」にする | PASS | 即時適用、`?drift=true`、2 行 |
| 2 | JS 有効時に「適用」ボタンが隠れる | **FAIL** | `btn-apply-filters` が表示されたまま（旧問題 #7 未解消） |
| 3 | 行選択 → 件数 → 全選択 → 解除 | PASS | 初期 disabled、「1 件選択中」→「2 件選択中」→「0 件選択中」、解除後 disabled |
| 4 | 一括メニューを Escape で閉じる | PASS | |
| 5 | 一括承認（確認ダイアログ経由） | PASS | 確認「2 件のテストケースを」、初期フォーカスはダイアログ、トースト「2件のテストケースを承認しました」 |
| 6 | 一覧から詳細へ | PASS | |
| 7 | 5 タブを順に切り替え | PASS | 各パネル表示、`aria-current="page"` |
| 8 | Gherkin のコピー ボタン（JS 時のみ） | PASS | |
| 9 | ステータス select → 確認 → キャンセル | PASS | 値は draft のまま。JS 時は「変更」ボタンが隠れる |
| 10 | 承認を確定 → 下書きに戻す | PASS | トースト「テストケースを承認しました」「テストケースを下書きに戻しました」 |
| 11 | トーストの「閉じる」 | PASS | |
| 12 | 編集 → タイトル変更 → キャンセル | PASS | 保存されない |
| 13 | machine 編集警告 → Escape / キャンセル / 続ける → 編集キャンセル | PASS | 初回は手順 5 で対象が human になったため対象を変えて再実施 |
| 14 | ユーザーメニュー開閉 | **FAIL（Escape のみ）** | 開く・外側クリックは OK、Escape で閉じない |
| 15 | viewer: 一覧に書き込み UI が無い | PASS | チェックボックス 0、一括バー 0、作成 0、POST フォーム 0 |
| 16 | viewer: 詳細（基本情報・Diff）に書き込み UI が無い | PASS | `select-status` は select でなくテキスト `approved`、編集・アーカイブ・受け入れ 0、POST フォーム 0 |
| 17 | viewer: `/testcases/new`・`/edit`・`/tokens`・`/projects/new` を直接開く | PASS | すべて 403 ページ |

**コンソールエラー: アプリ由来 0 件**。出たのは 403 / 404 ページ自体の「Failed to load resource: 403 / 404」（文書の HTTP ステータスをブラウザが記録したもの。期待どおり）だけ。5xx 0 件、`pageerror` 0 件、ハイドレーション警告 0 件。

### 2.8 性能（一覧ページ、editor、キャッシュ無効の初回表示）

| 項目 | 値 | 注 |
|---|---|---|
| リクエスト総数 / 転送量 | 67 / 5.95 MB | **dev サーバの値**（Vite が未バンドル・未圧縮の ES モジュールと React 開発版を配信）。本番の目安にならない |
| JS | 37 ファイル / 5.06 MB（dev） | **本番ビルドは未計測**（dev サーバ稼働中に同じチェックアウトで `vite build` / `preview:local` を走らせない指示のため）。要フォローアップ |
| アプリ CSS（`src/ui/app.css` + `styles/**`） | ソース 61.2 KB → minify 46.2 KB → gzip 8.6 KB | esbuild で推定 |
| フォントの `@font-face` CSS | Noto Sans JP 105.2 KB（124 面、minify 96.9 KB / gzip 30.2 KB）、Inter 2.4 KB、JetBrains Mono 2.3 KB | `pages/layout.tsx` が 3 つとも import。**描画ブロックする CSS の 2/3 が Noto の `@font-face`** |
| CSS 合計（本番推定） | minify 約 147 KB / gzip 約 40 KB | |
| フォントファイル | **28 ファイル / 658 KB**（woff2） | Inter latin 48.5 KB、JetBrains Mono latin 40.7 KB、**Noto Sans JP の unicode-range 分割 26 ファイル 569 KB**（最大 `noto-sans-jp-119` 79 KB） |

---

## 3. 課題一覧

### P0（リリース不可）
なし。

### P1（リリース前に直す）

**P1-1 ダイアログの背景が操作可能なまま。フォーカスが背景へ抜け、ダイアログ本体に隠れた要素にも乗る**（WCAG 2.4.3 フォーカス順序、2.4.11 フォーカスが隠れない、4.1.2。旧問題 #16 の未解消分）
- 画面: ダイアログ全部（05 / 09 / 20 / 21 / 22 / 24 / 25 / 26 / 28 / 29）。幅: 全幅。
- 証拠: `keyboard.json` の `user-edit-dialog` / `bulk-confirm-dialog`。順序 `bulk-confirm-close > bulk-confirm-cancel > bulk-confirm-execute > (body) > 本文へスキップ > global-header-logo > … > filter-ownership（dialog-body に隠れる）…`。
  1280 の一括確認で背景の 60 要素、390 のユーザー編集で 7 要素がフォーカス可能。`document.querySelectorAll('[inert]').length === 0`、`main.inert === false`。ダイアログは `role="dialog" aria-modal="true"` を名乗っているので、スクリーンリーダー利用者には「モーダルなのに背景が読める・操作できる」矛盾になる。
  見た目でも、背景に描いた一覧のチェックボックスやフィルタにフォーカスが移り、Enter で背景の操作が実行できる。
- 修正案: ダイアログページで背景に描く親画面のラッパー（`Dialog` の兄弟、`src/ui/components/dialog.tsx` と各 `*Background`）に **SSR で `inert` 属性**を付ける（HTML 属性なので JS 無しでも効く。回帰の testid は背景にも残るが、テストは背景を操作しないので影響なし。要確認）。
  ヘッダー（`GlobalHeader`）も同様に `inert`。加えて、ダイアログ内の最後の要素から Tab で先頭へ戻る（`inert` があれば自動でそうなる）。

**P1-2 「新規 N」チップの件数がリンク先の件数と一致しない**（誤誘導。ux-audit §1 主要タスク 1「機械取り込み分のレビュー」の入口）
- 画面: 06 / 07 / 08 / 09 / 33（一覧）。幅: 全幅。証拠: `desktop/06-testcases-list.png` の「● 新規 0」。リンク先 `?status=draft&ownership=machine` は **18 件**（スモーク前は 20 件）。
- 原因: `src/ui/components/testcase-list.tsx` `SyncSummaryPanel` の `count: created`（各 origin の**直近同期で新規作成された件数**の合計）を、リンク先（現在の machine draft 全件）と同じ見た目の「要対応件数」チップに載せている。旧 UI でも同じ数字だったが、リデザインで「要対応件数」として drift・stale と並べたため、「レビュー待ちは 0 件」と読める。
- 修正案: (a) 件数を `status=draft & ownership=machine` の件数にする（ローダで count を取る）、または (b) チップの文言を「前回同期の新規 N」にして、レビュー待ち件数は別チップ（「レビュー待ち 18」→ 同じリンク）にする。`sync-new-count` の契約は「件数を含む」なので、(a) なら回帰テストの期待値（同期の created 数）を確認すること。

**P1-3 タブレット幅（834px）の一覧でタイトル・対象が大きく省略され、全文が `title` 属性にしか無い**（主要タスク「一覧で内容確認」。タッチ端末では `title` は見られない）
- 画面: 06 / 07 / 09 / 33。幅: 834（761〜1100 の範囲）。証拠: `tablet/06-testcases-list.png`。タイトル列が約 190px で「旧決済 API (v0) の互換レスポ…」「確定ボタンの二度押しで二重…」など全 20 行中 16 行が省略、対象列は 112px で「GET /v0/paymen…」。
  同じ表で「作成元」「更新日時」列は余白が残り、「エラーハンドリング」は 2 行に折り返している。
- 修正案: ≤1100px ではタイトルを `-webkit-line-clamp: 2` の 2 行表示にし、ID（`b36bd81c`）行を対象と同じ行に寄せる。または行カード化のブレークポイントを 760 → 900 に上げる。作成元列の固定幅を縮め（ピルは `discovery-e2e` が 100px に収まらず 2px はみ出している）、カテゴリは短縮ラベルを使う。

### P2（次の改修で直す）

| # | 課題 | 画面 / 幅 | 証拠 | 修正案 |
|---|---|---|---|---|
| P2-1 | ユーザーメニューの `aria-label="ユーザーメニュー（管理者）"` が axe の `label-content-name-mismatch`（serious）に該当。可視テキスト「管理者」は名前に含まれるので 2.5.3 は実質満たすが、全角括弧の直後で語境界にならず axe が不合格にする。**axe を CI に入れると全画面が落ちる** | ログイン後の全 31 画面 / 1280（390 は incomplete） | `summary[data-testid="user-menu-toggle"]` | `aria-label` を外し、可視テキストの後ろに `<span class="visually-hidden">のユーザーメニュー</span>` を足す（名前が可視テキストで始まる） |
| P2-2 | role の無い `div.case-markers` に `aria-label="状態"`（読み上げられない。旧問題 #18 と同種） | 詳細系 12 画面 / 全幅 | axe `aria-prohibited-attr` incomplete | `role="group"` を付けるか `aria-label` を削除 |
| P2-3 | JS 有効時も「適用」ボタンが残る（select は即時適用されるので冗長。旧問題 #7） | 一覧 / 全幅 | スモーク #2、`btn-apply-filters` | JS 時は `hidden`（対象の検索欄は Enter で適用できる）。または「対象」の横に寄せて検索ボタンとして残す |
| P2-4 | モバイルでフィルタ 6 項目が常に展開され、1 件目のカードが y≈600px（844 の 7 割）から。旧問題 #7 の後半が未解消 | 一覧 / 390 | `mobile/06-testcases-list.png` | ≤760px は `<details>`「絞り込み（適用中 N）」で畳む。適用中の条件をチップで要約 |
| P2-5 | 1280 / 1440 でも対象列が 144px 固定で `POST /payments/{id}/refunds` などが省略される。タイトル列は 700px 近く余っている | 一覧 / 1280・1440 | `desktop/06-testcases-list.png`、`cell-target-c664ddcb…` 194/144px | 対象列を `minmax(144px, 22%)` 程度の可変幅に。`--page-max` を広げた意味（旧問題 #23 の解消）を対象列にも回す |
| P2-6 | 834 でピルが 2〜4px はみ出し、ellipsis で右端が切れる（`span.pill.pill-approved` 76/72px、`title` なし。`cell-ownership-*` 102/100px） | 一覧 / 834 | `audit.json` ellipsized | ピルに `flex-shrink: 0` と `max-width: none`、列幅をピルの最大幅以上に |
| P2-7 | ユーザーメニューが Escape で閉じない（JS 有効時。一括メニューは閉じるので不統一） | 全画面 / 全幅 | スモーク #14 | `frame.tsx` のユーザーメニューに一括メニューと同じ Escape ハンドラ（`details.open = false` + summary へフォーカス戻し） |
| P2-8 | 390 の詳細でタブ列が横スクロールになり、「Identity 1」のバッジが画面端で切れる。スクロールできる手掛かりが無い（旧問題 #21 の後半） | 詳細系 / 390 | `mobile/14-testcase-detail-diff.png` | 右端にフェード（`mask-image`）を付ける、またはラベルを短縮（「履歴」「ID」）して 5 タブを 390 に収める |
| P2-9 | 390 の詳細でプロパティ欄が本文の上に来るため、Given/When/Then が y≈790px から（ファーストビューに本文が無い） | 詳細 / 390・834 | `mobile/18-testcase-detail-machine.png` | ≤860px ではステップ表を先、プロパティを後にする（または対象・カテゴリだけ上に出して残りを下へ） |
| P2-10 | 日時にタイムゾーン表記が無い（`2026-12-05 23:41` は UTC）。プロパティのラベルが英日混在（`confidence` `source_ref` `version` と「作成日時」「カテゴリ」）。旧問題 #11 の一部 | 詳細・トークン・ユーザー一覧 / 全幅 | `desktop/12-testcase-detail-basic-info.png`、`mobile/23-tokens.png` | 日時の後ろに「UTC」を付ける（または `<time title>`）。ラベルを「信頼度」「ソース」「バージョン」に統一（testid は不変） |
| P2-11 | 390 のタッチ対象が間隔例外頼み: 行カードのチェックボックス 24×18（ラベルで包まれておらず DESIGN §7「セル全体がラベル」と不一致）、パンくず・`project-context-back` 高さ 16、ロゴ 64×20、`tab-diff` 幅 22 | 一覧・詳細・作成 / 390 | §2.4 | チェックボックスを 44×44 の `<label>` で包む。パンくず・戻りリンクに `padding-block: 4px` で 24px 以上 |
| P2-12 | フォント初回 28 ファイル / 658 KB、うち Noto Sans JP 26 ファイル 569 KB。さらに Noto の `@font-face` 124 面（97 KB minify）が描画ブロック CSS に入る。DESIGN §3「必要な分だけ読み込まれる」は正しいが、一覧 1 画面で 26 分割に当たる | 一覧（他画面も同傾向） / 全幅 | §2.8 | 和文は `system-ui`（Hiragino / Yu Gothic UI / Noto CJK）に任せ、Inter + JetBrains Mono だけ同梱する案を比較。残すなら `@font-face` を 400–500 のみに絞り、`font-display: swap` を確認、よく使う 3〜4 分割を `<link rel=preload>` |
| P2-13 | 本番ビルドの JS サイズを未計測（dev の 5.06 MB は無意味） | — | §2.8 | `npm run preview:local` でキャッシュ無効の一覧初回を計測し、本レポートに追記 |
| P2-14 | 一括確認ダイアログが「3 件」としか言わず、対象のタイトルを示さない。背景の一覧は選択状態を再現しない（全行未チェックで描かれる） | 09 / 全幅 | `desktop/09-testcases-bulk-confirm.png` | ダイアログ本文に対象タイトルを最大 5 件 +「ほか N 件」で列挙 |
| P2-15 | JS 無しのログインでメール形式エラー + パスワード空でも「メールアドレスまたはパスワードが正しくありません」だけ。フィールド単位のエラーが出ない | 03 / 全幅 | `mobile/03-login-validation-error.png` | サーバ検証で形式・必須はフィールドエラー（`login-email-error` に文言）を出し、認証失敗だけ総括エラーにする |
| P2-16 | トークン一覧で失効済みが有効より前面に並ぶ（有効 1 / 全 15）。絞り込みも折り畳みも無い | 23 / 全幅 | `mobile/23-tokens.png` | 既定で有効のみ表示 +「失効済みを表示（14）」リンク（`?show=revoked`、GET） |
| P2-17 | 主操作の文言が画面で不統一（「＋ 新規テストケース」と「+ トークンを発行」、プラスの字形も違う） | 06 / 23 | 両スクリーンショット | 「＋ 新規〜」または「〜を作成 / 発行」に揃える。アイコンは同じ部品で |

### 参考（問題なし・解消を確認したもの）
- 旧 #1 承認ボタン: draft の詳細に主ボタン「承認」がある（`mobile/18-testcase-detail-machine.png`）。
- 旧 #3 / #20 見出し: 全画面で可視 h1 がちょうど 1 つ。
- 旧 #12 / #19 色: 絵文字は aria-hidden の視覚非表示へ、ピルは文字付き、全ピル 5.6:1 以上。
- 旧 #17 トースト: ページ見出しの下に表示され（`desktop/` の各フラッシュ画面）、JS 時は「閉じる」で消せる（スモーク #11）。
- 旧 #21 / #23 レスポンシブ: 760px 以下で行カード、最大幅 1408px。4 幅 × 33 画面で横はみ出し 0。
- viewer の権限出し分けは画面・直 URL とも正しい。

---

## 4. 再現手順

```sh
export PATH="/c/Users/sumik/AppData/Local/Temp/claude/s/649252766252/scratchpad/node24:$PATH"
node tests/regression/capture/screens.mjs docs/design/screenshots/after   # スクリーンショット
cd <scratch>/axe
node audit.mjs audit.json        # axe + 横はみ出し + 文字切れ + タッチ対象 + 色の組（4 幅 × 33 画面）
node keyboard.mjs keyboard.json  # Tab 順・フォーカス表示・隠れ・ダイアログ外への脱出
node smoke.mjs                   # JS 有効の機能スモーク + viewer + 一覧の初回ネットワーク（データを変更する。§1.1）
```
