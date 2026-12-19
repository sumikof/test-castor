# S-12 構造化 Diff ビュー

| 項目 | 値 |
|---|---|
| **画面 ID** | S-12 |
| **画面名** | 構造化 Diff ビュー |
| **種別** | タブ（S-10 テストケース詳細内） |
| **URL** | `/projects/:pid/testcases/:id#diff` |
| **対応 UC** | UC-15 |
| **最低ロール** | viewer（閲覧）/ editor（accept-fingerprint 操作） |


> **実装**: `pages/projects/[pid]/testcases/[id]/index.*` の `?tab=diff`（drift 解消の確認は `accept-fingerprint-confirm.*`、観測内容の採用確認は `adopt-observation-confirm.*`）。変更操作: `POST …/:id/accept-fingerprint-confirm?accept`、`POST …/:id/adopt-observation-confirm?adopt`。ブラウザは JSON API を呼ばず、ページのローダ/アクションが業務モジュールを直接呼ぶ（下の「API 呼び出し」は対応する業務操作の参照）。対応表は [screens.md](../../screens.md#実装の対応表pages-と名前付きアクション)。

---

## 目的

drift が発生したテストケースについて、canonical（現在のテスト仕様）と最新 committed 観測の差分をフィールド単位で構造化表示する。差分を確認した上で、判断カードの 3 択（観測内容を採用 / 観測を基に編集 / drift を解消（現在の仕様を維持））で drift を片付ける（I-08 / I-15。デザインは docs/design/juice/c2-drift.html）。

---

## ワイヤーフレーム

```
┌──────────────────────────────────────────────────────────┐
│ [基本情報] [Gherkin] [構造化Diff ●] [変更履歴]           │
│ ─────────────────────────────────────────────────────    │
│                                                          │
│ ┌ 判断カード ───────────────────────────────────────────┐ │
│ │ 2 フィールドに差分があります（Given・Then）          │ │
│ │ ● discovery-ci  3 時間前  fingerprint 1a2b… → 9c1d…  │ │
│ │ [観測内容を採用]  [観測を基に編集]  [drift を解消…]   │ │
│ └──────────────────────────────────────────────────────┘ │
│ 現在の仕様 → 最新の観測     ■ 現在の仕様  ■ 最新の観測   │
│                                                          │
│ Given:                                                   │
│ - カート内に商品が1点ある                                │
│ + カート内に商品が1点以上ある                             │
│                                                          │
│ When:                                                    │
│   （変更なし）                                           │
│                                                          │
│ Then:                                                    │
│ - 合計金額が表示される                                   │
│ + 合計金額と送料が表示される                             │
│                                                          │
│ Parameters:                                              │
│   （変更なし）                                           │
│                                                          │
└──────────────────────────────────────────────────────────┘
```

---

## 要素カタログ

### タブバー

| 要素 | 型 | data-testid | 説明 | 条件 |
|---|---|---|---|---|
| 基本情報タブ | tab | `tab-basic-info` | S-10 基本情報へ切替 | 常時表示 |
| Gherkin タブ | tab | `tab-gherkin` | S-13 Gherkin ビューへ切替 | 常時表示 |
| 構造化 Diff タブ | tab (active) | `tab-diff` | 現在のタブ。drift 時にバッジ `●` 付き | 常時表示・**常時クリック可能**（スペック D-13-4）。drift 未発生時も disabled/グレーアウトにはしない。クリックすると canonical のみ表示（下記「Diff 不在時」参照） |
| 変更履歴タブ | tab | `tab-history` | S-14 変更履歴へ切替 | 常時表示 |
| Identity 情報タブ | tab | `tab-identities` | Identity 情報へ切替 | 常時表示 |

### Diff ヘッダー

| 要素 | 型 | data-testid | 説明 | 条件 |
|---|---|---|---|---|
| 判断カード | section | `drift-decision` | 差分の要約と 3 択。見出し（`drift-decision-title`）は「N フィールドに差分があります（Given・Then）」、内容が観測と一致していれば「現在の仕様は最新の観測と一致しています（fingerprint だけが未採用です）」 | drift=true かつ観測あり |
| Origin 表示 | pill | `diff-origin` | 最新観測の origin 名（例: `discovery-ci`） | drift=true 時のみ表示 |
| 観測日時表示 | time | `diff-observed-at` | 相対時刻（「3 時間前」）。`title` / `datetime` に UTC の日時 | drift=true 時のみ表示 |
| fingerprint | text（mono） | （なし） | 「fingerprint 旧 8 文字 → 新 8 文字」 | drift=true 時のみ表示 |
| Diff ヘッダーラベル | text | `diff-header` | 判断カードの下のツールバー「現在の仕様 → 最新の観測」+ 凡例（赤 = 現在の仕様 / 緑 = 最新の観測） | drift=true 時のみ表示 |

### Diff コンテンツ

| 要素 | 型 | data-testid | 説明 | 条件 |
|---|---|---|---|---|
| Given Diff セクション | diff-block | `diff-section-given` | Given フィールドの差分表示 | drift=true 時のみ |
| When Diff セクション | diff-block | `diff-section-when` | When フィールドの差分表示 | drift=true 時のみ |
| Then Diff セクション | diff-block | `diff-section-then` | Then フィールドの差分表示 | drift=true 時のみ |
| Parameters Diff セクション | diff-block | `diff-section-parameters` | Parameters フィールドの差分表示 | drift=true 時のみ |
| 削除行（canonical 側） | text (styled) | `diff-line-removed` | `-` プレフィックス + 赤背景。変わった部分は濃い赤の `<mark class="diff-inline">` | 該当フィールドに差分がある場合 |
| 追加行（観測側） | text (styled) | `diff-line-added` | `+` プレフィックス + 緑背景。変わった部分は濃い緑の `<mark>` | 該当フィールドに差分がある場合 |
| 文脈行 | text | `diff-line-context` | 両方に共通の行（プレフィックスなし） | 該当フィールドに差分がある場合 |
| 変更なし | 行のまとまり | `diff-no-change` | フィールドの行をそのまま（文脈行の見た目で）表示し、カード見出しに「変更なし」 | 該当フィールドに差分がない場合 |
| 省いた変更なしの行 | 行 | `diff-gap` | 「⋯ n 行は変更なし」（C4、I-36） | 変更の前後 3 行を超える変更なしの連続（2 行以上）があるとき |
| 残りの省略 | 注記 | `diff-rest` | 「残り n 行（差分 -a / +b）は省略しています。全文は基本情報タブと編集画面にあります」（変更が無ければ「残り n 行（変更なし）…」）（C4、I-36） | フィールドの描画行が上限（200 行）を超えたとき |

行の差分は `src/domain/line-diff.ts`（LCS の行差分。連続する削除・追加のまとまりは「- + - +」と対にして交互に並べ、対の行は共通の前後を除いた中央を強調。中央が行の 8 割を超えるときは強調しない）。パラメータは 1 行 1 例（`[名前] 入力: … | 期待値: …`）で比べる。各カードの見出しに「差分あり」+「-n / +m」または「変更なし」+「0 変更」（`diff-tag`。参照ペインでは「同一」）。見出しの「-n / +m」は常にフィールド全体の件数。

**描画行の上限（C4、I-36、`src/ui/scenario-lines.ts` の `diffWindow`）**: 1 フィールドは最大約 5,000 行（10,000 文字）あり、全行を描くと 3 フィールドで HTML 5.9MB・DOM 12 万になった（c3-tech）。描くのは変更行と前後 3 行の文脈だけで、それより長い変更なしの連続は 1 行の「⋯ n 行は変更なし」（`diff-gap`）に畳む（1 行だけなら畳まずに出す）。さらに 1 フィールド 200 行（`DIFF_MAX_ROWS`。畳んだ行は数えない。削除と追加の対は分けないので 1 行超えることがある）で打ち切り、残りは「残り n 行（差分 -a / +b）は省略しています」（`diff-rest`）。変更の無いフィールドは先頭から 200 行。展開の操作は置かない（JS 不要。全文は基本情報タブ・Gherkin タブ、観測の全文は「観測を基に編集」の事前入力にある）。編集画面の参照ペインも同じ窓で描く（S-11）。実測（3 フィールド × 5,000 行が全部置き換わった観測、dev）: Diff タブ HTML 5.9MB → 277KB、DOM 12 万 → 2,598。採用・解消の確認ダイアログの背面（同じ Diff タブ）も同じ上限で描き、キューバーと観測の痕跡も詳細と同じに出す（C4）。

### Diff 不在時（drift=false）

| 要素 | 型 | data-testid | 説明 | 条件 |
|---|---|---|---|---|
| Drift 未発生メッセージ | text | `diff-no-drift` | 「現在 drift は発生していません。canonical のみ表示します。」 | drift=false 時 |
| Canonical 表示（Given） | text | `canonical-given` | 現在の Given テキスト | drift=false 時 |
| Canonical 表示（When） | text | `canonical-when` | 現在の When テキスト | drift=false 時 |
| Canonical 表示（Then） | text | `canonical-then` | 現在の Then テキスト | drift=false 時 |
| Canonical 表示（Parameters） | text | `canonical-parameters` | 現在の Parameters 表示 | drift=false 時 |

### アクション

| 要素 | 型 | data-testid | 説明 | 条件 |
|---|---|---|---|---|
| 観測内容を採用 | link（主ボタン。所有が human のケースでは副ボタン） | `btn-adopt-observation` | 「観測内容の採用確認」ダイアログへ。確定すると Given / When / Then / パラメータを観測の値に置き換え、続けて drift を解消する。所有が human のケース（人が編集・作成した内容）では説明に「人が編集した内容は失われます。」（`adopt-loses-human-edits`）を添え、主ボタンにも `data-primary-action` にもしない（C5、I-43） | drift=true かつ観測あり かつ内容が観測と異なる かつ editor 以上 |
| 観測を基に編集 | link（副ボタン） | `btn-edit-from-observation` | S-11 を `?prefill=observed` で開く（観測値で事前入力 + 参照ペイン） | 同上 |
| drift を解消（現在の仕様を維持） | link | `btn-accept-fingerprint` | 文言「drift を解消」（ダイアログ・フラッシュと同じ動詞）+ 補足「現在の仕様を維持」。最新観測の指紋を採用して drift を解消する（canonical の内容は変わらない）。内容が観測と一致しているときはこれだけを主ボタンで出す。所有が human のケースでは黒の主ボタン（推奨の見た目）。ただしキューのフォーカスはここにも置かない（下記） | drift=true かつ editor 以上。viewer には非表示 |

Diff タブではページ上部の drift バナーもヘッダーの「差分を確認」も出さない（判断カードが同じ役）。`from`（一覧の文脈）はすべての操作に引き継ぐ。

### 観測内容の採用確認（`…/:id/adopt-observation-confirm`）

独立した URL の確認ダイアログ（JS 無しで動く）。drift が無い・観測が無いときは Diff タブへ 302。

| 要素 | 型 | data-testid | 説明 |
|---|---|---|---|
| ダイアログ | dialog | `dialog-confirm-adopt-observation` | タイトル「観測内容を採用」 |
| 置き換える項目 | 箇条書き | `adopt-observation-fields` | 「Then・パラメータ を {origin} の観測（3 時間前）の値に置き換えます」。差分の無い項目は変わらないこと、fingerprint を採用して drift を解消すること、を続けて示す |
| キューの注記 | text | `queue-advance-note` | `from` があるとき「採用後、一覧の次のテストケースを開きます」 |
| キャンセル | link | `btn-dialog-cancel` | Diff タブへ |
| 確定 | submit | `btn-dialog-confirm` | 初期フォーカス。`from` があれば「観測内容を採用して次へ」/「…して一覧へ」 |

確定（`?adopt`、hidden `version` / `observation`（ダイアログに出した観測の ID）/ `from`）は `adoptObservation`（src/server/testcases.ts、I-27）: 4 フィールドの更新と fingerprint の採用を **1 つの UPDATE + 条件付きの履歴 INSERT の 1 バッチ**（G-03）で行う。UPDATE の条件は「version が確認時のまま・drift あり・確認した観測が今も最新の committed 観測」。どれかが崩れていれば何も変えない（同期の commit は drift 済みのケースの version を上げないので、観測 ID で確かめる）。

| 結果 | 遷移 | フラッシュ |
|---|---|---|
| 成功（`from` あり） | 一覧の次のケース（無ければ `from` の一覧） | `testcase_observation_adopted`「最新の観測を採用し、drift を解消しました」 |
| 成功（`from` なし） | 同じケースの Diff タブ（drift なし表示） | 同上 |
| drift が既に無い | Diff タブ | `testcase_no_drift` |
| 確認した後に新しい観測が届いた | Diff タブ（新しい観測で表示し直す。何も変わらない） | `testcase_observation_changed`「確認した後に新しい観測が届いたため、何も変更していません。差分を確認し直してください」（warn） |
| version 競合（他の人が先に更新・解消） | Diff タブ（何も変わらない） | `occ_conflict` |

**変更履歴**: 内容が変わる場合は 2 件。`updated`（変わったフィールドだけの before / after）→ `status_changed`（`drift: true → false`、`fingerprint: 旧 → 新`）。version は +2。内容が既に観測と一致していれば `status_changed` の 1 件だけで +1。drift は human 所有のケースだけに起きるので所有権は変わらない。

---

## 状態バリエーション

| 状態 | 表示内容 |
|---|---|
| **drift=true** | 判断カード + Diff ヘッダー + 全フィールドの差分表示 |
| **drift=true・観測なし** | 「drift はありますが、比較できる観測が見つかりません」+ drift を解消 |
| **drift=false** | Diff 未発生メッセージ + canonical のみ表示。Accept Fingerprint ボタン非表示 |
| **viewer ロール** | 差分と判断カードの要約は閲覧可能だが 3 択のボタンは非表示 |
| **editor/admin ロール** | 差分閲覧 + 3 択 |
| **幅 ≥761px** | 判断カードの 3 択を横に並べる（834 でも横並び。C5、I-43） |
| **幅 ≤760px** | 判断カードの 3 択を縦に積む |
| **所有が human の drift**（C5、I-43） | キューのフォーカス先（`data-primary-action`）は判断カードの見出し `drift-decision-title`（`tabindex=-1`。差分を読む位置）。Enter では何も起きないので、キューから Enter（差分を確認）→ Enter → Enter と押しても人の編集を観測で上書きしない（JS 有効・無効とも実測）。machine 所有は従来どおり「観測内容を採用」に着く |
| **タブ disabled** | drift=false 時、タブは選択可能だがバッジ `●` なし。クリック時は canonical のみ表示 |

---

## API 呼び出し

| トリガー | メソッド | パス | 説明 |
|---|---|---|---|
| タブ選択時 | GET | `/api/v1/projects/:pid/testcases/:id/diff` | Diff データ取得 |
| Accept Fingerprint クリック時 | POST | `/api/v1/projects/:pid/testcases/:id/accept-fingerprint` | drift 解消 |

### GET /api/v1/projects/:pid/testcases/:id/diff

**レスポンス（drift あり）:**
```json
{
  "has_drift": true,
  "origin": "discovery-v1",
  "observed_at": 1719392400000,
  "canonical": {
    "given": "カート内に商品が1点ある",
    "when": "注文確定ボタンを押す",
    "then": "合計金額が表示される",
    "parameters": null
  },
  "latest_observation": {
    "given": "カート内に商品が1点以上ある",
    "when": "注文確定ボタンを押す",
    "then": "合計金額と送料が表示される",
    "parameters": null
  },
  "diff": {
    "given": {
      "before": "カート内に商品が1点ある",
      "after": "カート内に商品が1点以上ある"
    },
    "then": {
      "before": "合計金額が表示される",
      "after": "合計金額と送料が表示される"
    }
  }
}
```

**レスポンス（drift なし）:**
```json
{
  "has_drift": false,
  "origin": null,
  "observed_at": null,
  "canonical": { "given": "...", "when": "...", "then": "...", "parameters": null },
  "latest_observation": null,
  "diff": null
}
```

### POST /api/v1/projects/:pid/testcases/:id/accept-fingerprint

**リクエストヘッダ:**
```
If-Match: "3"
```

**リクエスト:** ボディなし

**レスポンス 200:**
```json
{
  "id": "uuid",
  "fingerprint": "sha256:new-fingerprint...",
  "drift": false,
  "version": 4,
  "updated_at": 1719392400000
}
```

---

## 画面遷移

| 操作 | 遷移先 |
|---|---|
| 基本情報タブクリック | S-10 基本情報 |
| Gherkin タブクリック | S-13 Gherkin ビュー |
| 変更履歴タブクリック | S-14 変更履歴 |
| Identity 情報タブクリック | S-10 Identity 情報 |
| Accept Fingerprint 成功 | `from` なし: 同一タブ（drift=false 状態に遷移）。`from` あり: 一覧の次のケース（無ければ一覧）、フラッシュ `testcase_drift_accepted` |
| 観測内容を採用 → 確定 | 上の「観測内容の採用確認」の表 |
| 観測を基に編集 | S-11（`?prefill=observed`）。保存後はこのタブに戻る |

---

## エラー状態

| エラー | HTTP | code | UI 表示 |
|---|---|---|---|
| OCC 競合 | 409 | `OCC_CONFLICT` | トースト：「更新が競合しました。最新の内容を確認してください」+ 再読み込みボタン |
| Drift 未発生 | 422 | `NO_DRIFT` | トースト：「このテストケースには drift が発生していません。」 |
| If-Match 未指定 | 428 | `PRECONDITION_REQUIRED` | トースト：「更新に必要な情報が不足しています。画面を再読み込みしてください。」 |
| 認証エラー | 401 | `UNAUTHORIZED` | ログイン画面にリダイレクト |
| リソース不在 | 404 | `NOT_FOUND` | 「テストケースが見つかりません。」 |

---

## トースト・通知

| 操作 | 結果 | メッセージ |
|---|---|---|
| Accept Fingerprint 成功 | success | 「drift を解消しました。」 |
| 観測内容を採用 成功 | success | 「最新の観測を採用し、drift を解消しました」 |
| Accept Fingerprint 失敗（確認後に新しい観測。hidden `observation` で固定、何も変えない） | warning | 「確認した後に新しい観測が届いたため、何も変更していません。差分を確認し直してください」 |
| 観測内容を採用 失敗（確認後に新しい観測） | warning | 「確認した後に新しい観測が届いたため、何も変更していません。差分を確認し直してください」 |
| Accept Fingerprint 失敗（OCC） | error | 「更新が競合しました。最新の内容を確認してください」 |
| Accept Fingerprint 失敗（NO_DRIFT） | warning | 「このテストケースには drift が発生していません。」 |
