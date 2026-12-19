# C0 技術評価 — フロントエンド（アクセシビリティ・性能・実装品質・レスポンシブ）

- 評価日: 2026-12-06 / 評価者: 独立評価（Frontend Architect + QA。実装には関与していない）
- 対象: 作業ツリーの現状（`main` + 未コミットの UI 改修）。dev サーバ `http://127.0.0.1:5173`、シード `docs/design/screenshots/before/seed.json`（after と同一の ID）
- 方法: Playwright（Chromium）+ axe-core 4.x を、ハイドレーション後（`networkidle` + 500ms）に 33 画面 × 7 幅（1280 / 390 / 320 / 640(=1280 の 200% ズーム相当) / 834 / 1024 / 1440）で実行。
  キーボード操作、フォーカス位置、aria スナップショット、CPU 4x 減速での性能計測、本番ビルドの成果物サイズ、CSS・TSX の静的解析。シードデータの変更は一切していない（保存は検証エラー経路だけ、フラッシュは `?flash=` の GET で再現）。
- 計測スクリプト（一時領域）: `c0-audit.mjs`（axe・はみ出し・切れ・タッチ対象・コントラスト）、`c0-flow.mjs`（キーボード導線・フォーカス・aria）、`c0-perf.mjs`（LCP/CLS/TBT・リクエスト）、`r2-keyboard.mjs`（全画面の Tab 巡回）

---

## 0. 採点

厳しめに採点した。上の 5 項目は軽く、下の 4 項目と一貫性は根拠を付けて詳しく見た。

| 観点 | 配点 | 点 | 主な根拠 |
|---|---:|---:|---|
| 視覚品質・洗練度 | 20 | 15 | 「静かな台帳」の方針どおり罫線・インク・意味色だけで組めている。CJK を等幅フォントで描く箇所（対象・Diff 行）は字間が開いて読みにくい。320px ではタブ列の右端が切れて見える |
| 操作性・直感性 | 20 | 13 | JS なしで全部動き、主操作もはっきりしている。ただし、クライアント遷移・ダイアログを閉じた後・検証エラーのどれもフォーカスを扱っていない（§1.3）。一覧の 1 行目まで Tab 21 回 |
| 情報設計・可読性 | 15 | 11 | 高密度の表と、モバイルのラベル付き行カードはよくできている。一覧の更新日時は相対時刻だけで、絶対時刻は `title` 属性の中にしかない（キーボードとタッチでは見られない） |
| デザインの一貫性 | 10 | 7 | トークンの体系はしっかりしている。一方で生の px 指定が約 100 か所、同じ値の灰色トークンが 4 組、空状態の見出し要素がばらばら、所有ピルの実装が 2 通り（§3） |
| 独自性・プロダクトの魅力 | 10 | 6 | 抑えた業務 UI としての完成度は高いが、Linear 系の汎用的な見た目から一歩出ていない。drift・stale の可視化だけがこの製品らしさを出している |
| アクセシビリティ | 10 | 7 | axe の違反は 0 件、コントラスト・リフロー・reduced-motion も合格。減点はフォーカス管理の欠落 4 件、ライブリージョンが読み上げられない作り、`aria-current` の誤用、モバイル行カードのタッチ対象（§1） |
| レスポンシブ | 5 | 4 | 33 画面 × 7 幅（231 ケース）でページの横はみ出しは 0 件、切れも 0 件。タブ列の横スクロールにそれと分かる手がかりがない。行カードのチェックボックスとタイトルの当たり判定が 18px |
| パフォーマンス | 5 | 3 | JS は一覧で約 101KB gzip、LCP は 0.3 秒前後、CLS は約 0 と良好。ただし描画を止める CSS 47KB gzip のうち 76% が `@font-face` の宣言で、一覧の初回表示でフォントを 28 本・約 660KB 取りに行く（§2） |
| 実装品質・保守性 | 5 | 3.5 | knip はクリーン、アプリのコードにインライン style はなく、二重送信防止や `inert` などの作りも丁寧。減点は画面 CSS（1,599 行）が部品 CSS（1,125 行）より大きいこと、部品の上書き、魔法の数値、死んだ CSS（§3） |
| **合計** | **100** | **69.5** | |

---

## 1. アクセシビリティ（WCAG 2.2 AA）

### 1.1 自動検査（axe-core、wcag2a/aa・21a/aa・22aa）
| 幅 | 画面数 | violations | incomplete |
|---|---:|---:|---|
| 1280 | 33 | **0** | color-contrast 12（ダイアログ背面の半透明の幕で背景色が決まらないもの。手動で確認済み）、aria-prohibited-attr 1 |
| 390 | 33 | **0** | 同上 |

- 自前のコントラスト走査（表示中の全テキストノード）で 4.5:1 を下回ったのは `#76767b on #fafafa` = 4.33:1 の 1 組だけ。無効状態の「一括操作」ボタン（`btn-bulk-action`）なので 1.4.3 の対象外。
- `29-admin-users-edit` の `.input` が `aria-labelledby` を使っており、axe が incomplete を出す。見えるラベルと一致しているので実害はない。
- h1 は全画面で 1 つ。ダイアログ画面の h1 が「非表示」と出るのは、背面が `inert` になっているため（想定どおり）。

### 1.2 キーボードだけの操作（1280、editor）
| 手順 | 結果 |
|---|---|
| 一覧の表示直後 | フォーカスは BODY。1 行目のタイトルまで **Tab 21 回**（スキップリンク → ヘッダー → サブナビ → 新規 → 要対応 3 件 → フィルタ 8 項目 → 一括）。行ごとにチェックボックスとタイトルの 2 か所に止まり、一覧の Tab 停止は全部で 61 か所 |
| タイトルで Enter → 詳細 | **クライアント側の遷移**（ページの再読み込みなし）。`document.title` は更新されるが、**フォーカスは BODY に落ち、遷移の通知（ライブリージョン・h1 へのフォーカス）がない**。Void の runtime にフォーカス管理の処理がないため（`node_modules/@void/react/dist` に `focus` の処理なし） |
| 詳細 → 「編集」 | Tab 4 回で `btn-edit`。Enter → 編集画面（クライアント遷移）でも同じくフォーカスは BODY |
| 編集 → タイトルを空にして保存（Enter） | `ValidatedForm` の `blockInvalidSubmit`（`src/ui/components/fields.tsx:299-312`）が送信を止め、メッセージを出す。**フォーカスは「保存」ボタンに残ったまま**で、`scrollY=345` のときタイトル欄は画面外（`top=-108`）。フォーム全体の `role=alert` の要約もない。エラーに気付けるのは `aria-live=polite` の `field-error` だけ（3.3.1 は文言上は満たすが、実際の使い勝手は不合格） |
| ダイアログ（drift を解消） | Diff タブから Tab 16 回 → Enter。初期フォーカスはダイアログ本体（`tabIndex=-1`）でよい。Tab は「キャンセル → 確定 → (ブラウザ UI) → キャンセル」と巡回し、背面には出ない（`inert` が 7 要素）。**Esc で閉じた後のフォーカスは BODY で、開いたボタン `btn-accept-fingerprint` に戻らない**（`dialog.tsx:53-61` は `router.visit` するだけ） |
| ユーザーメニュー | Esc で閉じると summary に戻る（`frame.tsx:58-83`）。これは正しい |
| フォーカスの見た目 | 全 20 ケースの Tab 巡回で、インジケータが見えない要素は 0。`2px solid #1d5c9e`、offset 2px（入力は 0）。隠れた要素も 0（2.4.11 合格） |

### 1.3 PRG とフラッシュの後のフォーカス
- `?flash=testcase_updated` で表示すると、フラッシュは `role=status` で見出しの直下（`top=232`）に出る。**フォーカスは BODY**で、最初の Tab はスキップリンクへ行く。
- `role=status` の要素が**中身と同時に挿入される**（`frame.tsx:255-279` の `Toast`）。ページの全面読み込みでも、Void のクライアント遷移で PRG の 303 を追った場合でも、スクリーンリーダーは多くの場合これを読み上げない。成功を音声で受け取れない。
- 「閉じる」（Tab 13 回目）を押すと**ボタンごと消えて、フォーカスは BODY に落ちる**（2.4.3 の観点で不適切）。次の Tab は `tab-basic-info` へ進むので、見失いはするが致命的ではない。
- 閉じた後も URL に `?flash=` が残り、再読み込みすると再表示される（軽微）。

### 1.4 スクリーンリーダー向けの意味付け
- **表**: 一覧の `<table>` は 390px で `display:block`、`tr` を `grid`、`thead` を `none` にしても、Chromium のアクセシビリティツリーでは table / row / cell が保たれている（aria スナップショットで確認）。行カードの各セルは `::before` のラベル付きで、例えば「ステータス archived」と読まれる。
  **一覧の表には accessible name（caption・aria-label）がない**（トークン表は `caption` あり。`tokens.tsx:37`）。一覧で列見出しの `scope` もない（`testcase-list.tsx`。他の表には付いている）。
- **タブ**: `nav[aria-label=テストケースの表示]` 内のリンクに `aria-current=page` が付いていて、`role=tablist` は使っていない。JS なしで動く作りとして妥当。件数は「変更履歴 （ 3 件）」と読まれる（括弧の中に空白が入る）。タブパネル（`#tab-panel`）には名前がないが、先頭に h2 があるので許容範囲。
- **ピル**: `group "状態": "approved 所有: human drift"`。所有は視覚的に隠した接尾辞で補い、絵文字は `aria-hidden` にしている。良い。
- **`aria-current` の誤用**: 一覧の「クリア」（`btn-clear-filters`）に `aria-current="page"` が付く。Void の `Link` は href が現在の URL と同じなら自動で付けるため、フィルタなしの状態では「現在のページ、クリア」と読まれる。
- パンくずの区切り「/」が `listitem` 内のテキストとして読まれる（`/ 決済確認画面に…`）。軽微。

### 1.5 reduced-motion・ズーム・リフロー
- `prefers-reduced-motion: reduce` で `.btn` の transition は `1e-05s` になる（`base.css:152-159`）。スピナーの回転も 1 回で止まる。合格。
- 640px（1280 の 200% 相当）と 320px（400% 相当）の 33 画面で、横はみ出し・内容の切れはいずれも 0 件。1.4.10 合格。

---

## 2. パフォーマンス

### 2.1 本番ビルド
dev サーバを止めないよう、リポジトリを一時領域に複製し（`node_modules` はジャンクション）、`npx vite build` を実行した。所要 0.8 秒、出力は `.cloudflare/output/v1/workers/default/assets/`。

| 資源 | raw | gzip | 備考 |
|---|---:|---:|---|
| `layout-*.css`（全画面共通の唯一の CSS、描画を止める） | 153.1KB | **46.9KB** | うち `@font-face` が **137 個 = 104.3KB（gzip 35.6KB、76%）**。アプリの CSS 本体は 48.8KB（gzip 9.2KB） |
| `pages-client-*.js`（React DOM と router） | 258.5KB | 73.5KB | 全ルート共通 |
| `jsx-runtime-*.js` | 53.0KB | 18.7KB | 全ルート共通 |
| 一覧ルートの JS 全体（manifest の依存を全部たどった合計 + layout） | 約 339KB | **約 101.6KB** | 9 ファイル |
| 詳細ルートの JS 全体 | 約 350KB | 約 104.5KB | 11 ファイル |
| woff2 | 136 ファイル / 5.8MB | — | Noto Sans JP の分割 120 本（1 本 80〜93KB）+ Inter・JetBrains Mono の cyrillic / greek / vietnamese など |

### 2.2 実測（390×844、DPR 3、dev サーバ）
dev サーバはモジュールを束ねずに配信し、CSS も HTML に埋め込むため、**JS の本数・バイト数は本番の値ではない**。フォント・HTML・LCP・CLS は本番に近い値として扱える。

| ページ | CPU | FCP | LCP（要素） | CLS | TBT 近似 | long task | フォント |
|---|---|---:|---:|---:|---:|---:|---|
| 一覧（cold） | 1x | 272ms | 272ms（`a.case-title`） | 0 | 0 | 0 | **28 本 / 660KB** |
| 一覧（cold） | 4x | 316ms | 316ms | 0 | 27ms | 2 | 同上 |
| 詳細（cold） | 4x | 260ms | 260ms（h1） | 0 | 27ms | 1 | 19 本 / 471KB |
| 詳細（warm） | 4x | 368ms | 368ms | 0.0008 | 26ms | 1 | キャッシュ |

- ハイドレーションの負荷は小さい。CPU 4x でも long task は 1〜2 本、TBT は 30ms 未満。DOM は一覧で 688 ノード、詳細で 163。
- 一覧の初回表示でかかるリクエスト（本番の推計）: HTML 1 + CSS 1 + JS 9 + **フォント 28** = 約 39 本。フォントが本数の 7 割、バイト数の大半を占める。日本語の本文が多いと、unicode-range で分割した Noto のサブセットが次々に必要になる。
- HTML（本番相当。マークアップとページデータ）は一覧で約 47KB + `__VOID_PAGE_DATA__` 5.3KB。
- LCP が速いのは `font-display: swap` で初めにシステムフォントを描くため。実際のデバイスと 4G 回線では、フォント 660KB の取得中に**字形が切り替わる FOUT** が長く続く（CLS には出にくいが、見た目はちらつく）。

---

## 3. 実装品質・デザインの一貫性

### 3.1 トークンの使い方（DESIGN.md ↔ CSS）
- **色の直書き**はトークン外で 2 か所だけ: `components.css:40`（`.btn-primary:active` の `#000000`。DESIGN にある値だがトークンにしていない）、`components.css:823`（`.flash-close:hover` の `rgba(0,0,0,.06)`。DESIGN にもない）。
- **フォントサイズの直書き**: `11.5px` が 3 か所（`components.css:681` `.cell-mono`、`screens/testcase-detail.css:169`・`:228`）。どれもトークンの段階（11 / 12）にない。`14px`（`components.css:836`、`:901`。空状態の見出し）と `16px`（`base.css:10`、`layout.css:31`）にもトークンがない。
- **余白の直書き**: 余白・間隔のプロパティでトークンの段階（4/8/12/16/20/24/32/48）と同じ値を px で書いた宣言が **102 か所**（例 `components.css:12` `padding: 0 12px`、`:602` `padding: 12px 12px 10px`、`base.css:119`）。
  1px 以外の px リテラルの数: components 126、testcase-detail 95、testcase-list 82、layout 52、account 15。段階にない値（9 / 10 / 17 / 19 / 22 / 26 / 28px）も混ざっている。
- **同じ値のトークンが重複**している: `--stale-*`・`--status-approved-*`・`--human-*`（および `.pill-neutral`）が `#f5f5f5 / #525257 / #8c8c91` で同値。`--agent-bg` と `--status-archived-bg` も同値。`--brand-mark` と `--focus-ring` も同値。意味ごとの別名にするなら、基礎トークンを参照する形（`--human-bg: var(--neutral-bg)`）にしないと、値が別々に変わってしまう。
- DESIGN.md に載っていないトークン: `--bg-menu-hover`、`--ink-active-hover`（DESIGN には `#2b2b2e` が直接書いてある）、`--step-given/when/then`、`--duration`。
- **ブレークポイント**: DESIGN §7 は 1100 / 860 / 760 だが、`screens/testcase-list.css:436` に `761–900px` がある（DESIGN に記載なし）。各メディアクエリが数値の直書きで、5 ファイルに分散している。

### 3.2 画面 CSS による部品の上書き（DESIGN §6「部品の見た目を上書きしない」に反する）
- `.pill` の折り返しを 3 つの画面ファイルが別々に変えている: `testcase-list.css:323`（`overflow:hidden; text-overflow:ellipsis`）、`testcase-detail.css:135`・`:141`・`:337`（`white-space:normal; overflow-wrap:anywhere`）、`account.css:301`。→ 部品側に `.pill-wrap` / `.pill-truncate` の変種を用意すべき。
- `.data-table` を画面ごとに作り直している: `testcase-detail.css:567-600`（`.stack-table` で block 化）と `testcase-list.css:448-` の行カード。「狭い幅で表をラベル付きの積み重ねにする」仕組みが 2 通りある。
- `.empty-state` に `account.css:236`（`.error-code`）、`.code-block` に `account.css:159` の `padding: 8px 12px` の上書き。

### 3.3 重複・死んだコード
- **所有ピルの実装が 2 通り**: `OwnershipPill`（`badges.tsx:39`。視覚的に隠した接尾辞と `title` 付き）と、詳細のプロパティ欄の `<Pill tone={…'agent':'human'}>{tc.ownership}</Pill>`（`testcase-detail.tsx:432`。接尾辞なし）。同じ情報が画面によって違う読まれ方をする。
- **`Caret` が 2 つ**: `frame.tsx:32` と `testcase-list.tsx:287`（open で向きが変わる版）。
- **空状態が 7 か所で手書き**され、見出しの要素がばらばら: `h2.empty-state-title`（`projects.tsx:42`、`testcase-list.tsx:567`・`:577`）と `p.empty-state-title`（`tokens.tsx:141`、`users.tsx:48`）、見出しなし（`testcase-detail.tsx:817`・`:852`）。共通の `EmptyState` 部品がない。
- **日時の表示**: `<time>` を出すのは `tokens.tsx:21` の私有の `DateTimeText` と `users.tsx:94` のインラインだけ。一覧の更新日時は `<span title>`（`testcase-list.tsx:511`）。DESIGN §6「日時は `<time dateTime title>`」が守られていない。
- **死んだ CSS**: `.pill-danger`（`components.css:442-448`）は `Pill` の型には `'danger'` があるのに使う所がない。`Pill` の型にある `'draft'` も未使用。それ以外のクラスはすべて TSX から参照されている（動的な `pill-${status}`・`is-${kind}` も確認済み）。knip の未使用 export は 0。
- **インライン style**: アプリのコードには 0。ただし Void の `<Link>` が `style="touch-action:manipulation"` を属性として出力する（フレームワーク由来。CSP は属性を許しているので実害はない）。
- **CSS の規模**: `screens/testcase-list.css` 655 行、`screens/testcase-detail.css` 632 行、`screens/account.css` 312 行（認証・トークン・ユーザー・プロフィール・エラー画面がひとつのファイル）。画面 CSS の合計 1,599 行は部品 CSS の 1,125 行より大きい。全部が `app.css` から 1 枚に束ねられて、全画面で読み込まれる（ログイン画面も一覧用の 655 行を受け取る。gzip 9KB なので実害は小さい）。

### 3.4 部品 API の一貫性
- test ID の props 名がばらばら: `testId`、`titleTestId`、`closeTestId`、`overlayTestId`、`nameTestId`、`projectNameTestId`。
- `Pill`（`tone` で意味を指定）と `StatusPill` / `OwnershipPill`（ドメインの値を渡す）が並んでいて、呼び出し側が意味色を選んでいる（`testcase-detail.tsx:424`、`:890` は「有効」に `tone="success"`）。
- `Dialog` の `tone='danger'` と `SubmitButton` の危険表示の関係が型で結び付いていない。

---

## 4. レスポンシブ

| 幅 | 横はみ出し | 内容の切れ | 備考 |
|---|---:|---:|---|
| 320 | 0/33 | 0 | 詳細のタブ列は横スクロール（`components.css:689-697`）。「Identity 1」が右端で切れて見え、続きがあることを示すフェードや影がない |
| 390 | 0/33 | 0 | 一覧は行カード。カード全体（370×112）は押せず、当たり判定はタイトルのリンク（高さ 18px）とチェックボックスのラベル（24×18）だけ |
| 640（200% ズーム相当） | 0/33 | 0 | |
| 834 / 1024 / 1440 | 0/33 | 0 | 1440 は `--page-max: 1408px` で余白も適切 |

- **タッチ対象（2.5.8）**: 390 と 320 の一覧で、行カードのチェックボックスのラベル 24×18 とタイトルのリンク 18px が縦に近接し、上位 2 行と drift 絞り込みの行で 24px 円の間隔の例外も満たさない（自前計測で `SPACING-FAIL`）。DESIGN §6 の「クリック範囲はセル全体（40×46）」はデスクトップの表だけで成り立っていて、行カードでは 24×18 に縮んでいる。
- 編集画面のタグ削除ボタン `.tag-remove`（`testcase-detail.css:498`、`padding: 0 2px`）は文字 1 個分の大きさしかない（シードにタグ付きの作成画面がないので計測はできていない）。

---

## 5. 改善の機会（効果の大きい順）

| # | 問題 | 根拠 | 変更 | 効果 | コスト | リスク |
|---|---|---|---|---|---|---|
| 1 | クライアント遷移の後、フォーカスが BODY に落ち、遷移が通知されない | §1.2。Void の runtime にフォーカス管理がない | `layout.tsx` に、URL が変わったら `main h1` に `tabIndex=-1` を付けてフォーカスする（またはルートを通知する `role=status` の領域を置く）フックを 1 つ足す。ダイアログ画面は除く | スクリーンリーダーとキーボード利用者の現在地がずれなくなる（2.4.3・4.1.3） | S（0.5 日） | 低。スクロール位置の復元と干渉しないよう `preventScroll` を使う |
| 2 | 送信を止めた検証エラーの後、フォーカスが保存ボタンに残り、エラー欄が画面外 | `fields.tsx:299-312`。計測では `titleTop=-108` | `blockInvalidSubmit` で最初の不正な欄に `focus()` する（必要ならフォーム先頭に `role=alert` の要約を出す） | 3.3.1 の実際の使い勝手が改善し、無言で失敗することがなくなる | S | 低。回帰スイートは testid でエラー文言を見ているだけ |
| 3 | 描画を止める CSS の 76% が `@font-face`、一覧の初回でフォント 28 本・660KB | §2.1・§2.2 | (a) Inter・JetBrains Mono の未使用サブセット（cyrillic / greek / vietnamese / latin-ext）を除いた `@font-face` を自前で読み込む（Fontsource の個別サブセット CSS を import）。(b) Noto Sans JP の自前配信をやめて OS の日本語フォント（Hiragino・Yu Gothic UI・Noto Sans CJK）を優先するか、本文だけを可変ではない 400/500 の 2 本に絞る。(c) `latin` の Inter を `preload` する | CSS が gzip 47KB → 15KB 前後、初回のフォント要求 28 本 → 数本。低速回線での FOUT とデータ量が大きく減る | M | 中。見た目（字形）が OS によって変わる。DESIGN §3 の改訂が要る |
| 4 | ダイアログを Esc や「キャンセル」で閉じた後、フォーカスが開いたボタンに戻らない | §1.2。`dialog.tsx:53-61` | 閉じる先の URL に `#<trigger-id>` を付ける、または `sessionStorage` に開いた要素の testid を残し、戻った画面で復元する。最低でも #1 の h1 フォーカスに落ちるようにする | 2.4.3。確認ダイアログを多用する詳細画面の操作が途切れない | S〜M | 低 |
| 5 | フラッシュの `role=status` が中身と同時に挿入され、読み上げられない。閉じるとフォーカスが消える | §1.3。`frame.tsx:255-279` | 空の `role=status` 領域を `layout.tsx` に常に置き、ハイドレーション後に文言を入れる。閉じたらフォーカスを `main` か h1 へ移す。閉じたときに `?flash=` を `replaceState` で消す | 成功・失敗が音声で伝わる（4.1.3） | S | 低。`data-testid="toast"` の要素構造は保つ |
| 6 | トークンの迂回と同値トークンの重複 | §3.1。余白の直書き 102 か所、`11.5px` 3 か所、灰色の同値 4 組 | 基礎トークン（`--neutral-*`）を足して意味トークンをそこへの参照にする。`--text-mono-small: 11.5px`（または 11 に統一）、`--text-h3: 14px` を足す。余白の直書きは機械的に `var(--space-*)` へ置き換え、stylelint の `declaration-strict-value` 相当で禁止する | DESIGN との食い違いが今後増えない。テーマ変更が 1 か所で済む | M（1 日） | 低。見た目は変えない置換 |
| 7 | 部品の重複と画面 CSS による上書き | §3.2・§3.3。`.pill` を 3 ファイルで上書き、`EmptyState` が 7 か所で手書き、`Caret`×2、所有ピルが 2 通り、`<time>` の不統一 | `components.css` に `.pill-wrap` / `.pill-truncate` と、表を積み重ねる変種（`.data-table-stack`）を足す。`EmptyState`・`DateTime`・`Caret` を `src/ui/components` に共通化する。詳細のプロパティ欄を `OwnershipPill` に置き換える。死んだ `.pill-danger` と `Pill` の型の `'danger' / 'draft'` を消す | 画面 CSS が 1,599 行から 1,200 行前後に減り、読み上げも統一される | M | 低〜中。testid を保つこと（`docs/screens/**` と照合） |
| 8 | モバイルの行カードの当たり判定が小さい。一覧の表に名前がない。`aria-current` の誤用 | §4・§1.4 | 行カードのチェックボックスのラベルを `min-height: 44px` にし、タイトルのリンクを `::after` でカード全体に広げる（チェックボックスは前面に出す）。表に `aria-label="テストケース一覧"` を付け、`th scope="col"` を足す。`btn-clear-filters` は `Link` ではなく `<a>`、または `aria-current={undefined}` を明示する | 2.5.8 の確実な合格、片手での操作性、スクリーンリーダーでの誤った「現在のページ」がなくなる | S | 低。`ui/40-nojs.spec.ts` と行の testid に影響しない |

（番号外）320px のタブ列に横スクロールの手がかり（端のフェード）を付ける。一覧の更新日時を `<time>` にして、絶対時刻を行カードでは見える形で出す。ブレークポイント 900px を DESIGN に記載するか 860px に寄せる。

---

## 6. 良かった点（変えないこと）
- JS なしで全部動く作り（`<details>`・リンクのダイアログ・PRG）と、JS がある時の補強（`inert` の付与、Esc、二重送信防止、`(scripting: enabled)` での一括バーの切り替え）が一貫している。
- axe の違反 0、フォーカスリングは全要素で見える、コントラストは全組合せで AA、reduced-motion に対応、231 ケースで横はみ出し 0 件。
- トークンの体系が DESIGN.md と 1 対 1 で対応していて、色の直書きはほぼない。
- 行カードでも表の意味付けが保たれ、ラベルの読み上げ（「ステータス archived」）まで考えてある。
- ハイドレーションが軽い（CPU 4x で TBT 30ms 未満）。ルートごとに分割された JS も小さい。
