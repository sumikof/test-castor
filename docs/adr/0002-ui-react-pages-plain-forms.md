# ADR-0002 UI は Void Pages（React）+ プレーンフォーム PRG。Hono JSX / HTMX を廃止

- 状態: Accepted（2026-12-05）

## 状況
旧 UI は Hono JSX の SSR と HTMX の断片差し替え（`HX-Request` 判定）、手書きの IIFE（パラメータ行追加・コピー・ダイアログ）で構成され、
JavaScript 無しでも主要操作が完結する（Progressive Enhancement）ことを設計原則としていた。

## 決定
- UI は `pages/` の React ページ。データはコンパニオン `*.server.ts` の `loader`、変更は名前付き `actions` で行う。
- 変更系フォームは **`<form method="post" action="?name">` のプレーンフォーム**とし、アクションは成功時 `303` リダイレクト（PRG）。
  検証エラーはアクションが `ValidationError` を投げ、ページは SSR 時に Void のエラーコンテキストから表示する。JS 無しでも動作する。
- JS 有効時は Void のクライアントルータ（`Link`）でページ遷移し、タブ切替等は URL クエリ（`?tab=`）+ ローダで実装する。
- コピー・行追加などのクライアント操作は React の state で実装する（SSR では入力欄を既定数描画し JS 無しでも送信可能）。
- `data-testid` と URL は旧 UI と同一に保つ（回帰スイートの契約）。
- フラッシュメッセージは旧来どおり `?flash=<固定キー>` を維持する。動的な名前（B-19）はクエリの文字列を表示せず、サーバ側で ID から解決する。

## 理由
- ローダ/アクション/レイアウト/エラー境界/型付きルートが標準で揃い、HTMX 断片エンドポイントと手書きスクリプトが不要になる。
- `useForm`/`<Form>` は JS 必須（`action="javascript:…"` を描画）であることを検証済み。JS 無し動作を保つためプレーンフォームを標準とする。

## 却下した代替案
- Hono JSX + HTMX を `routes/*.tsx` で継続: 動作はするが Pages の機能（型付きアクション、Origin 検査、レイアウト、エラー境界）を失い、CSRF トークンも自前で残る。
- Islands ページ: JS 削減効果はあるが、クライアント遷移とページ全体の型付きデータを失う。バンドルサイズが問題になった場合の改善候補とする。
- Vue / Svelte / Solid: チームの既存資産（TSX）に最も近いのは React。

## 影響
- クライアント JS が増える（React ランタイム）。バンドルサイズを品質評価で計測する。
- `public/htmx.min.js`、postinstall コピー、`HX-Request` 分岐、`/tabs/:tabName` 断片ルートは廃止。
