# S-10 テストケース詳細

| 項目 | 値 |
|---|---|
| ID | S-10 |
| 画面名 | テストケース詳細 |
| 種別 | ページ |
| URL | `/projects/:pid/testcases/:id` |
| 対応 UC | UC-10, UC-11, UC-13, UC-15, UC-16, UC-20, UC-21, UC-28 |
| 最低ロール | viewer（ステータス変更・編集・アーカイブは editor+） |
| スペック | 定義済み |


> **実装**: `pages/projects/[pid]/testcases/[id]/index.*`（状態変更は `status-confirm.*`）。変更操作: 状態変更は `POST …/:id/status-confirm?changeStatus`。ブラウザは JSON API を呼ばず、ページのローダ/アクションが業務モジュールを直接呼ぶ（下の「API 呼び出し」は対応する業務操作の参照）。対応表は [screens.md](../../screens.md#実装の対応表pages-と名前付きアクション)。

---

## ワイヤーフレーム

```
┌──────────────────────────────────────────────────────────────┐
│ ← テストケース一覧                                           │
│                                                              │
│ 有効期限切れカードで決済を試みるとエラーが返る                │
│ ステータス: [draft ▼]  所有権: human                         │
│ [drift ⚡ 解消する]  [stale 🔺 origin-1]                     │
│                                                [編集]        │
│                                                              │
│ [基本情報] [Gherkin] [Diff ●] [変更履歴 3] [Identity 1]  │
│ ─────────────────────────────────────────────────────────    │
│                                                              │
│ 対象:     com.example.PaymentService#charge                  │
│ カテゴリ: 異常系                                             │
│                                                              │
│ Given:                                                       │
│   有効期限が過去のカード情報が登録されている                  │
│                                                              │
│ When:                                                        │
│   そのカードで 1,000 円の決済を実行する                       │
│                                                              │
│ Then:                                                        │
│   決済が拒否され、エラーコード CARD_EXPIRED が返る            │
│                                                              │
│ パラメータ: なし                                             │
│                                                              │
│ メタデータ:                                                  │
│   タグ: [payment] [card-validation]                          │
│   作成元: discovery                                          │
│                                                              │
│                                          [アーカイブ]        │
└──────────────────────────────────────────────────────────────┘
```

---

## 要素カタログ

### ヘッダー領域

| 要素名 | 種別 | data-testid | 条件付き表示 | 備考 |
|---|---|---|---|---|
| 戻るリンク | リンク | `link-back-to-list` | 常時 | パンくずの「テストケース」項目の文字。S-08 に遷移。`?from=` があればその一覧（同じ絞り込み・ページ）に戻る（I-02） |
| レビューキュー | ナビ（`aria-label=レビューキュー`） | `queue-nav` | `?from=` があるとき（I-33。直接開いた・絞り込みの無い一覧から開いたケースには出さず、位置のクエリも走らせない） | パンくずの行の右（760px 以下はパンくずの下の行）。「絞り込み: …」（`queue-filter`、760px 以下は非表示）・位置「残り N 件」（`queue-position`。このケースを含めて一覧の順でこれ以降に残る該当件数。I-20。読み上げ用に視覚的に隠した「該当 N 件中 n 件目」、条件から外れていれば見える文言も「条件外 · 残り N 件」、残りが無ければ「条件外 · 残りなし」（「残り 0 件」と書かない。C4）・前へ / 次へ（`queue-prev` / `queue-next`、無いときは `aria-disabled` の灰色）。前後は一覧と同じ順（作成日時の新しい順） |
| 短い ID | テキスト（mono） | （なし） | 常時 | ID の先頭 8 文字。`title` に完全な ID |
| タイトル | テキスト表示（h1） | `testcase-title` | 常時 | テストケース名 |
| 属性 | 定義リスト | （なし） | 常時 | ラベル付き: ステータス（ピル）・作成元（`manual` は「手動」）・所有（`display-ownership`、`machine` / `human`）・観測（1 つの痕跡。C3、I-31: drift「drift · 最終観測 18分前」（時刻は drift の検出ではなく最終観測なので主語を書く。C4、I-36）/ stale「stale（14日前から未観測）」/ アーカイブ済 / 観測なし（n分前から。識別子がすべて stale の承認済み）/「信頼度 82%」（`formatConfidence`。一覧の行と同じ整数の %。C4）/ 手動管理（観測されたことがない）。時刻は識別子の最終観測、`title` に絶対時刻） |
| ステータスドロップダウン | ドロップダウン | `select-status` | editor+: 操作可能 / viewer: 読み取り専用表示 | draft / approved / archived。JS 有効時はポインタ（開いた一覧）での選択で確認ダイアログへ遷移する。閉じた select を矢印・Home/End・文字入力で動かした値は候補にとどめ（WCAG 3.2.2。C4、I-36）、select 上の Enter か、そのとき現れる「変更」ボタンで確認へ進む。JS 無しは常に「変更」ボタン |
| 所有権表示 | テキスト+アイコン | `display-ownership` | 常時 | `machine` または `human` + アイコン |
| drift バッジ | バッジ | `badge-drift` | `drift=true` のときのみ表示 | 属性「観測」の痕跡「drift · 最終観測 n分前」（C3。文言は C4） |
| stale バッジ | バッジ | `badge-stale` | `is_stale=true` のときのみ表示 | 属性「観測」の痕跡「stale（n日前から未観測）」（C3。最終観測が 1 分未満なら「直近の同期から未観測」。C4） |
| drift バナー | 通知（`role=region`） | （なし） | `drift=true` かつ Diff タブ以外 | 1 行の説明。viewer だけ「Diff を確認」リンク（editor+ はヘッダーの主操作 `btn-review-diff` が同じ役。I-22）。Diff タブでは出さない（判断カードが同じ情報を持つ） |
| stale バナー | 通知（`role=region`、stale の灰） | （なし） | `is_stale=true` | 「{origin} の最新の同期で、このテストケースの識別子が観測されませんでした。対象のコードやテストが削除・移動された可能性があります。」+「Identity を確認」（Identity タブ以外。draft のキューの stale の下書きではヘッダーの主操作 `btn-review-identity` と重なるので出さない。C5、I-43）。アーカイブはヘッダーの主操作 `btn-archive` に一本化（C2 でバナー内のボタンは廃止） |
| 観測なしバナー | 通知（`role=region`、`aria-label="観測なしの通知"`、stale の灰） | `unobserved-banner` | 承認済みで、TTL 内の識別子がすべて stale（一覧の `unobserved=true` と同じ規則、`loadTrace`） | C4、I-38。「観測なし: 承認済みですが、{origin} の同期で n分前から観測されていません。対象のコードやテストが削除・移動された可能性があります。（editor+）仕様として不要になっていればアーカイブしてください。」+「Identity を確認」（`unobserved-banner-identities`、Identity タブでは出さない） |
| 差分を確認 | リンク（主ボタン。主操作が別のとき（stale の drift など）は従属グループの控えめなボタン） | `btn-review-diff` | editor+ かつ `drift=true` かつ archived でない かつ Diff タブ以外 | Diff タブ（`?tab=diff`、`from` 付き）へ。判断は S-12 の判断カードで行う（I-22） |
| Identity を確認 | リンク（主ボタン） | `btn-review-identity` | editor+ かつ draft のキュー（`from` が `status=draft`、stale 絞り込みを除く）の stale の下書き（drift なし）かつ Identity タブ以外 | C5、I-43。Identity タブ（`?tab=identities`、`from` 付き）へ。何も変えない（Enter → Enter でもアーカイブ・承認しない） |
| 承認して次へ | リンク（drift・stale でなければ主ボタン。それ以外は従属グループの「承認」: drift ありとキュー内の stale の下書きは ⚠ 付きの警告色（読み上げ「承認（drift が未解消）」/「承認（stale のまま）」）、キュー外の stale は控えめなボタン。C5、I-43: draft のキューの stale の下書きでも主ボタンにしない） | `btn-approve-next` | editor+ かつ `status = draft` | `status-confirm?to=approved&next=<次のケース ID>`（キューの最後と `from` が無いときは `next=list`、文言「承認して一覧へ」）。確認後、次のケースの詳細（同じ `from`）へ 303 し、承認のフラッシュをそこで出す（I-01） |
| 閲覧のみ | バッジ（目のアイコン） | （なし） | viewer | 操作ボタンの代わり |
| 編集ボタン | ボタン | `btn-edit` | editor+ かつ `status != archived` | S-11 編集画面へ遷移（独立したページ。パンくず末尾に「編集」。`from` を引き継ぐ）。approved で drift・stale が無ければ主ボタン |
| アーカイブボタン | ボタン | `btn-archive` | editor+ かつ `status != archived` | `status-confirm?to=archived`（`from` 付き）。stale なら主ボタン、それ以外は従属グループの select の後ろ（編集の隣）。`from` があれば確認後に一覧の次のケースへ（I-20） |
| 復帰ボタン | ボタン | `btn-restore` | editor+ かつ `status == archived` | draft に復帰 |

主操作（`btn-primary`、`data-primary-action`）は状態ごとに 1 つ（I-22、`src/ui/primary-action.ts`）。優先順: archived →「復帰」、stale・観測なし（承認済みで識別子がすべて stale。一覧の `unobserved=true` と同じ規則。C4、I-38）→「アーカイブ」、drift →「差分を確認」（drift のある下書きも。Diff タブでは判断カードの「観測内容を採用」が主操作なのでヘッダーには出さない）、draft →「承認して次へ」、approved →「編集」。ただし draft のキュー（`from` が `status=draft`、`is_stale=true` の絞り込みを除く）では stale の下書きは「Identity を確認」（`btn-review-identity`。I-28: 着地後と確認ダイアログの両方で Enter が既定になるため、アーカイブを既定にしない。C5、I-43: バナーが「アーカイブしてください」と言う下書きの主操作を「承認して次へ」にもしない。承認（警告付き）とアーカイブは従属グループに並ぶ。Identity タブでは主操作なし）。`?from=` 付きで確定後に着地した（`?flash=`）ケースでは主操作にフォーカスを置く: サーバ HTML の `autofocus`（JS 無しでも）と、JS 有効時の focus.ts（キーボードで Enter → 確認ダイアログの確定ボタンに初期フォーカス → Enter で 1 件を処理。I-33）。`from` が無い着地（「保存して drift を解消」の後など）や主操作の無い着地は h1（サーバ HTML でも `tabindex=-1` + `autofocus`。C4、I-36）。ステータス select（ラベル「状態」、JS 無しでは「変更」ボタン付き）と「アーカイブ」は回帰の契約が直接操作するため、「その他」メニューに畳まずに表示したまま副操作として並べる。

**操作の並び（C3、I-31、[`c3-header-a`](../../design/juice/c3-header-a.html)）**: 主操作 1 つ（黒）+ 同じ行の枠付き従属グループ 1 つ: [主操作が取らなかったレビュー操作（差分を確認・承認）] | [状態 select（ラベルは視覚的に隠す）+ JS 無しの「変更」] | [編集 · アーカイブ]（グループ内は枠のない控えめなボタン）。archived は「復帰」+ select だけ。単独の「承認」ボタン（`btn-approve`）は C3 で廃止した（「承認して次へ」と同じ操作。回帰スイートは使っていない）。390 では主操作が全幅の行、グループがその下の行。ステータス確認ダイアログの背面は詳細と同じ描画（キューバー・観測の痕跡を含む）で、select は確定前の現在の値を示す。

**一覧の文脈（`?from=`）**: 一覧（S-08）のクエリ（絞り込み・カーソル・件数）を 1 つの `from` パラメータに入れて詳細へ渡す（絞り込みの無い先頭ページからは付けない＝従来の URL のまま。そのときのキューは一覧全体）。タブ・編集・ステータス確認・drift 解消確認・観測内容の採用確認・前へ / 次へ・パンくずの「テストケース」はすべて `from` を引き継ぐ。`from` があるときの確定（承認して次へ・アーカイブ・drift を解消・観測内容を採用）は、処理後に一覧の順で次のケースへ 303 し（無ければ `from` の一覧へ）、フラッシュはそこで出す（I-20）。`from` が無ければ従来どおり同じケースに戻る。値はサーバで正規化する（未知のキー・値は捨てる）。`next` はプロジェクト内のケース ID か `list` だけを受け付け、リダイレクト先はサーバが組み立てる（オープンリダイレクトなし）。位置と前後は `queuePosition`（src/server/testcases.ts）が 1 回のバッチ（件数 2・自身の一致 1・前後 1 行ずつ）で求める（残り = 該当件数 − 自分より前の件数）。

日時（作成日時・更新日時・観測日時・履歴・Identity の最終観測）は「YYYY-MM-DD HH:mm UTC」と時刻帯を付けて表示する（I-13）。Diff の見出しは Given / When / Then / パラメータ。タブ直下の見出し（h2）はタブ名と重なるため視覚的に隠す（見出し構造としては残す）。プロパティ欄: machine 所有なら見出しの右に「自動観測」、信頼度は数値 + 小さなバー + 「観測元: {origin}」（所有は見出しの属性に出すので欄からは外した）。

drift 解消ボタン（`btn-accept-fingerprint`）はヘッダー領域には配置しない（drift バナーの「drift を解消」は testid を持たないリンク）。構造化 Diff タブ（S-12）内にのみ配置する（ヘッダーとタブ内の両方に置くと、同一 `data-testid` が1画面に重複し E2E テストで危険なため）。詳細は [S-12「アクション」](./S-12-structured-diff.md)を参照。

### ステータスドロップダウンの遷移制約

| 現在の status | 選択可能な値 | 備考 |
|---|---|---|
| draft | `approved`, `archived` | — |
| approved | `draft`, `archived` | draft = 差し戻し |
| archived | `draft` のみ | approved への直接遷移は不可 |

ステータス変更時、確認ダイアログを表示:
- draft → approved: 「このテストケースを承認しますか？」
- approved → draft: 「承認を取り消し、下書きに戻しますか？」
- \* → archived: 「このテストケースをアーカイブしますか？」
- archived → draft: 「このテストケースを復帰しますか？」

### タブバー

| 要素名 | 種別 | data-testid | 条件付き表示 | 備考 |
|---|---|---|---|---|
| 基本情報タブ | タブ | `tab-basic-info` | 常時 | デフォルトアクティブ |
| Gherkin タブ | タブ | `tab-gherkin` | 常時 | S-13 Gherkin ビュー |
| 構造化 Diff タブ | タブ | `tab-diff` | 常時クリック可能（drift 時にドットインジケータ付き。スペック D-13-4） | S-12 構造化 Diff。drift 時に `●` 表示 |
| 変更履歴タブ | タブ | `tab-history` | 常時 | S-14 変更履歴 |
| Identity 情報タブ | タブ | `tab-identities` | 常時 | per-origin の同定情報 |

### 基本情報タブ（デフォルト）

| 要素名 | 種別 | data-testid | 備考 |
|---|---|---|---|
| 対象 (target) | テキスト表示 | `display-target` | 未設定の場合「—」表示 |
| カテゴリ | バッジ表示 | `display-category` | 日本語ラベル（正常系/異常系/境界値/エラーハンドリング） |
| Given セクション | テキスト表示 | `display-given` | 複数行対応 |
| When セクション | テキスト表示 | `display-when` | 複数行対応 |
| Then セクション | テキスト表示 | `display-then` | 複数行対応 |
| パラメータテーブル | テーブル表示 | `display-parameters` | null/空の場合「なし」表示 |
| パラメータ行 | テーブル行 | `param-display-row-{index}` | name, inputs, expected の 3 列 |
| メタデータセクション | コンテナ | `display-metadata` | — |
| タグバッジ | バッジ | `display-tag-{value}` | 読み取り専用表示 |
| 作成元 (created_origin) | テキスト表示 | `display-origin` | `manual` / `discovery` 等 |
| 信頼度 (confidence) | テキスト表示 | `display-confidence` | null の場合「—」。0.0〜1.0 の値を整数の % で表示（「87%」、`formatConfidence`。一覧の行と同じ。C4: 浮動小数の端数「0.8700000000000001」を出さない） |
| ソース参照 (source_ref) | テキスト/リンク | `display-source-ref` | null の場合非表示。ファイルパス + 行番号 |
| 作成日時 | テキスト表示 | `display-created-at` | — |
| 更新日時 | テキスト表示 | `display-updated-at` | — |
| バージョン | テキスト表示 | `display-version` | OCC バージョン番号 |

### Identity 情報タブ

| 要素名 | 種別 | data-testid | 備考 |
|---|---|---|---|
| Identity テーブル | テーブル | `identity-table` | — |
| Identity 行 | テーブル行 | `identity-row-{id}` | — |
| origin 列 | テキスト | `identity-origin-{id}` | 衛星識別子 |
| external_ref 列 | テキスト | `identity-ref-{id}` | 当該 origin の参照 ID |
| stale 状態列 | バッジ | `identity-stale-{id}` | per-origin stale 状態。true で 🔺 表示 |
| 最終観測日時列 | テキスト | `identity-last-seen-{id}` | — |

---

## 状態バリエーション

| 状態 | 表示変化 |
|---|---|
| viewer ロール | ステータスは読み取り専用テキスト。編集・アーカイブ・復帰・drift解消ボタン非表示 |
| editor+ ロール | 全操作要素が表示 |
| status=draft | 編集・アーカイブボタン表示。復帰ボタン非表示 |
| status=approved | 編集・アーカイブボタン表示。復帰ボタン非表示 |
| status=archived | 復帰ボタン表示。編集・アーカイブボタン非表示。ステータスドロップダウンは draft のみ選択可 |
| ownership=machine | 所有権に 👻 アイコン表示 |
| ownership=human | 所有権に人型アイコン表示 |
| drift=true | drift バッジ + 主操作「差分を確認」。構造化 Diff タブにドットインジケータ |
| drift=false | drift バッジ非表示 |
| is_stale=true | stale バッジ + stale バナー（説明・Identity へのリンク）。主操作はアーカイブ（draft のキューの下書きは「Identity を確認」。C5、I-43） |
| is_stale=false | stale バッジ非表示 |
| 幅 ≤860px | 1 カラム。ステップ（Given/When/Then）→ パラメータ → タグ → プロパティ欄の順（本文をファーストビューに出す） |
| 幅 ≤760px | タブ 5 つと件数を横スクロールなしで 1 行に収める |
| parameters=null | 「パラメータ: なし」表示 |
| parameters あり | パラメータテーブル表示 |
| confidence=null | 信頼度セクション非表示 |
| source_ref=null | ソース参照セクション非表示 |
| 編集モード（S-11） | 基本情報タブの表示内容がフォームに切り替わる |

---

## API コール

| トリガー | メソッド | パス | ヘッダ/パラメータ | レスポンス処理 |
|---|---|---|---|---|
| 画面表示 | GET | `/api/v1/projects/:pid/testcases/:id` | — | `ETag` ヘッダを保持（OCC 用）。レスポンスで全フィールド描画 |
| ステータス変更 | PATCH | `/api/v1/projects/:pid/testcases/:id` | `If-Match: "<version>"`, body: `{ "status": "..." }` | 200 → 画面再描画 + 新 ETag 保持 |
| アーカイブ | PATCH | `/api/v1/projects/:pid/testcases/:id` | `If-Match: "<version>"`, body: `{ "status": "archived" }` | 200 → 画面再描画 |
| 復帰 | PATCH | `/api/v1/projects/:pid/testcases/:id` | `If-Match: "<version>"`, body: `{ "status": "draft" }` | 200 → 画面再描画 |
| drift 解消 | POST | `/api/v1/projects/:pid/testcases/:id/accept-fingerprint` | `If-Match: "<version>"` | 200 → drift=false に更新、新 ETag 保持 |
| Identity 情報タブ表示 | GET | `/api/v1/projects/:pid/testcases/:id/identities` | — | `{ items: [...] }` で Identity テーブル描画 |
| Gherkin タブ表示 | GET | `/api/v1/projects/:pid/testcases/:id?format=gherkin` | — | text/plain レスポンスを整形表示 |
| 構造化 Diff タブ表示 | GET | `/api/v1/projects/:pid/testcases/:id/diff` | — | diff オブジェクトでフィールド差分を描画 |
| 変更履歴タブ表示 | GET | `/api/v1/projects/:pid/testcases/:id/history` | `cursor?`, `limit?` | `{ items, next_cursor, has_more }` で時系列表示 |

---

## 画面遷移

| アクション | 遷移先 | 備考 |
|---|---|---|
| 戻るリンク押下 | S-08 テストケース一覧 | `from` の一覧（絞り込み・ページを保持） |
| 前へ / 次へ | 同じ一覧の前後のケースの詳細 | `from` を引き継ぐ |
| 承認して次へ → 確認 | 次のケースの詳細 + フラッシュ「テストケースを承認しました」 | 次が無ければ `from` の一覧 + 同じフラッシュ |
| 差分を確認 | 同じケースの Diff タブ（S-12） | `from` を引き継ぐ |
| アーカイブ → 確認（`from` あり） | 一覧の次のケースの詳細 + フラッシュ「テストケースをアーカイブしました」 | 次が無ければ `from` の一覧。`from` が無ければ自画面 |
| 編集ボタン押下 | S-11 テストケース編集（独立したページ） | `from` を引き継ぐ。保存後は同じケース（drift が残れば Diff タブ） |
| Gherkin タブ | S-13 Gherkin ビュー（タブ内） | — |
| 構造化 Diff タブ | S-12 構造化 Diff ビュー（タブ内） | — |
| 変更履歴タブ | S-14 変更履歴（タブ内） | — |
| アーカイブ後（`from` なし） | 自画面（status=archived で再描画） | archived 状態の詳細表示 |

---

## エラー状態

| エラー | HTTP | コード | 表示 |
|---|---|---|---|
| テストケース未存在 | 404 | `NOT_FOUND` | 「テストケースが見つかりません」エラーページ |
| 認証切れ | 401 | `UNAUTHORIZED` | ログイン画面にリダイレクト |
| OCC 競合（ステータス変更時） | 409 | `OCC_CONFLICT` | トースト「更新が競合しました。最新の内容を確認してください」+ 再読み込みボタン |
| If-Match 未指定 | 428 | `PRECONDITION_REQUIRED` | クライアントバグ（ユーザーには表示されない想定） |
| drift 未発生で accept-fingerprint | 422 | `NO_DRIFT` | トースト「このテストケースには drift が発生していません。」（S-12 と共通の文言） |

---

## トースト/通知メッセージ

| トリガー | 種別 | メッセージ |
|---|---|---|
| ステータス → approved | 成功 | 「テストケースを承認しました」 |
| ステータス → draft（差し戻し） | 成功 | 「テストケースを下書きに戻しました」 |
| ステータス → archived | 成功 | 「テストケースをアーカイブしました」 |
| archived → draft（復帰） | 成功 | 「テストケースを復帰しました」 |
| accept-fingerprint 成功 | 成功 | 「drift を解消しました」 |
| 観測内容を採用（S-12） | 成功 | 「最新の観測を採用し、drift を解消しました」（`testcase_observation_adopted`） |
| OCC 競合 | エラー | 「更新が競合しました。最新の内容を確認してください」 |
| 編集保存成功（S-11 から） | 成功 | 「テストケースを更新しました」 |
| machine→human 遷移発生 | 情報 | 「所有権が machine から human に変更されました。以後 Discovery の自動更新は停止します」 |

---

## 確認ダイアログ

| トリガー | data-testid | タイトル | 本文 | ボタン |
|---|---|---|---|---|
| ステータス → approved | `dialog-confirm-approve` | ステータスの変更 | 「このテストケースを承認しますか？」（「承認して次へ」から来たときは「承認後、一覧の次のテストケースを開きます」を添える。`status-confirm-advance`）。drift のあるケースでは警告バナー `status-confirm-drift-warning`「drift が未解消です: {origin} の最新の観測はこの仕様と異なります。承認しても drift は残ります。」+ リンク「先に差分を確認」（`status-confirm-review-diff`、Diff タブへ）。stale のケース（draft、どのキューでも）では警告バナー `status-confirm-stale-warning`「stale です: {origin} の最新の同期で、このテストケースの識別子が観測されませんでした（対象のテストが削除・移動された可能性があります）。承認しても stale は残ります。不要ならアーカイブしてください。」+ リンク「Identity を確認」（`status-confirm-review-identity`、Identity タブへ）。承認はそのまま可能（I-28 / I-36）。警告があるときは確定ボタンが警告色の `.btn-warn`（黒の主ボタンにしない）で、初期フォーカスは最初の警告のリンク（下記） | [キャンセル] [承認]（「承認して次へ」/「承認して一覧へ」） |
| （共通） | — | — | machine 所有のケースでは箇条書きに「所有権が machine から human に変わります」「以後 {origin} による自動更新が停止します」（origin 不明なら「エージェント」）を足す | — |
| ステータス → draft | `dialog-confirm-revert` | ステータスの変更 | 「承認を取り消し、下書きに戻しますか？」 | [キャンセル] [差し戻し] |
| ステータス → archived | `dialog-confirm-archive` | アーカイブ | 「このテストケースをアーカイブしますか？」（`from` があれば「アーカイブ後、一覧の次のテストケースを開きます」を添える。`queue-advance-note`） | [キャンセル] [アーカイブ]（`from` があれば「アーカイブして次へ」/「アーカイブして一覧へ」） |
| archived → draft | `dialog-confirm-restore` | 復帰 | 「このテストケースを復帰しますか？」 | [キャンセル] [復帰] |
| accept-fingerprint | `dialog-confirm-accept-fp` | drift を解消 | 「最新の観測を確認済みとし、drift を解消しますか？」（fingerprint を採用し、内容は変わらないことを箇条書きで示す。`from` があれば `queue-advance-note`） | [キャンセル] [drift を解消]（`from` があれば「…して次へ」/「…して一覧へ」） |
| 観測内容を採用 | `dialog-confirm-adopt-observation` | 観測内容を採用 | S-12「観測内容の採用確認」を参照 | [キャンセル] [観測内容を採用] |

この画面の確認ダイアログ（ステータス変更・アーカイブ・drift を解消・観測内容を採用）は初期フォーカスが確定ボタン（`SubmitButton initialFocus` → `data-initial-focus` とサーバ HTML の `autofocus`。JS 無しでも確定ボタンから始まる。Enter でそのまま確定、Escape / キャンセルで戻る。I-22 / I-33）。ただし警告付きの承認確認（drift / stale）は、初期フォーカスが安全な一手（「先に差分を確認」/「Identity を確認」、`initialFocusProps`）で、確定ボタンには置かない（C4、I-36: キューで Enter → Enter と押しても警告付きのケースは承認されない。承認は Tab で確定ボタンへ移って押す）。採用・解消の確認の背面も詳細と同じ描画（キューバー・観測の痕跡）にする（C4）。問い・対象・結果の箇条書きは `aria-describedby` でダイアログに結ばれ、確定ボタンから始まっても読み上げられる。
