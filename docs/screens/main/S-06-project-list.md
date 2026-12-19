# S-06 プロジェクト一覧

| 項目 | 内容 |
|---|---|
| **画面 ID** | S-06 |
| **画面名** | プロジェクト一覧 |
| **種別** | ページ |
| **URL** | `/projects` |
| **対応 UC** | UC-04, UC-29 |
| **必要ロール** | viewer 以上（全認証済みユーザー） |
| **スペック状況** | 定義済み |

## 概要

組織内のプロジェクトを**概要ハブ**として一覧し、どのプロジェクトに要対応（要レビュー / drift / stale）があるかを 1 画面で比べる画面（I-06）。
各件数はそのプロジェクトの絞り込み済みテストケース一覧（S-08）へのリンク。テストケースが 0 件のプロジェクトには「はじめかた」（トークン → 同期 → レビュー）を行内に出す。
新規プロジェクトの作成（admin のみ）は S-07。デザインの参照実装は `docs/design/juice/c1-hub-b.html`。

> **実装**: `pages/projects/index.*`、表示は `src/ui/components/projects.tsx`、画面 CSS は `src/ui/styles/screens/projects.css`。
> 集計は `src/server/projects.ts` の `listProjectOverviews`（プロジェクト 1 文 + プロジェクト ID 90 件ごとに集計 2 文。N+1 にしない、G-01）。
> 並べ替え・絞り込みは `src/ui/server/project.ts` の `projectHubData`。変更操作: なし（表示のみ。絞り込みは GET リンク）。
> ブラウザは JSON API を呼ばず、ページのローダが業務モジュールを直接呼ぶ。対応表は [screens.md](../../screens.md#実装の対応表pages-と名前付きアクション)。

---

## ワイヤーフレーム

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ [グローバルヘッダー]                                                                  │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ プロジェクト  全 4 プロジェクト・要対応のプロジェクト 2           [＋ 新規プロジェクト] │
│ (●要レビュー 22)(●drift 3)(●stale 9) | テストケース合計 391 件      [すべて] 要対応のみ │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ プロジェクト                         テストケース 要レビュー  drift  stale    最終同期 │
│ payment-service                           124 件     (●18)   (●3)   (●2)    3時間前 │
│ github.com/acme/payment-service                                       (●discovery-e2e)│
│ checkout-web                               56 件        —      —      —        2日前 │
│ github.com/acme/checkout-web                                          (●discovery-e2e)│
│ notification-worker はじめかた ›            0 件        —      —      —       未同期 │
│ github.com/acme/notification-worker                                                  │
├──────────────────────────────────────────────────────────────────────────────────────┤
│ 4 プロジェクトを表示中                                   要対応の多い順に表示しています │
└──────────────────────────────────────────────────────────────────────────────────────┘
```

- **並び順**（C3、I-32。C4、I-38 で観測なしを加算）: 要対応の量（要レビュー + drift + stale + 観測なし）の多い順。同数（要対応 0 を含む）はプロジェクト名順（`localeCompare('ja')`）。22 件の要レビューを抱えるプロジェクトが 3 件のプロジェクトより上に来る。フッターに明記する（「要対応の多い順に表示しています」）。
- **プロジェクト名は省略しない**（C2、I-24）: 列が狭いと折り返す（834px で `c1-queue-js-1796…` のように似た名前が区別できなくなったため）。名前のリンクには `title` に全名。
- **760px 以下**: 要対応のあるプロジェクトは 2 行のカード（C4、I-37。229 → 95px）: 1 行目に名前とリポジトリ、右に最終同期の時刻とオリジン。2 行目にラベルを前に置いた件数（「30 件」「要レビュー 22」「drift 2」「stale 2」「観測なし 1」。0 の件数は出さない。320px では 2 行に折り返す）。
  要対応のないプロジェクトは **1 行**（名前・テストケース数・最終同期の時刻）に縮め、0 件の件数・リポジトリ・「はじめかた ›」は出さない（はじめかたはプロジェクトの S-08 空状態にある）。サマリーの区切り線 `.hub-sep` も出さない。

---

## 件数の定義

| 列 | 定義 | リンク先（S-08 の絞り込み） |
|---|---|---|
| テストケース | プロジェクトの全テストケース（archived を含む。S-08 の未絞り込み「全 n 件」と一致） | `/projects/:pid/testcases` |
| 要レビュー | `status = draft` の全件（人が編集した下書き・手動作成の下書きを含む。C2、I-21）。うち `ownership = machine` の件数（自動取り込み）は件数リンクの `title`「うち自動取り込み n 件」 | `?status=draft` |
| drift | archived 以外で `drift = 1` | `?drift=true&archived=false` |
| stale | archived 以外で `is_stale = 1` | `?is_stale=true&archived=false` |
| 最終同期 | 全オリジンのうち最新の committed セッションの時刻（相対表示、`title` に UTC の絶対時刻）とそのオリジン。無ければ「未同期」 | — |

0 件は「—」（リンクなし、支援技術には「0 件」）。要対応が 0 のプロジェクトは行全体を静かな表示（名前 400、件数・時刻はセカンダリ色、オリジンは灰色のピル）にする。C2 まで名前の横に出していた「要対応なし」ピルは C3 で外した（件数セルの「—」と同じことを言っていた。色は判断が要るものだけ）。

> アーカイブしても `drift` / `is_stale` は消えないので、drift / stale のリンクには S-08 の**ページ専用フィルタ** `archived=false`（archived を除く）を付ける。件数とリンク先の「全 n 件」は必ず一致する（`tests/db/projects-tokens.test.ts` が archived の drift / stale 行を含むデータで固定）。
> REST API の `GET /testcases?drift=true` は従来どおり archived を含む（`archived` は API のクエリに無く、zod が捨てる）。定義の正本は `src/ui/testcase-list.ts` の `ATTENTION_FILTERS`。

---

## 要素カタログ

### ページヘッダー

| 要素名 | 種別 | data-testid | 必須/任意 | 説明 | 条件付き表示 |
|---|---|---|---|---|---|
| ページタイトル | text-display | `page-title` | — | 「プロジェクト」。横に「全 n プロジェクト・要対応のプロジェクト k」（k はプロジェクト数。C2 で「要対応 k 件」から単位を直した） | 常時表示 |
| 新規作成ボタン | link (primary button) | `project-create-button` | — | S-07 ダイアログを開く。文言「＋ 新規プロジェクト」（作成ボタンは全画面「＋ 新規〜」で統一） | **admin ロールのみ表示** |

### 要対応サマリー（全プロジェクトの合計）

| 要素名 | 種別 | data-testid | 必須/任意 | 説明 | 条件付き表示 |
|---|---|---|---|---|---|
| サマリー | section | `project-summary` | — | `aria-label="全体の要対応サマリー"` | プロジェクト 1 件以上 |
| 要レビュー合計 | link | `project-summary-review` | — | 「要レビュー n」。要レビューのあるプロジェクトだけに絞る `?metric=review`（現在地は `aria-current="true"`、もう一度押すと解除）。`title`「うち自動取り込み n 件」。0 のときは灰色 | 〃 |
| drift 合計 | link | `project-summary-drift` | — | 同上（`?metric=drift`） | 〃 |
| stale 合計 | link | `project-summary-stale` | — | 同上（`?metric=stale`） | 〃 |
| 観測なし合計 | link | `project-summary-unobserved` | — | C4、I-38。「観測なし（承認済み） n」（`?metric=unobserved`、`title` に説明） | 全体で 1 件以上（または `?metric=unobserved` の表示中） |
| テストケース合計 | text-display | `project-summary-total` | — | 「テストケース合計 n 件」（archived を含む） | 〃 |
| 表示切替: すべて | link | `project-scope-all` | — | `attention` を外す。現在地は `aria-current="true"` | 〃 |
| 表示切替: 要対応のみ | link | `project-scope-attention` | — | `?attention=1`（`metric` とは独立に組み合わさる） | 〃 |

### プロジェクトテーブル

| 要素名 | 種別 | data-testid | 必須/任意 | 説明 | 条件付き表示 |
|---|---|---|---|---|---|
| プロジェクトテーブル | table | `project-table` | — | 視覚的に隠した caption 付き、列見出しは `scope="col"` | 表示対象が 1 件以上 |
| テーブルヘッダー: プロジェクト | table-header | `project-table-header-name` | — | 「プロジェクト」（名前とリポジトリ） | — |
| テーブルヘッダー: テストケース | table-header | `project-table-header-count` | — | 「テストケース」 | — |
| プロジェクト行 | table-row | `project-row-{id}` | — | 要対応なしの行は `is-quiet` | — |
| プロジェクト名 | link | `project-name-{id}` | — | S-08 へ。省略せず折り返す。`title` に全名 | — |
| リポジトリ URL | link / text | `project-repo-{id}` | — | スキームと末尾の `/`・`.git` を省いて表示（例 `github.com/acme/x`）。省いた部分は視覚的に隠した文字として残すので、要素のテキストは URL 全体。`repo_url` が null なら「リポジトリ未設定」 | — |
| テストケース数 | text-display | `project-testcase-count-{id}` | — | 数字だけ（「件」は外）。親のリンクで S-08 へ | — |
| 要レビュー件数 | link / text | `project-review-count-{id}` | — | 件数 > 0 は S-08 の `?status=draft` へのリンク（`title`「うち自動取り込み n 件」）、0 は「—」 | — |
| drift 件数 | link / text | `project-drift-count-{id}` | — | 同上 | — |
| stale 件数 | link / text | `project-stale-count-{id}` | — | 同上 | — |
| 観測なし件数 | link | `project-unobserved-count-{id}` | — | C4、I-38。stale のセルの件数の下に「観測なし n」。C5（I-42）で stale と同じ灰色のピル（`attention-link-cell`、高さ 24px、上の件数と 4px 空ける）にした（C4 は 53×18px の文字リンクで axe target-size 違反）。承認済みで、TTL 内の識別子がすべて stale のケース（S-08 の `sync-unobserved-count` と同じ条件。stale とは重ならない）。S-08 の `?unobserved=true` へのリンクで、件数 = リンク先の件数（`tests/db/projects-tokens.test.ts`）。`title`「承認済みで、どのエージェントの観測にも現れなくなったテストケース」。要対応の量に数え、1 件以上あれば行は要対応（`is-quiet` にならない、「要対応のみ」に残る） | 1 件以上 |
| 最終同期 | text-display | `project-last-sync-{id}` | — | `<time>` の相対時刻 + オリジンのピル、または「未同期」 | — |
| はじめかた: トークンを発行 | link | `project-onboarding-token-{id}` | — | C4、I-37。名前の右、「はじめかた ›」の前に「トークンを発行 ›」。S-17（`/projects/:pid/tokens/new`）へ直接（ハブからのトークン発行が 5 → 4 クリックに戻った） | テストケース 0 件かつ `token.manage`（admin）。760px 以下では出さない |
| はじめかた | link | `project-onboarding-{id}` | — | 名前の右のリンク「はじめかた ›」（読み上げに「（トークン発行 → 同期 → レビュー）」）。プロジェクトの S-08（0 件の空状態に 3 手順の「はじめかた」がある）へ。C3、I-32 で行ごとの 3 手順の帯と `project-onboarding-tokens-{id}` を廃止（0 件のプロジェクトが並ぶと同じ帯の繰り返しでハブが長くなった） | テストケース 0 件（760px 以下では出さない） |
| フッター | text-display | `project-table-foot` | — | 「n プロジェクトを表示中」「要対応の多い順に表示しています」 | 表示対象が 1 件以上 |

### 空状態

| 要素名 | 種別 | data-testid | 必須/任意 | 説明 | 条件付き表示 |
|---|---|---|---|---|---|
| 空状態 | section | `project-empty-state` | — | 「プロジェクトがまだありません」。admin には説明 + 「はじめかた（3 ステップ）」のカード、それ以外は「管理者がプロジェクトを作成すると、ここに表示されます。」 | プロジェクト 0 件 |
| 空状態アクション | link (primary button) | `project-empty-create` | — | 「＋ 新規プロジェクトを作成」 | プロジェクト 0 件 + admin |
| 絞り込み結果なし | section | `project-filter-empty` | — | 「条件に一致するプロジェクトがありません」 | 絞り込みで 0 件 |
| 絞り込み解除 | link (secondary button) | `project-filter-clear` | — | `/projects` へ | 〃 |

> 旧 `project-table-header-repo`（リポジトリ列）は廃止した。リポジトリはプロジェクト列の 2 行目。

---

## 状態バリエーション

| 状態 | 表示内容 |
|---|---|
| admin / プロジェクト 0 件 | 空状態 + はじめかたカード + 作成ボタン |
| editor・viewer / プロジェクト 0 件 | 空状態の説明だけ（作成ボタン・カードなし） |
| プロジェクトあり | サマリー + テーブル + フッター。作成ボタンと「API トークンを発行」のリンクは admin のみ |
| `?attention=1` / `?metric=` で 0 件 | サマリー + 絞り込み結果なし |

---

## 業務操作

| 操作 | 業務モジュール | 備考 |
|---|---|---|
| 一覧と件数 | `listProjectOverviews(organizationId)` | API の `GET /api/v1/projects`（`testcase_count` = archived 以外）とは別の集計。API の形は変えていない |

---

## 画面遷移

| アクション | 遷移先 | 条件 |
|---|---|---|
| プロジェクト名・テストケース数 | S-08 テストケース一覧（`/projects/:pid/testcases`） | — |
| 要レビュー / drift / stale の件数 | S-08（上の「件数の定義」の絞り込み） | 件数 > 0 |
| はじめかた: API トークンを発行 | S-17 トークン発行（`/projects/:pid/tokens/new`） | admin |
| サマリーのチップ・表示切替 | S-06（`?metric=` / `?attention=1`） | — |
| 新規作成ボタン | S-07 プロジェクト作成ダイアログ（`/projects/new`） | admin のみ |

---

## エラー状態

| エラー | HTTP | 表示 |
|---|---|---|
| 未認証（セッション切れ） | 401 | S-02 ログインへリダイレクト |
| サーバーエラー | 500 | エラーページ |

---

## トースト・通知

| トリガー | 種別 | メッセージ |
|---|---|---|
| S-07 でプロジェクト作成完了後（`/projects?flash=project_created`） | 成功 | 「プロジェクトを作成しました」。新しいプロジェクトは 0 件なので行内に「はじめかた」が出る |
