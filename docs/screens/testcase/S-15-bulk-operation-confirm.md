# S-15 一括操作確認ダイアログ

| 項目 | 値 |
|---|---|
| ID | S-15 |
| 画面名 | 一括操作確認 |
| 種別 | ダイアログ（S-08 上のオーバーレイ） |
| URL | なし（S-08 上のモーダル） |
| 対応 UC | UC-12 |
| 必要ロール | editor 以上 |
| スペック | API定義済み |


> **実装**: `pages/projects/[pid]/testcases/bulk-confirm.*`（`…/bulk-confirm?action=…&ids[]=…`）。変更操作: `POST …/bulk-confirm?execute`。ブラウザは JSON API を呼ばず、ページのローダ/アクションが業務モジュールを直接呼ぶ（下の「API 呼び出し」は対応する業務操作の参照）。対応表は [screens.md](../../screens.md#実装の対応表pages-と名前付きアクション)。

---

## ワイヤーフレーム

```
┌──────────────────────────────────────┐
│ 一括操作の確認                       │
│                                      │
│ 15 件のテストケースを                │
│ 「承認」しますか？                   │
│ ┌──────────────────────────────────┐ │
│ │ ・有効カードで決済成功           │ │
│ │ ・期限切れカードでエラー         │ │
│ │   …（先頭 5 件）                 │ │
│ │ ほか 10 件                       │ │
│ └──────────────────────────────────┘ │
│ ┌ ● 未解消の下書き: 選択中の下書きの ┐ │
│ │ うち stale 3 件・drift 2 件は、承認 │ │
│ │ しても…解消しません。この 5 件は   │ │
│ │ 承認から除外します。                │ │
│ └──────────────────────────（橙）──┘ │
│ ┌ ● 所有の移転: 所有権が machine の ┐ │
│ │ 10 件は human に遷移します。以後   │ │
│ │ discovery-e2e・discovery-api に    │ │
│ │ よる自動更新が停止します。         │ │
│ └──────────────────────────（橙）──┘ │
│ ☐ stale / drift の下書きも承認する   │
│   stale 3 件・drift 2 件が残ったまま │
│   approved になります                │
│                                      │
│ [キャンセル] [10 件を承認（stale /   │
│              drift の 5 件は除外）]  │
└──────────────────────────────────────┘
```

---

## 要素カタログ

### 表示要素

| 要素名 | 種別 | data-testid | 説明 |
|---|---|---|---|
| ダイアログタイトル | テキスト | `bulk-confirm-title` | 「一括操作の確認」固定 |
| 対象件数テキスト | テキスト | `bulk-confirm-count` | 「{N} 件のテストケースを」 |
| アクション名テキスト | テキスト | `bulk-confirm-action-name` | 「承認」/「アーカイブ」/「復帰」 |
| 対象一覧 | リスト | — | 選択順で先頭 5 件のタイトル（プロジェクトに無い ID は除く）と「ほか {n} 件」 |
| 補足のバナー | `.banner` | `bulk-confirm-notice` | C4（c3-design #7）。灰色の箇条書きをやめ、結果の補足をバナー 1 つに。承認で machine 所有を含むとき `banner-warn`、それ以外（machine 所有なしの承認・アーカイブ・復帰）は `banner-info` |
| 未解消の下書きの警告（approve 時） | `.banner-warn` | `bulk-confirm-warning-flagged` | C5、I-41。選択中の draft に stale / drift のものがあるときだけ。「未解消の下書き: 選択中の下書きのうち stale n 件・drift m 件は、承認しても stale（観測から消えたまま）・drift（観測との差分が残ったまま）が解消しません。この k 件は承認から除外します。先に詳細で確認してください。」（k は stale か drift の draft の件数。両方ある下書きは stale と drift の両方に数え、k には 1 件。判定は単体の承認確認の警告と同じ `approvalFlags`） |
| 除外件数 | テキスト | `bulk-confirm-flagged-count` | 上の警告の「この k 件は承認から除外します。」 |
| 警告テキスト（approve 時） | テキスト | `bulk-confirm-warning-ownership` | machine 所有を含むとき「所有権が machine の n 件は human に遷移します。」、含まないとき「承認する中に machine 所有のテストケースはありません。」（n は既定の承認で実際に遷移する draft のうち machine 所有の件数。approved など遷移しない行と、除外する stale / drift の下書きは数えない。C5、c4-tech #6。ローダの読み取り `bulkApprovalPreview`） |
| 警告テキスト（approve 時） | テキスト | `bulk-confirm-warning-auto-update` | 「以後 {実際の origin 名を・で連結} による自動更新が停止します。」（origin が記録されていなければ「エージェント」）。machine 所有なしは「所有と自動更新は変わりません。」 |
| 警告テキスト（archive 時） | テキスト | `bulk-confirm-warning-archive` | アーカイブ後もデータは保持される旨 |
| 警告テキスト（restore 時） | テキスト | `bulk-confirm-warning-restore` | draft に復帰し再レビューが必要な旨 |

### 操作要素

| 要素名 | 種別 | data-testid | 必須 | バリデーション | 表示条件 |
|---|---|---|---|---|---|
| キャンセルボタン | button | `bulk-confirm-cancel` | — | — | 常時表示 |
| stale / drift を含める | checkbox（`name=include_flagged value=1`） | `bulk-confirm-include-flagged` | — | — | 承認で stale / drift の下書きがあるときだけ。既定は未チェック（除外）。ラベル「stale / drift の下書きも承認する」、補足「stale n 件・drift m 件が残ったまま approved になります（machine 所有の j 件も human に遷移）」。プレーンなフォーム項目で JS 不要（C5、I-41） |
| 実行ボタン | button | `bulk-confirm-execute` | — | — | 常時表示。文言は「{N} 件を承認 / アーカイブ / 復帰」。承認で stale / drift の下書きが k 件あるときは「{N−k} 件を承認（stale / drift の k 件は除外）」、チェックを入れると「{N} 件を承認（stale / drift を含む）」（`:has()` の CSS で切替、JS 不要）。archive は危険ボタン（ダイアログも danger 調）。リクエスト中はローディング |

---

## 状態バリエーション

### アクション別の表示内容

| action | ダイアログ文言 | 警告テキスト |
|---|---|---|
| `approve` | 「{N} 件のテストケースを「承認」しますか？」 | stale / drift の下書きの警告と既定の除外（あるときだけ）、machine→human 遷移の注意、自動更新停止の注意 |
| `archive` | 「{N} 件のテストケースを「アーカイブ」しますか？」 | 物理削除ではない旨。archived フィルタで復帰可能 |
| `restore` | 「{N} 件のテストケースを「復帰」しますか？」 | draft に戻り再レビューが必要な旨 |

### ボタン状態

| 状態 | 実行ボタン | キャンセルボタン |
|---|---|---|
| 初期表示 | enabled | enabled |
| リクエスト中 | disabled + スピナー | disabled |
| 完了 | ダイアログ閉じる | — |

背景の一覧（S-08）は同じクエリで描画し、選択された行のチェックボックスを入れた状態で描く（C3 の一覧: 選択行は `--bg-selected`、見出しの全選択 `checkbox-select-all` は一部選択なら indeterminate。範囲選択した行もそのまま `ids[]` で渡る）。

---

## API 呼び出し

> 画面はこの API を呼ばない: 実行ボタンはプレーンなフォーム（`POST ?execute`、hidden の `ids[]`・`action`・`from`、チェック時だけ `include_flagged=1`）で、サーバ側で同じ一括処理を呼ぶ（`bulkActionFromPage`）。承認では、`include_flagged` が無ければ stale / drift の draft を除外する。除外する ID は実行時の行からサーバが決め、フォームの値は信用しない。読み取りから書き込みまでの間に stale / drift になった draft も承認しない（UPDATE の条件 `drift = 0 AND is_stale = 0`、スキップに数える）。REST の E23（下記）は変えない（除外なし、レスポンスの形も同じ。衛星クライアントの契約）。

| トリガー | メソッド | パス | リクエスト | レスポンス処理 |
|---|---|---|---|---|
| 実行ボタンクリック | POST | `/api/v1/projects/:pid/testcases/bulk` | `{ ids: string[], action: "approve"\|"archive"\|"restore" }` | 成功: ダイアログ閉じる + S-08 リスト再取得 + トースト |

### リクエスト詳細

```json
{
  "ids": ["uuid-1", "uuid-2", "uuid-3"],
  "action": "approve"
}
```

- `ids`: S-08 で選択されたテストケースの ID 配列（最大 100 件）
- `action`: `"approve"` / `"archive"` / `"restore"`

### レスポンス詳細

```json
{
  "updated": 15,
  "skipped": 2,
  "errors": [
    { "id": "uuid-16", "code": "OCC_CONFLICT", "message": "version mismatch" }
  ]
}
```

---

## 画面遷移

| アクション | 遷移先 | 備考 |
|---|---|---|
| キャンセルボタン | S-08（ダイアログ閉じる） | 選択状態は維持。一覧のクエリ（絞り込み・カーソル・件数）も保持 |
| 実行成功 | S-08（ダイアログ閉じる + リスト再取得） | 選択状態はクリア。フォームの hidden `from` で一覧のクエリを渡し、同じ絞り込み・ページへ 303（I-02） |
| オーバーレイ背景クリック | S-08（ダイアログ閉じる） | キャンセルと同じ |
| Escape キー | S-08（ダイアログ閉じる） | キャンセルと同じ |

---

## エラー状態

| エラー | 表示方法 |
|---|---|
| 全件成功 | トーストのみ（エラー表示なし） |
| 一部失敗（OCC 競合等） | トーストに updated/skipped/error 件数を表示 |
| 全件失敗 | エラートーストで件数表示 |
| ネットワークエラー | エラートーストで再試行を促す |

---

## トースト・通知メッセージ

| 条件 | 種別 | メッセージ例 |
|---|---|---|
| 全件成功 | success | 「{N} 件のテストケースを承認しました」 |
| 一部スキップ | success | 「{updated} 件を承認しました（{skipped} 件はスキップ）」 |
| stale / drift を除外（C5、I-41。結果 URL に `excluded=k`） | success | 「{updated}件を承認しました（stale / drift の {k}件は除外）」（スキップもあれば「…除外、{skipped}件はスキップ）」） |
| 一部エラー | warning | 「{updated} 件を承認しました（{errors.length} 件でエラー発生）」 |
| ネットワークエラー | error | 「一括操作に失敗しました。再度お試しください」 |
