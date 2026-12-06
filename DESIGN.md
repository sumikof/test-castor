# DESIGN.md — TMS デザインシステム

TMS の UI はすべてこの文書に従う。実装の正本は `src/ui/styles/`（トークンと部品の CSS）と `src/ui/components/`。
デザインの参照実装は Juice-1 が生成した HTML（`docs/design/juice/`）で、迷ったらそれを開いて同じ値を使う。

| 参照 | ファイル | 何を決めたか |
|---|---|---|
| 一覧（基準画面） | `docs/design/juice/direction-c-rev1.html` | ヘッダー、プロジェクト見出し、要レビュー件数、フィルタ、一括バー、高密度テーブル、モバイルの行カード、フラッシュ |
| 詳細 | `docs/design/juice/c-detail.html` | パンくず、タイトル行と操作、drift バナー、タブ、ステップ表、プロパティ欄、Diff、履歴タイムライン、Gherkin、Identity |
| 認証 | `docs/design/juice/c-auth.html` | 単独カードのフォーム、通知、フォームエラー、フィールドエラー |
| 詳細（レビューモード） | `docs/design/juice/c1-review-b.html` | キューバー（絞り込み・n / N・前へ / 次へ）、短い ID + h1、ラベル付き属性、状態ごとの主操作 1 つ、1 行の drift バナー、信頼度メーター（C1） |
| プロジェクト概要ハブ | `docs/design/juice/c1-hub-b.html` | 要対応サマリー、列に揃えた件数、要対応順の並び、「要対応のみ」切替、行内の「はじめかた」（C1） |
| 詳細ヘッダー（操作の集約） | `docs/design/juice/c3-header-a.html` | 主操作 1 つ + 同じ行の枠付き従属グループ（[承認（drift ありは ⚠ 警告）] · [状態 select + 変更] | 編集 · アーカイブ）、属性行の「観測」の痕跡（信頼度 / drift（n分前）/ stale（n日前から未観測）/ アーカイブ済 / 手動管理）、閲覧者の「閲覧のみ」、390 で主操作が全幅の行・グループがその下（C3、I-31）。Juice の茶色の主ボタンは使わず黒の `.btn-primary` |
| 一覧（C3） | `docs/design/juice/c3-list-b.html` | 1 行のフィルタバー（検索 1 欄・ステータス・drift / stale / 自動取り込みのトグル・「詳細 ▾」）と外せるチップ、ID・対象・理由を持つ行、最終観測 + 信頼度、印の列、ヘッダーの全選択、右に origin ごとの最終同期（C3、I-31）。ステータスピルは Juice の等幅でなく共通の `.pill`。回帰が直接操作するカテゴリ・所有・対象は ≥ 1101px で「詳細」を開かずに行内に見せる |
| ブランドマーク | `docs/design/juice/c5-header-a.html` | 4 隅ブラケット + レンズ + 焦点のマーク（墨と `--brand-mark`）、ヘッダー 22px・ログイン・セットアップ共通（C5、I-45） |
| ブランドとオンボーディング | `docs/design/juice/c2-brand-a.html` | ログイン・セットアップのカード上の製品の説明と 観測 → レビュー → 承認、プロジェクト内 0 件の「はじめかた」（枠付き 3 ステップ + 手動作成の破線枠）（C2、I-25）。CLI 名（`tms-agent`）は実在しないので、同期を始める REST 要求に置き換えた |
| 手動作成と 403 / 404（C4） | `docs/design/juice/c4-create-b.html` | 作成画面の見出し（題 + 「手動」「draft」ピル + 説明、右にキャンセル / 作成）、≥ 1101px でフォーム左・sticky の「記述ガイド」右（重複の注意を drift 色の枠で、同じ対象の既存ケース件数へのリンク・良い Given / When / Then の例・パラメータ JSON の書式例）、≤ 1100px はガイドをフォームの上の閉じた `<details>` に。403 / 404 は枠付きの 1 枚（mono の状態コード + マーカー「未観測」/「権限不足」、h1、説明、リクエストパス / ロールの事実の箱、「プロジェクト一覧へ」+ JS 時だけ「前のページへ」）（C4、I-39 / I-40）。Juice の「保存」は作成画面では「作成」、ヘッダー下の全幅罫線は引かない（§5）、対象の「必須」は付けない（任意の欄のまま） |

経緯と比較は `docs/design/decisions.md`。

---

## 1. コンセプトと原則

**「静かな台帳」** — エージェントが持ち込んだテストケースを、人が長時間かけて読み、判断する道具。画面は白い紙とインクで、色は「判断が要るもの」にだけ使う。

1. **注意は色、それ以外はインク**。色が付くのは状態（draft・archived）、要対応（新規・drift・stale）、結果（成功・エラー）、差分（削除・追加）だけ。装飾目的の色、グラデーション、イラスト、装飾アイコンは使わない。
2. **高密度でも読める**。業務アプリなので 1 画面の情報量を優先する（行高 46px、本文 13px）。代わりに整列・罫線・数字の等幅（`tabular-nums`）で読みやすさを確保する。
3. **カードを並べない**。面の区切りは 1px の罫線（hairline）。枠で囲むのは「ひとまとまりの記録」（ステップ表、プロパティ、Diff の節、ダイアログ、認証カード、モバイルの行）だけ。
4. **操作は見た目で分かる**。入力・選択・チェックボックスは必ず枠があり、主操作は黒の塗りボタン、副操作は枠線ボタン。リンクのような見た目のボタンは置かない。
5. **JS なしで完結する**。開閉はリンク・`<details>`・フォームで作る。JS は即時適用やコピーなどの付加機能だけ。

---

## 2. カラー

トークン名は `src/ui/styles/tokens.css` と同じ。値は Juice の参照実装どおり（§2.4 の AA 調整を除く）。

### 2.1 面とインク
| トークン | 値 | 用途 |
|---|---|---|
| `--bg-page` | `#ffffff` | ページ・表・ダイアログの地 |
| `--bg-subtle` | `#fafafa` | 一括バー以外の淡い面、コード地（参照実装の `--bg-header-rule` / `--bg-code`） |
| `--bg-row-hover` | `#faf9f9` | 行ホバー、一括バー |
| `--bg-selected` | `#f5f5f7` | 選択行 |
| `--bg-pill-hover` | `#f0f0f0` | テキストボタン・メニュー項目のホバー |
| `--bg-pressed` | `#eeeeee` | 押下 |
| `--bg-avatar` | `#f6f6f6` | アバター |
| `--ink-primary` | `#171717` | 本文・見出し（16.8:1） |
| `--ink-active` | `#111111` | 主ボタンの塗り |
| `--ink-secondary` | `#6e6e73` | ラベル・補足・列見出し（白地で 5.0:1） |
| `--ink-disabled` | `#76767b` | 無効状態の文字（参照実装の `--ink-icon-muted`） |

### 2.2 罫線
| トークン | 値 | 用途 |
|---|---|---|
| `--line-hairline` | `#e6e6e8` | 区切り罫、表の行罫 |
| `--line-control` | `#d4d4d8` | 副ボタン・ピルの枠（文字ラベルで識別できる部品） |
| `--line-input` | `#8e8e93` | **入力・選択・チェックボックスの枠**（白地で 3.3:1。§2.4） |
| `--line-hover` | `#6e6e73` | 入力のホバー枠 |
| `--focus-ring` | `#1d5c9e` | フォーカスリング・ブランドマーク |

### 2.3 意味の色（セマンティック）
| 意味 | 地 / 文字 / 枠 / 点 | 使う場所 |
|---|---|---|
| 成功（sync） | `#e8f6ee` / `#146c3f` / `#c5e8d4` / `#2f9e6a` | フラッシュ（成功）、Identity の有効、信頼度メーター |
| drift・注意 | `#fff6ec` / `#94512c` / `#f3dec6` / `#b87a3c` | drift マーカー・バナー、警告フラッシュ、通知 |
| stale | `#f5f5f5` / `#525257` / `--line-control` / `#8c8c91` | stale マーカー |
| エラー | `#fef2f2` / `#b91c1c` / `#f5c2c7` / 線 `#dc2626` | フィールドエラー、フォームエラー、エラーフラッシュ、危険操作 |
| status: draft・要レビュー | `#f0f7ff` / `#1f5c94` / 枠 `#cde2f7` / 点 `#2467a5` | ステータスピル、「要レビュー」件数（一覧・概要ハブ） |
| status: approved | `#f5f5f5` / `#525257` / 点 `#8c8c91` | ステータスピル（完了済みは静かに） |
| status: archived | `#f7f6f5` / `#8f4f2d` / 点 `#b87a3c` | ステータスピル |
| 所有: machine（agent） | `#f7f6f5` / `#85582b` / 点 `#b87a3c` | 所有ピル（machine はオリジン名を表示） |
| 所有: human | `#f5f5f5` / `#525257` / 点 `#8c8c91` | 所有ピル |
| Diff 削除 | `#fef2f2` / `#991b1b` / ガター `#fde2e2` / 強調 `--diff-del-emph` `#fecaca` | Diff 行、行内で変わった部分（`mark.diff-inline`）、参照ペインの差分行（現在の仕様） |
| Diff 追加 | `#ecfdf5` / `#146c3f` / ガター `#d1fae5` / 強調 `--diff-add-emph` `#bbf7d0` | Diff 行、行内で変わった部分、参照ペインの差分行（最新の観測） |

色だけで意味を伝えない。ピルとマーカーは必ず文字（`draft`、`drift` など）を持つ。

### 2.4 アクセシビリティ上の調整（参照実装との差分）
- 入力・select・チェックボックスの枠は `--line-control`（1.5:1）では WCAG 1.4.11（非テキストのコントラスト 3:1）を満たさないため、`--line-input #8e8e93` にした。
  副ボタンやピルは文字で識別できるので参照実装どおり `--line-control`。
- それ以外の文字色はすべて白地で 4.5:1 以上（`--ink-secondary` 5.0:1、各ピル文字 6:1 以上）。

---

## 3. タイポグラフィ

| トークン | 値 |
|---|---|
| `--font-sans` | `'Inter Variable', -apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Hiragino Kaku Gothic ProN', 'Yu Gothic UI', Meiryo, 'Noto Sans JP', 'Noto Sans CJK JP', sans-serif` |
| `--font-mono` | `'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, Consolas, 'Hiragino Sans', 'Yu Gothic UI', Meiryo, 'Noto Sans CJK JP', monospace` |

- 欧文は Inter と JetBrains Mono（Fontsource の可変フォント、OFL-1.1）を同梱し、自オリジンから配信する（CSP `font-src 'self'`）。
  **latin サブセットの woff2 だけ**を `base.css` の `@font-face` で読み込む（cyrillic・greek・vietnamese・latin-ext は使わない）。
- 和文は同梱しない。OS の日本語フォント（macOS / iOS: ヒラギノ、Windows: Yu Gothic UI → メイリオ、Android / Linux: Noto Sans CJK）で描く。
  Noto Sans JP の同梱（unicode-range で約 120 分割、一覧の初回で 26 本・約 570KB）は I-09 でやめた。字形は OS によって変わるが、サイズ・行高・ウェイトはこの表で固定する。
- 初回表示のフォント要求は 2 本（約 89KB）。描画を止める CSS（I-09 以前は 45KB で、その 76% が `@font-face`）の大きさは画面の追加で毎サイクル変わるので、ここには書かない。本番ビルド（`npx vite build`、manifest の依存をたどって gzip -9）で測り、評価記録（`docs/design/cycles/`）に残す。
- ウェイトは **400 と 500 だけ**（太字は 500）。OS の和文フォントで 500 が無い場合は近いウェイトで描かれる。

| 役割 | サイズ / 行高 | ウェイト | 備考 |
|---|---|---|---|
| ページタイトル（h1） | 20 / 26 | 500 | `letter-spacing: -0.4px` |
| 節見出し（h2） | 15 / 22 | 500 | 詳細の「基本情報」など |
| 強調の 1 行（`--text-lead` / `--leading-lead`） | 14 / 20 | 500 | 空状態の見出し、ハブのプロジェクト名（C2） |
| 小見出し（h3）・ラベル見出し | 12 / 16 | 500 | `--ink-secondary` |
| 本文・表セル | 13 / 18 | 400 | |
| 補助・列見出し・ボタン | 12 / 16 | 400〜500 | 列見出しは 500 + `--ink-secondary` |
| ピル・マーカー | 11 / 14 | 400（マーカーは 500） | |
| コード・対象・JSON | 12 / 18 | 400 | `--font-mono` |
| ブランド「TMS」 | 16 / 20 | 500 | `letter-spacing: -0.32px` |

数字が並ぶ場所（件数・日時・バージョン・ID）は `font-variant-numeric: tabular-nums`。

---

## 4. 余白・グリッド・形

- 余白の段階: `--space-1` 4 / `--space-2` 8 / `--space-3` 12 / `--space-4` 16 / `--space-5` 20 / `--space-6` 24 / `--space-8` 32 / `--space-12` 48。
  部品と骨格の CSS（`components.css`・`layout.css`）の padding / margin / gap は、この段階に一致する値をトークンで書く（C2。6・10・14px など段階にない値はそのまま）。
- 操作部品の高さ: `--control-h` 30（ボタン・コンパクト select）/ `--control-h-sm` 28（`.btn-sm`、ダイアログの閉じる。C2）/ `--input-h` 32（入力）/ `--row-h` 46（表の行）。
- ページの外周: `body` の内側に 16px（モバイル 10px）、内容の左右インセットは 10px（モバイル 4px）。
- 最大幅: `--page-max: 1408px`（ワイド画面では一覧の情報量が増える）。フォーム中心の画面は本文 720px、認証カードは 392px。
- 角丸: `--radius-xs` 4（チェックボックス・メニュー項目）/ `--radius-sm` 5（ピル・マーカー）/ `--radius-md` 6（ボタン・入力・バナー）/ `--radius-card` 10（ダイアログ・認証カード・モバイルの行）/ `--radius-full`（アバター・点）。
- 影: メニューとダイアログだけ（`--shadow-menu`、`--shadow-dialog`）。カードに影は付けない。
- 罫線: 1px。現在地の下線だけ 1.5px（サブナビ）・1px（グローバルナビ）。

## 5. ナビゲーションとページ構成

```
┌ app-header (56px, 下罫) ─ [≫ TMS] プロジェクト ユーザー管理*         [アバター ▾] ┐
│ page-head ─ (パンくず) h1 タイトル  補足                    [主操作] │
│            サブナビ: テストケース / API トークン*  （プロジェクト配下のみ）      │
│ flash（あれば）                                                      │
│ 本文                                                                  │
└───────────────────────────────────────────────────────────────────────┘
```
- グローバルヘッダー: ブランド、主ナビ（現在地は文字 500 + 下線）、右端にユーザーメニュー（`<details>`、アバター＋表示名、開くとメニューポップオーバー）。アクセシブル名は「{表示名} のユーザーメニュー」（見える名前＋視覚的に隠した接尾辞、`aria-label` は使わない）。JS 有効時は Esc と外側クリックで閉じ、Esc ではフォーカスを summary に戻す。モバイルでは主ナビをユーザーメニューの中に入れる。
- プロジェクト配下はページ見出し（プロジェクト名 h1）とサブナビ（テストケース / API トークン）を 1 つのブロックにまとめる。「← プロジェクト一覧」「設定」の重複リンクは置かない（パンくずで戻る）。サブナビと同じ名前の節見出し（トークン一覧の「API トークン」h2）は視覚的に隠す（見出し構造には残す。C3）。
- ページ見出しの下に全幅の罫線は引かない（プロフィールも他の画面と同じ。`PageHead` の `ruled` は廃止。C3）。プロフィールの節の区切りも本文の列（720px）の幅だけ（`.profile-section`。C4）。
- 詳細・作成・編集はパンくず（プロジェクト / {名前} / テストケース / {タイトル}）で現在地を示し、戻り導線はパンくずだけにする。
- 一覧から詳細へは一覧のクエリを `?from=` で渡し、パンくず・一括操作・承認して次へなど戻る経路はすべてその条件を復元する。`from` 付きの詳細はレビューキュー: キューの条件を片付ける確定（承認して次へ・アーカイブ・drift を解消・観測内容を採用）は一覧の順で次のケースへ進み、最後は一覧へ戻る（I-20）。編集の保存は同じケースに戻る（編集だけでは draft・drift は片付かない）。タブ名と同じ見出し（h2）は視覚的に隠す。
- 絶対時刻は常に「UTC」を添える。
- 「ダイアログ」は独立 URL のページ。背景に親画面を描き、上に `dialog-backdrop` を重ねる。JS 有効時は表示中の背面に `inert` を付け、フォーカスと支援技術の対象をダイアログ内に閉じ込める（`dialog.tsx`）。

## 6. 部品

実装は `src/ui/styles/components.css`。クラス名は下表がすべて。画面固有の CSS は `src/ui/styles/screens/*.css` に置き、部品の見た目を上書きしない。

| 部品 | クラス | 仕様 |
|---|---|---|
| 主ボタン | `.btn .btn-primary` | 黒塗り `--ink-active`、白文字 12/16 500、高さ 30、左右 12、角丸 6。ホバー `#2b2b2e`、押下 `#000` |
| 副ボタン | `.btn .btn-secondary` | 白地、枠 `--line-control`、高さ 30。ホバーで枠 `--line-hover` + 地 `--bg-row-hover` |
| 危険ボタン | `.btn .btn-danger` | 白地、文字・枠 `--error-ink`。破壊的操作の確定（失効・アーカイブの確定）だけ |
| 警告ボタン | `.btn .btn-warn`（`SubmitButton variant="warn"`） | drift の地 `--drift-bg`・枠 `--drift-border`・文字 `--drift-ink`、ホバーで白地 + 枠 `--drift-ink`。警告付きの確認（drift / stale を残したままの承認）の確定だけ。黒の主ボタンにしない・初期フォーカスを置かない（C4、I-36） |
| テキストボタン | `.btn-text`（`.muted`） | 枠なし、ホバーで `--bg-pill-hover`。閉じる・選択解除など補助操作 |
| 大きいボタン | `.btn-block` | 認証カードの送信（幅 100%、高さ 36） |
| 小さいボタン | `.btn-sm`（`.btn-secondary` などと併用） | 高さ 28（`--control-h-sm`）。ほかの文字と同じ行に並ぶ補助ナビ（キューバーの前へ / 次へ）・コード例の「コピー」（`CopyButton small`）だけ。画面 CSS でボタンの高さを上書きしない（C2） |
| 送信中 | `.btn.is-loading` | `submit-guard.ts` が付ける。文字を薄くしてスピナー（`prefers-reduced-motion` では点滅なし） |
| 入力 | `.input` / `input`・`textarea`・`select` in `.field` | 高さ 32（textarea は内容の行数の `rows`、2〜12 行。最小高さは 2 行分。C2）、枠 `--line-input`、角丸 6、13px。フォーカスは枠 `--focus-ring` + リング |
| select | `.select` | 入力と同じ枠、右にキャレット（data URI SVG） |
| チェックボックス | `input[type=checkbox]` | 16px、枠 `--line-input`、選択で黒塗り＋白チェック。クリック範囲はセル全体（40×46） |
| フィールド | `.field` > `label` + 入力 + `.hint` + `.field-error` | ラベル 12/16 500、エラーは 12px `--error-ink`、エラー時は枠 `--error-line` + 地 `#fffafa` |
| ピル | `.pill .pill-{draft,approved,archived,agent,human,success,neutral}` | 11/14、左右 8、角丸 5、先頭に 6px の点 `.dot`。所有は必ず `OwnershipPill`（周りに「所有」のラベルがある詳細の属性行は `labelled` で接頭辞の読み上げを省く）、状態は `StatusPill`、それ以外は `Pill`（`badges.tsx`）。手書きの `.pill` マークアップは置かない |
| マーカー | `.marker .marker-{drift,stale,confidence,quiet}` | 11/14 500、drift は橙地、stale は枠付き灰。confidence（C3）は `--sync-*` の地と枠 + 点 + mono の数値（詳細の「観測」の信頼度）、quiet（C3）は枠なしの灰地（「手動管理」） |
| 要対応件数 | `AttentionLink`（`badges.tsx`）= `.attention-link .is-{review,drift,stale}` | 一覧のサマリー・ハブのサマリー・ハブの件数セルの唯一の実装（C2）。意味色の地と枠（変種は色の CSS 変数だけを決める）、ホバー・現在地（`aria-current="true"`）で枠を濃く。`size="summary"`: 「ラベル + 件数（13px 500）」、0 件もリンクのまま `.is-zero` の中立色（変種の後に同じ詳細度で書き、詳細度の上乗せはしない）。`size="cell"`（`.attention-link-cell`）: 件数だけ（読み上げは「n 件」）、0 件はリンクにせず `.attention-zero` の「—」（読み上げは「0 件」）。件数はリンク先の一覧の件数と必ず一致させる（リンク先の絞り込みの正本は `src/ui/testcase-list.ts` の `ATTENTION_FILTERS`: 要レビュー = 全 draft、drift / stale = ページ専用の `archived=false` 付き。C2。観測なし = ページ専用の `unobserved=true`、C3）。内訳は `title`（ハブの要レビュー「うち自動取り込み n 件」）か、一覧では直後の文字リンク `.sync-breakdown`（「うち自動取り込み n」） |
| 概要ハブの行 | `ProjectRow`（`projects.tsx`、`.hub-table`） | 並びは要対応の量（要レビュー + drift + stale + 観測なし）の多い順、同数は名前順（C3、I-32。C4、I-38 で観測なしを加えた。`src/ui/server/project.ts`）。フッターは「要対応の多い順に表示しています」。要対応 0 は件数セルの「—」で示し、「要対応なし」ピルは置かない（C3）。テストケース 0 件のプロジェクトは名前の右に 1 行の `.onboarding-links`（`--status-draft-ink` 12 500）: トークンを発行できる人（`token.manage`）には「トークンを発行 ›」（`/tokens/new` へ直接。ハブから 4 クリックで発行、C4、I-37）、その後に「はじめかた ›」（プロジェクトの空の一覧へ。手順はそこで読む）。3 手順の帯を行ごとに繰り返さない（C3、I-32）。stale のセルには、観測なし（承認済み）が 1 件以上あるとき件数の下に「観測なし n」（`.hub-unobserved`、一覧の `unobserved=true` へ。件数 = リンク先、C4、I-38）。stale と同じ灰色の `AttentionLink` の見た目（`.attention-link-cell .is-stale`、ラベル付き、高さ 24px、上の件数と 4px 空ける）で、ハブの件数はすべてピル・当たり判定 24px 以上（C5、I-42。C4 の micro の文字リンクは 53×18px で axe target-size 違反）。サマリーのチップ「観測なし（承認済み） n」（`?metric=unobserved`）は全体で 1 件以上のときだけ。行は `id="project-<id>"` を持ち、プロジェクト作成の 303 先 `/projects?flash=project_created#project-<id>` でその行までスクロールし、`:target` で強調する（地 `--bg-selected` + 左端 3px の `--ink-active` の帯、≤ 760px のカードは枠を `--ink-active` に。JS 不要。C5、I-44） |
| パンくず行のスロット | `PageFrame` の `breadcrumbAside` → `.breadcrumb-row` | パンくずと同じ行の右端に置く画面のナビ（今はキューバーだけ）。デスクトップは 1 行（パンくずが伸び、スロットは縮まない）、≤ 760px はパンくずの下の独立した行。画面 CSS が `main` のレイアウトを変えない（C2。`main:has()` は廃止） |
| キューバー | 詳細のパンくず行のスロット（`.case-queue`） | 絞り込みタグ（micro、hairline 枠）・位置「残り N 件」（small 500、tabular。このケースを含めて一覧の順で残る該当件数。読み上げ用に視覚的に隠した「該当 N 件中 n 件目」/「このケースは条件外」を添える。I-20。このケースが条件から外れたとき（承認直後など）は見える文言も「条件外 · 残り N 件」、残りが無ければ「条件外 · 残りなし」で、「残り 0 件」とは書かない（C4））・前へ / 次へ（`.btn-secondary.btn-sm`、無効は `aria-disabled`）。モバイルは独立した行 |
| 属性行 | 詳細タイトルの下 | micro の `--ink-secondary` ラベル（ステータス / 作成元 / 所有 / 観測）の後にピル。作成元は手動なら「手動」。「観測」は 1 つの痕跡（C3、I-31、`ObservationTraceView`）: drift「drift · 最終観測 18分前」（`badge-drift`。時刻は drift の検出ではないので主語を書く。C4）・stale「stale（14日前から未観測）」（`badge-stale`）、それ以外はアーカイブ済 / 観測なし（n分前から。識別子がすべて stale の承認済み）/「信頼度 82%」（`formatConfidence`。一覧の行と同じ整数の %。C4）/ 手動管理（観測されたことがない）。時刻は識別子の最終観測（`last_seen_at` の最大。一覧の行と同じ）、`title` に絶対時刻。点の後の文字と時刻は 1 つの要素にまとめる（マーカーの flex の gap で「drift （…）」と割れないように） |
| 主操作 | 詳細タイトルの右（`data-primary-action`） | 操作の並び（C3、I-31、`c3-header-a`）: 黒の主操作 1 つ（`.btn-primary`）+ 同じ行の従属グループ `.case-subactions`（hairline 枠・`--bg-subtle`・角丸 6、中の部品は高さ 26 で主操作と同じ高さ 30 に揃える）。グループの中は [主操作が取らなかったレビュー操作: 差分を確認・承認] | [状態 select（ラベルは視覚的に隠す）+ JS 無しの「変更」] | [編集 · アーカイブ]。グループのボタンは `.btn-quiet`（枠も地もなく、ホバーで `--bg-pill-hover`）、drift のある下書きと、キュー内の stale の下書きの「承認」は `.btn-warn-quiet`（drift の色 + ⚠ `WarnIcon`、読み上げ「承認（drift が未解消）」/「承認（stale のまま）」、`title`「drift を残したまま承認します」/「stale のまま承認します」。testid は `btn-approve-next`）。単独の「承認」（`btn-approve`）は廃止（「承認して次へ」と重複）。archived は復帰 + select だけ。閲覧者は操作の代わりに「閲覧のみ」（目のアイコン、hairline 枠の `.case-readonly`）。≤ 760px は主操作が全幅（高さ 36）の行、グループがその下の全幅の行（select が伸びる、区切り線は隠す）。状態ごとに 1 つ、優先順に archived「復帰」/ stale・観測なし（承認済み、`unobserved-banner`）「アーカイブ」（先頭へ移る。観測なしは C4、I-38）/ drift「差分を確認」（drift のある下書きも。Diff タブでは出さず判断カードが主操作）/ draft「承認して次へ」/ approved「編集」（`src/ui/primary-action.ts`。I-22）。draft のキュー（`from` が `status=draft`、stale 絞り込みを除く）では stale の下書きの主操作は「Identity を確認」（`btn-review-identity`、Identity タブへのリンク。何も変えない）。承認（警告付き）とアーカイブは従属グループに同じ重さで並び、Identity タブ上では主操作なし。バナーの「Identity を確認」は主操作と重なるので出さない（C5、I-43。C3〜C4 は「承認して次へ」のままでバナーのアーカイブの勧めと食い違っていた）。drift のある下書きの承認確認には「drift が未解消」の警告（`status-confirm-drift-warning`）、stale のケースの承認確認には「stale です」の警告（`status-confirm-stale-warning`、Identity タブへのリンクとアーカイブの勧め。C4、I-36）。承認自体はどちらもできる（業務規則は変えない）。警告付きの確認は初期フォーカスが警告の安全な一手（「先に差分を確認」/「Identity を確認」）、確定は `.btn-warn`（§8.1）。状態 select は JS 有効時、ポインタ（開いた一覧）の選択で確認へ遷移し、閉じた select を矢印・文字で動かした値は候補にとどめて Enter か現れる「変更」で確認へ（WCAG 3.2.2。C4、I-36）。キューバーは `from` がある時だけ出す（I-33）。ステータス select（+ JS 無しの「変更」）・アーカイブ・承認は回帰テストの契約で副操作として見える位置に残す。閲覧者は「閲覧のみ」タグ |
| 判断カード | Diff タブ先頭の `.decision-card`（`drift-decision`） | 白地・hairline 枠・角丸 10。見出し 14/20 500「N フィールドに差分があります（Given・Then）」、メタ行（origin ピル・相対時刻の `<time>`・fingerprint 旧 → 新の mono）、3 択（`.decision-options`: 主ボタン「観測内容を採用」/ 副ボタン「観測を基に編集」/ 副ボタン「drift を解消」+ 補足「現在の仕様を維持」）。各択の下に 12px の説明。≥ 761px は 3 択を横に並べ（834 でも横並び）、≤ 760px は縦に積む（C5、I-43）。所有が human のケース（人が編集・作成した内容）では「観測内容を採用」を主にしない: 「drift を解消（現在の仕様を維持）」が黒の主ボタン、採用は副ボタンで説明に「人が編集した内容は失われます。」（`adopt-loses-human-edits`）。キューのフォーカス先（`data-primary-action`）はカードの見出し（`drift-decision-title`、`tabindex=-1`。差分を読む位置）で、Enter を押しても何も起きない（C5、I-43: Enter 3 回で人の編集を観測で上書きしない）。machine 所有は従来どおり採用が主。内容が観測と一致していれば「drift を解消」だけを主ボタンで |
| 行差分 | `.diff-card`（`.is-changed`）> `.diff-lines` > `li.diff-del / .diff-add / .diff-ctx` | カード見出しにフィールド名と `diff-tag`（「差分あり」は drift 色で右端に「-n / +m」、「変更なし」は中立）。行は mono 12/18、先頭に `-` / `+` のガター。対になった削除・追加は交互に並べ、変わった部分を `mark.diff-inline`（強調色）で示す。上にツールバー（「現在の仕様 → 最新の観測」+ 色見本の凡例）。描画行の上限（C4、I-36、`diffWindow`）: 変更行と前後 3 行の文脈だけを描き、長い変更なしの連続は `.diff-line.is-gap`（`--bg-subtle`、micro の「⋯ n 行は変更なし」）1 行に畳む。1 フィールド 200 行で打ち切り、下に `.diff-rest`（micro、`--bg-subtle`、hairline の上罫）「残り n 行（差分 -a / +b）は省略しています」。展開はない（全文は基本情報タブ・編集画面） |
| 参照ペイン | 編集画面の右（`.edit-workspace` > `aside.ref-pane`） | 編集画面では常に出す。drift が無ければ現在の仕様だけ（切替なし）、drift があれば現在の仕様 / 最新の観測を読み取り専用で切り替える。タブは `fieldset.ref-tabs`（視覚的に隠した legend「参照する内容」）の中の視覚的に隠したラジオ + ラベル（`.ref-pane:has(.ref-view-…:checked)` で切替、JS 不要、フォーカスはラベルにリング。`:has()` 非対応では 2 つを縦に並べる）。各フィールドのブロックに「差分あり / 変更なし」、差分の行に Diff の色。行は Diff と同じ窓（`li.is-gap`「⋯ n 行は変更なし」。文言は Diff タブと共通の `UNCHANGED_LABEL` / `collapsedLinesText`。C5、`.ref-rest`「残り n 行（うち差分 m 行）は省略しています」。C4、I-36）。≥ 1101px はフォーム 1.15fr : ペイン minmax(360px, .85fr) の 2 カラムで sticky、≤ 1100px はフォームの**上**に置く（保存ボタンの後ろに隠れない。C4、I-39）。ペインは `<details class="ref-fold" open>` に包み、≤ 1100px だけ見える summary「参照ペイン（現在の仕様 / 最新の観測）」で畳める（既定は開。JS なしでも同じ）、本文は ≥ 1101px で画面の高さ、≤ 1100px で最大 45vh のスクロール領域で、`tabindex=0` + `role=region` + `aria-label`「参照の本文」（キーボードでスクロールできる。C5、I-42）。文書順は**フォームが先**（C5、I-42）: ≥ 1101px は見た目（左のフォーム → 右のペイン）と Tab 順・読み上げ順が一致する。≤ 1100px はグリッドの `order: -1` でペインを上に出し、フォームの最初の Tab にフォーカスで現れる「参照ペインへ移動」（`.skip-link.skip-to-ref`、`#ref-pane` へ。≥ 1101px は `display: none`）を置く。C4 はペインが先で、1280 の最初の Tab が右のペインだった（2.4.3）（`testcase-form.css`） |
| 記述ガイド | 作成画面の右（`.create-workspace` > `aside.guide-pane`、`create-guide.tsx`） | c4-create-b（C4、I-39）。`--bg-subtle`・hairline 枠・角丸 10 の sticky ペイン、見出し帯「記述ガイド」+「参照用」。中は白地のカード 3 枚（12/17）: 重複の注意（`--drift-*` の地と枠、点付きの見出し。対象が分かるとき＝検証エラーなどでサーバーが再描画したとき、その対象を含む archived 以外の件数「POST /refunds の既存ケース（2 件）を確認 →」= 一覧 `?target=…&archived=false` へのリンクで、件数はリンク先の件数。0 件は「既存ケースはありません」、対象が無いときは一覧へのリンクだけ。JS で入力中に問い合わせることはしない）、良い Given / When / Then の例、パラメータ JSON の書式例（`pre.guide-example` mono 11/16）。フォーム 1.35fr : ガイド minmax(280px, .85fr)。≤ 1100px は同じ要素がフォームの上の閉じた折りたたみ（summary に件数「同じ対象の既存ケース n 件」）になる。ガイドは 1 回だけ描く `aside.guide-pane > details.guide-fold`（文書順はフォームの後、≤ 1100px はグリッドの `order` で上へ。≥ 1101px は `::details-content` で開いたまま見せ summary を隠す、一覧のフィルタバーと同じ手法。C5、I-44）。作成画面の見出しは題 +「手動」「draft」ピル + 説明、右にキャンセル（`btn-cancel-head`）/ 作成（`btn-create-head`、`form` 属性で同じフォームを送信、**副ボタン**: 黒の主ボタンはフォーム下の `btn-create` だけ。C5、I-44）、≤ 760px は作成が残りの幅いっぱい。フォーム下のキャンセル / 作成（`btn-cancel` / `btn-create`）はそのまま。パラメータ行は JS 有効時にサーバーと同じ規則・文言でその場で検証する（行が埋まっていれば入力 (JSON) と期待値が必須、入力は `JSON.parse` できること。`ClientRules.requiredInGroup` / `json`、`RuledInput`） |
| 信頼度メーター | プロパティ欄 | 数値 + 64×4 の SVG バー（`--sync-dot` / 下地 `--line-hairline`）+「観測元: {origin}」。machine 所有はプロパティ見出しに「自動観測」 |
| フォームエラー要約 | `ValidatedForm` 先頭（`form-error-summary`） | `.banner-error`、`role=region` + 見出しへの `aria-labelledby`（`role=alert` は付けない。§8.1）、「入力内容を確認してください（n 件）」+ 項目。項目の文言は欄の見える名前で書く（例「パラメータ 1 の期待値を入力してください」。JSON のキー名を出さない）。JS 有効時は要約にフォーカスし、項目は該当欄へのリンク（`href` は欄の実際の id）。JS 無しでも要約にサーバ HTML の `autofocus`（C4、I-36） |
| 表 | `.data-table`（`.table-scroll` で横スクロール許可） | 列見出し 12 500 `--ink-secondary`、行高 46、行罫 hairline、ホバー `--bg-row-hover` |
| 一覧のフィルタバー | `FilterBar`（`testcase-list.tsx`、`.filter-bar`） | c3-list-b。1 行: 虫眼鏡付きの検索 1 欄 `q`（タイトル・対象の部分一致 + ID の前方一致）· ステータス select（既定「すべて」、`active` =「archived を除く」は URL では `archived=false`。回帰が既定一覧の archived 行を前提にするので既定は変えない）· トグル `.toggle-pill`（drift / stale / 自動取り込み。リンクで JS 不要、オンは黒塗り）· 「詳細 ▾」`<details class="filter-more">`（カテゴリ・所有・対象）。≥ 1101px は「詳細」の中身を行内に出す（`::details-content`。回帰が `filter-category` / `filter-ownership` / `filter-target` を直接操作する）、≤ 1100px はポップオーバー（`--shadow-menu`）。ポップオーバーは summary ではなくフィルタのフォームに対して置く（761〜1100px はフォームの右端揃え・幅 `min(300px, 100%)`、≤ 760px はフォーム全幅のシート）ので、どの幅でも画面内に収まる。JS 有効時は Esc（summary へフォーカスを戻す）・外側のクリック・フォーカスが外へ出たときに閉じる（JS 無しは `<details>` の開閉だけ。C4、I-37）。2 行目は適用中の条件のチップ `.filter-chip`（リンク、× で外す）+「すべて解除」（`btn-clear-filters`）。「適用」は JS 無しのときだけ（`@media (scripting: none)`）。`target` クエリは互換で残る |
| 一覧の行 | `TestCaseTable`（`.tc-table`） | c3-list-b。列: 選択（見出しに全選択 `checkbox-select-all`、一部選択は indeterminate）· タイトル（500、1 行で省略）の下に mono 11 の ID 8 桁 · 対象（`--bg-avatar` の地、`cell-target`）· 理由（drift は `--drift-ink` で「Then に差分」= 最新の確定観測との差分フィールド、stale / 観測なしは「n日前から観測なし」= 識別子の `last_seen_at` の最大。`title` に全文、C5）· ステータス · カテゴリ · 所有 · 最終観測（右寄せ、相対時刻 + mono 11 の「信頼度 n%」、観測なしは「—」）· 更新 · 印（drift / stale / 観測なし のマーカー、無ければ「—」）。対象の列は無い（見出しの「タイトル ID · 対象」が `th-target`）。archived 行は地 `--bg-subtle` + タイトル `--ink-secondary`、選択行は `:has(:checked)` で `--bg-selected`。JS 有効時は Shift + クリックで範囲選択（I-35）。案内「Shift + クリックで範囲を選択」はマウスのある環境（`(hover: hover) and (pointer: fine)`）だけ（C4、I-37）。カテゴリは 1 行で省略（`title` に全名。列幅 128px、「エラーハンドリング」が 1 文字で改行しない）。行が 1 件以上あるとき `main` の先頭に、フォーカスで現れる「一覧へスキップ」（`.skip-link`、`skip-to-rows`、`#testcase-rows` = `tbody`）。1 行目まで Tab 22 回 → Tab 6 回 + Enter + Tab 1 回（C4、I-37）。≤ 760px のカードは行の役割を固定する（C5、I-42）: タイトル（2 行まで）/ ID · 対象と右端に最終観測 · 信頼度（`.case-observed-card`。表の列は隠す）/ 理由（ある時だけ、1 つ 1 行で 2 行まで、`title` に全文）/ ステータス · 所有 · カテゴリ · 印。高さはタイトルの行数と理由の有無だけで決まる。並び順の select（`filter-sort`、ステータスの直後）: 既定「作成の新しい順」/「信頼度の低い順」/「最終観測の新しい順」（ページ専用の `?sort=`、既存の列のデータだけ。値の無い行は最後。並べ替え中は「最終観測」列見出しに `aria-sort`。レビューキューは既定の順のまま。C5、I-45）。`?flash=` 付きの着地ではプロジェクト見出しの h1 にサーバ HTML の `autofocus`（`PageFrame` の `focusHeadingOnFlash`。JS 無効のキュー終端でもフォーカスが `<body>` に残らない。C5、I-42） |
| 観測なしのバナー | 詳細の `.case-banner`（`UnobservedBanner`、`unobserved-banner`） | 観測なし（承認済み）のケースに stale と同じ `.banner-stale` の 1 行:「観測なし: 承認済みですが、{origin} の同期で n分前から観測されていません。…不要になっていればアーカイブしてください。」+「Identity を確認」（Identity タブでは出さない）。判定は一覧と同じ（`loadTrace`、C4、I-38） |
| 参照の折り返し | 詳細のプロパティ「対象」「ソース参照」 | `/` の後と `:`・`#` の前に `<wbr>` を入れ、最後の 1〜2 文字だけが次の行に落ちないようにする（それでも収まらない部分は `overflow-wrap: anywhere`。C4、I-37） |
| 観測なし（承認済み） | 一覧のサマリーの `AttentionLink`（`sync-unobserved-count`）、印のマーカー（`badge-unobserved-{id}`）、ページ専用の `unobserved=true` | 承認済みで、TTL 内の識別子がすべて stale（同期の rollup と同じ条件 `rollupIsStale`。承認済みは rollup が `is_stale` を書かないので、既存データから読み取りで判定）。`is_stale` の行は stale 側で数え、重ねない。件数 = リンク先の件数（I-30）。0 件のときはサマリーに出さない |
| タブ | `.tabs` > `a`（`aria-current="page"`） | 13px、現在地は 500 + 下線 1.5px。件数バッジ `.tab-count`、drift は `.dot` |
| パンくず | `.breadcrumb` | 12px `--ink-secondary`、区切り「/」、現在地はインク色 |
| フラッシュ | `.flash .flash-{success,warn,error}` | 意味色の地と枠、12/16 500、角丸 6、ページ見出しの直下（`frame.tsx` の `Toast`）。画面を覆わないので JS なしでは常時表示、JS ありでは「閉じる」で隠せる |
| バナー | `.banner .banner-{warn,error,info,stale}` | フラッシュと同じ見た目でページ内に固定表示（drift 検出、stale の説明、競合）。バナーに主操作を置かない: drift・stale の操作はヘッダーの主操作（差分を確認 / アーカイブ）と Diff タブの判断カードに一本化し、バナーには移動のリンク（閲覧者向けの「Diff を確認」、「Identity を確認」）だけ。Diff タブでは drift バナーを出さない。`.btn-drift` は廃止（C2） |
| アイコン | `icons.tsx` の `PlusIcon`・`Caret`（開閉、`open` で上向き）・`ChevronIcon`（前へ / 次へ）・`WarnIcon`（警告付きの操作）・`EyeIcon`（閲覧のみ）・`SearchIcon`（一覧の検索欄）（C3） | 線のアイコンはここだけに置く（同じ形を画面ごとに書かない。C2）。装飾なので `aria-hidden` |
| 作成ボタン | `.btn-primary` + `PlusIcon`（`icons.tsx`） | 文言は「新規〜」で統一（新規プロジェクト / 新規テストケース / 新規トークン / 新規ユーザー） |
| 行の操作 | `.btn-secondary`（最終列。行カードでは右下） | 編集・失効など。行の名前リンクと同じ行き先でも、操作は見える形で置く |
| 折りたたみ | `<details>` + `.btn-secondary` の summary「〜（n）」 | 失効済みトークンなど二次的な履歴。JS なしで開閉 |
| 日時 | `RelativeTime` / `DateTime`（`time.tsx`）= `<time dateTime title="… UTC">` | 絶対時刻は UTC。列見出しに「(UTC)」。`src/ui/format.ts` の `DISPLAY_TIME_ZONE`。相対時刻は `RelativeTime`（`at`・`now`、`title` は「{titleLabel} YYYY-MM-DD HH:mm UTC{titleSuffix}」、`children` で「（n分前）」のように包む、`testId` は `<time>` 自体に付く。例: `diff-observed-at`）、絶対時刻は `DateTime`。`<time>` を手で書かない（C4、I-39）。「n分前から観測なし / 未観測」は `formatSinceLastSeen`（詳細の属性行・バナーと一覧の行の理由で共通）: 1 分未満は「たった今から」ではなく「直近の同期から」 |
| fingerprint | `Fingerprint`（`fingerprint.tsx`）= `code.fingerprint` | 先頭 8 文字の mono（折り返さない）、`title` に全体、無ければ「—」（C4、I-39） |
| 製品の説明 | `ProductBrief`（`frame.tsx`）= `.product-brief` | 認証カード（ログイン・セットアップ）の上だけ。12/18 の説明（「Agentic QA のハブ」は 500 インク色、残りは `--ink-secondary`）+ `<ol class="flow-strip">` の 観測 → レビュー → 承認。各段は 11/14 500 の `.flow-pill`（地 `--bg-subtle`、hairline 枠、角丸 5）で、点は意味色: 観測 `--agent-dot`、レビュー `--status-draft-dot`、承認 `--sync-dot`。矢印は `--line-hover`、`aria-hidden`（C2） |
| はじめかた（プロジェクト内） | 一覧の空状態の子（`.onboarding-box`、`testcase-list.css`） | 枠付き（hairline、角丸 10）の箱に見出し帯（12 500、地 `--bg-subtle`）+ 番号付きの段（24px の丸番号、13/20 500 の題、12/17 `--ink-secondary` の説明、段の間は hairline）。等幅の例は `.cmd-block`（地 `--bg-subtle`、角丸 6）+ JS 時だけの `CopyButton small`。代わりの手段は破線枠 `.manual-fallback`（`--line-control` の dashed、角丸 6）に説明 + 副ボタン（C2）。段 1 の「API トークンを発行」も副ボタン（黒の主ボタンは見出しの「新規テストケース」1 つだけ。C4、I-39） |
| 空状態 | `EmptyState`（`empty-state.tsx`）= `.empty-state` | 中央寄せ、見出し `.empty-state-title`（14/20 500 インク色）+ 説明 `.empty-state-text`（13 `--ink-secondary`、最大 400px）+ 操作 `.empty-state-actions`。上下 72px。見出しの要素は見出しの階層で決める: 本文の代わり（一覧・ハブ）は h2、h2 の節の中（トークン・ユーザー）は h3。エラーページは空状態を使わず `ErrorCard`（下の行）。何が無いかを節の見出しがすでに言っている場所（詳細のタブ）は見出しなしで説明 1 行だけ。手書きの空状態は置かない（C2）。手順を読ませる空状態（プロジェクト内 0 件の「はじめかた」）は `align="start"`（`.is-guide`）: 左寄せ、最大 720px（`--form-max`）、上 24 / 下 32、見出しは h2 の大きさ（15/22）、説明の幅制限なし |
| エラーページ | `ErrorCard`（`error-page.tsx`）= `.error-page` > `.error-card` | c4-create-b（C4、I-40）。中央の最大 560px、hairline 枠・角丸 10・内側 24/20 の 1 枚。上段に mono 28/32 の状態コードと右端のマーカー（404 は `marker-drift`「未観測」、403 は `Pill` neutral「権限不足」）、h1 17/24 500、説明 13 `--ink-secondary`、事実の箱 `dl.error-facts`（`--bg-subtle`・hairline・角丸 6、12/17、ラベルはインク色 500）、操作 `.error-actions`（主ボタン「プロジェクト一覧へ」+ JS 時だけ副ボタン「前のページへ」= `history.back()`）。404 の事実はリクエストパス（パスだけ。クエリは出さない）と、テストケースの URL なら「ID の前方一致で検索」のヒント。403 の事実は現在のロールと、ガードが能力を知っているときの必要なロール（`requirePageUser` の 403 は `forbiddenPageMessage(capability)` を message に入れ、エラーページが `CAPABILITY_MIN_ROLE` から「編集者（editor）以上 — テストケースの作成・編集・承認」を作る。`CAPABILITY_LABEL` は `format.ts`）。500 などは事実なしの同じ形 |
| ダイアログ | `.dialog-backdrop` > `.dialog` | 背景 `rgba(17,17,17,.32)`、白、角丸 10、幅 min(520px, 100%-32px)、ヘッダー（h2 15/22 500 + 閉じる ✕）、本文、右寄せの操作行。✕ は閉じ先（`closeHref`）のあるダイアログには必ず出す（C3。発行直後のトークン表示のように閉じ先を持たないものだけ出さない）。背面は親画面と同じ描画（詳細ならキューバー・観測の痕跡込み）で、ステータス select は確定前の現在の値を示す（C3）。結果の補足は灰色の箇条書きでなくバナー 1 つ（一括承認: machine 所有があれば `banner-warn`「所有の移転: 所有権が machine の n 件は human に遷移します。以後 {実際の origin 名} による自動更新が停止します。」、無ければ `banner-info`。アーカイブ・復帰は `banner-info`。C4）。件数は承認で実際に遷移する draft だけを数える（C5）。一括承認の選択に stale / drift の下書きがあれば、その前に `banner-warn`「未解消の下書き: 選択中の下書きのうち stale n 件・drift m 件は、承認しても…解消しません。この k 件は承認から除外します。」（`bulk-confirm-warning-flagged`）を出し、既定で除外する。確定ボタンは「n 件を承認（stale / drift の k 件は除外）」。操作行の上のチェックボックス「stale / drift の下書きも承認する」（`bulk-confirm-include-flagged`、プレーンなフォーム項目 `include_flagged=1`）で含める。ボタンの文言はチェックに追従（`:has()`、JS 不要）。除外する行はサーバが実行時の行から決める（フォームを信用しない。C5、I-41。単体の承認確認の警告と同じ規則 `approvalFlags`）。ダイアログの中に別の操作の折りたたみ（ユーザー編集のパスワードリセット `.reset-disclosure`）を開いている間は、フッターの キャンセル / 主操作 を隠し、見える取消・実行を 1 組にする（`:has()`。C5、I-44） |
| メニュー | `.menu-popover` > `.menu-item` | 白、枠 `--line-control`、影 `--shadow-menu`、項目 12px |
| プロパティ | `.props`（`dl`） | 枠付きの 2 列（ラベル 12 `--ink-secondary` / 値 13）、行罫 hairline |
| コード | `.code`, `.code-block` | `--font-mono` 12/18、地 `--bg-subtle`、`overflow-wrap:anywhere` |
| タグ | `.tag` | mono 11、枠 `--line-control`、角丸 4 |

### 状態
- **Hover**: 背景を一段濃く（行・メニュー・テキストボタン）、または枠を濃く（副ボタン・入力）。
- **Focus**: `:focus-visible` に 2px `--focus-ring` のアウトライン（offset 2px）。入力はフォーカスで枠も `--focus-ring`。
- **Active**: 主ボタン `#000`、副ボタン `--bg-pressed`。
- **Disabled**: 文字 `--ink-disabled`、枠 `--line-hairline`、地 `--bg-subtle`、`cursor: not-allowed`。
- **Loading**: 送信ボタンは `.is-loading` + `aria-busy`。一覧の追加読み込みは `role=status` の文言。
- **Empty**: `EmptyState`（未絞り込み・絞り込み結果なしで文言と操作を変える）。絞り込み結果なしは見出しに検索語（「「q」に一致する…」）と、解除のリンク（すべて解除 / 検索語だけ外す）を出す。
- **Error**: フィールドは `aria-invalid` + `.field-error`、フォーム全体はエラー要約（`.banner-error`、ラベル付きの region）、ページは 403/404/500 の `ErrorCard`。
- **Success**: `.flash-success`（`role=status`）。

## 7. レスポンシブ

| 幅 | 変化 |
|---|---|
| ≥ 1101px | 標準。テストケース表は 8 列（選択・タイトル・ステータス・カテゴリ・所有・最終観測・更新・印）、フィルタは 1 行 |
| ≤ 1100px | 表の固定列幅を縮め、一覧はカテゴリと更新の列を外してタイトルを 2 行まで折り返す。一覧のフィルタは「詳細 ▾」をポップオーバーに畳む（834 でフィルタ 1 行 + チップ 1 行）。詳細のプロパティ欄は右カラムのまま幅 280px |
| ≤ 1100px（フォーム） | 作成画面の記述ガイドはフォームの上の閉じた `<details>`（≥ 1101px のペインと同じ 1 要素。C5）、編集画面の参照ペインはフォームの上（畳める）。どちらも 1 カラム（`testcase-form.css`。C4） |
| ≤ 860px | 詳細は 1 カラム（`testcase-detail.css` の `.case-grid`。手順 → パラメータ → タグ → プロパティの順。主内容を先に出す）。フィルタは折り返し |
| ≤ 1100px | ハブのプロジェクト名は省略しない（折り返す。`title` に全名。C2、I-24） |
| ≤ 760px（追加） | プロジェクト概要ハブも行カード。ただし要対応のないプロジェクトは 1 行（名前・件数・最終同期の時刻）に縮め、0 件・リポジトリ・「はじめかた ›」は出さない。サマリーの区切り `.hub-sep` は隠す（C2、I-24）。一覧の行カードはタイトルのリンクがカード全体を覆い、チェックボックスの当たり判定は 44×44（左上）。カードは 3 行: タイトル（2 行まで、`title` に全文）/ ID・対象・理由（1 行で省略）/ ステータス・所有・カテゴリ・印（無ければ出さない）と右端に最終観測。ラベル・「—」・更新は出さない（C4、I-37。390 の平均 211 → 約 100px）。表の見出しは「すべて選択」の 1 行だけ残す。ハブのカードは 2 行: 名前とリポジトリ（右に最終同期の時刻と origin）/ ラベルを前に置いた件数のチップ（0 は出さない）（C4、I-37。229 → 95px） |
| ≤ 760px | 主ナビをユーザーメニューへ（表示名は視覚的に隠すだけでアクセシブル名には残す）。テストケース表は**行カード**（3 行）。外周 10px |

- ページ全体の横スクロールは禁止（`scrollWidth <= innerWidth`）。長い英数字は `overflow-wrap: anywhere`。表の横スクロールは `.table-scroll` の中だけ。
- タッチ対象は 24×24 以上（WCAG 2.5.8）。チェックボックスはセル全体がラベル。

## 8. アクセシビリティ基準（WCAG 2.2 AA）

- 文字 4.5:1、大きい文字と UI 部品の境界 3:1。
- すべての操作をキーボードで行えること。フォーカスは常に見えること（2.4.7、2.4.11）。
- 見出し構造: 各ページ h1 は 1 つ（一覧でも見える h1）。節は h2。
- 状態はテキストで伝える（ピル・マーカーは文字付き、ステータスは enum 名）。絵文字はテスト契約で必要な場所だけ `aria-hidden` で残す。
- フォームエラーは `aria-invalid` と `aria-describedby`。サーバ検証のエラー要約は §8.1（フォーカスで 1 回だけ読ませる）。
- `prefers-reduced-motion` でトランジションを止める。
- タッチ対象は 24×24 以上（2.5.8）。小さい文字リンク・閉じるボタンは余白で当たり判定を広げる（見た目の大きさは変えない）。件数のリンクはピル（`AttentionLink`、高さ 24px）にし、小さな文字リンクにしない（C5、I-42）。
- スクロールする領域（`overflow: auto` で中にフォーカスできる要素が無いもの）は `tabindex=0` + `role=region` + `aria-label` でキーボードからスクロールできるようにする（2.1.1。編集の参照ペイン本文、C5）。
- 文書順は見た目の順に合わせる（2.4.3）。幅で並びを変える時は、広い画面の順を文書順にし、狭い画面の入れ替えは CSS の `order` と、必要ならフォーカスで現れるスキップリンクで補う（編集の参照ペイン、作成の記述ガイド。C5）。

### 8.1 フォーカス管理（2.4.3・3.3.1・4.1.3、`src/ui/components/focus.ts`）
JS が無くても全部動き（全ページ読み込みで先頭から始まる）、JS がある時だけ次の補強をする。

| 場面 | フォーカスの行き先 |
|---|---|
| クライアント遷移でパスが変わった | ページの h1（`tabindex=-1` を付けて `preventScroll` でフォーカス）。同じパスでクエリだけ変わった時（絞り込み・ページ送り・タブ）は動かさない。ただしフォーカスしていた要素が消えた時は h1 |
| ダイアログ（独立 URL）を開いた | 取り消せるレビュー操作の確認（ステータス変更・アーカイブ、drift を解消、観測内容を採用）は確定ボタン（`SubmitButton initialFocus` → `data-initial-focus` とサーバ HTML の `autofocus`。JS 無しでも確定ボタンから始まる。Enter で確定、Esc で閉じる）。ただし警告付きの承認確認（drift / stale を残したまま。`approvalWarnings`）は、最初の警告の安全な一手（「先に差分を確認」/「Identity を確認」のリンク、`initialFocusProps` = `autofocus` + `data-initial-focus`）から始め、確定ボタンは `.btn-warn` で初期フォーカスなし（C4、I-36: キューで Enter → Enter と押しても警告付きのケースを承認しない。承認するには Tab で確定ボタンへ）。一括操作とトークン失効（取り消せない・件数が多い）は付けず、ダイアログ本体（`dialog.tsx`）。背面は `inert`。ダイアログの問い・対象・結果の説明は `Dialog description` に入れ、`aria-describedby` で結ぶ（確定ボタンから始まっても読み上げで内容を聞ける。I-33） |
| キューの確定後に次のケースに着いた（`?from=` と `?flash=`。全ページ読み込みでも） | そのケースの主操作（`main [data-primary-action]`）。キーボードだけで「Enter（確認を開く）→ Enter（確定）」を繰り返せる。同じパスのタブ移動でフォーカスが消えた時も主操作があればそこへ（I-22）。サーバ HTML でも主操作に `autofocus` を付けるので JS 無しでも同じ（I-33）。draft のキュー（`status=draft`）の stale の下書きでは主操作は「Identity を確認」（アーカイブも承認も Enter の既定にしない。Enter → Identity タブ → h1。C5、I-43）。所有が human の drift の Diff タブでは判断カードの見出し（読む位置）に着き、Enter では何も起きない（C5、I-43） |
| ダイアログを Esc・✕・キャンセルで閉じた | 開いた要素（直前に押したリンク・ボタンの testid を `sessionStorage` に残す）。消えていれば h1。操作を確定して `?flash=` 付きで戻った時は h1 |
| 操作を確定して `?flash=` 付きで着いた（全ページ読み込みでも）が、キューの主操作が無い | h1（キューの最後で一覧に戻った、`from` 無しの「保存して drift を解消」の後など。BODY に残さない）。詳細と一覧ではサーバ HTML でも h1 に `tabindex=-1` + `autofocus`（詳細は C4、I-36。一覧はプロジェクト見出しの h1、C5、I-42） |
| クライアント側の検証で送信を止めた | 最初の不正な欄（画面の中央へスクロール） |
| サーバの検証エラーで再描画した | フォーム先頭のエラー要約（`.banner-error`、`data-testid="form-error-summary"`）。各項目は欄へのリンク（`href="#<欄の id>"`、クリックで欄にフォーカス）。JS 無しでも要約はフォーム先頭に見え、サーバ HTML の `autofocus` でそこから始まる（リンクにはならない。C4、I-36） |
| 状態 select をキーボードで動かした | 遷移しない（3.2.2）。閉じた select を矢印・Home/End・文字で動かした値は候補で、「変更」ボタンが現れる。select 上の Enter か「変更」で確認ダイアログへ。ポインタや開いた一覧からの選択は従来どおりすぐ確認へ（C4、I-36） |
| フラッシュを「閉じる」 | ページの h1。URL の `?flash=` を `history.replaceState` で消す |

- エラー要約の読み上げは 1 回にする: 要約は `role=region` + 見出しへの `aria-labelledby` + `tabindex=-1` で、フォーカスが移った時に「入力内容を確認してください（n 件）、領域」と内容が読まれる。
  `role=alert` は付けない（フォーカスと alert の両方があると、スクリーンリーダーによっては 2 回読まれる。C2、c1-tech #7）。JS 無しの全ページ読み込みでは、どちらの方式でも自動では読まれず、要約はフォームの先頭にある。
- フラッシュは layout に常設した空の live region（`role=status`、エラーは `role=alert`）に、ハイドレーション後に文言を書き込んで読み上げる。
  見える `toast` はハイドレーション後は live role を持たない（二重に読まれないように）。
- プログラムでフォーカスする操作でない要素（h1・ダイアログ本体・エラー要約、`[tabindex='-1']`）にはフォーカスリングを出さない。操作できる要素は常に `:focus-visible` のリング。

## 9. 契約との整合（変えないもの）

`data-testid`、URL、フラッシュ文言、`<select>`・チェックボックスの要素型、option の value は回帰スイートの契約（`docs/design/ux-audit.md` §3）。デザインはこの上に載せる。
- ステータスの表示は enum 名（`draft` / `approved` / `archived`）。API・フィルタ・Gherkin と同じ語を使う。
- 一覧の所有権セルは契約で 👻 を含む。絵文字は `aria-hidden` の視覚的に隠した要素に入れ、見た目は「所有」ピルで示す（`src/ui/components/badges.tsx`）。
- 送信ボタンは `.btn` クラスを持つ（二重送信防止 `submit-guard.ts` の対象）。

## 10. 書き方のルール

- 新しい色・影・角丸・フォントをその場で書かない。必要ならまずトークンを足し、この文書を更新する。
- `data-testid` をセレクタにしない。スタイルはクラスで当てる。
- インライン `style` 属性で見た目を作らない（CSP は属性を許しているが、テーマは CSS で行う）。
