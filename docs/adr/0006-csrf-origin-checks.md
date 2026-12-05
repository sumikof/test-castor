# ADR-0006 CSRF 対策を二重送信トークンから Origin 検査へ移行

- 状態: Accepted（2026-12-05）

## 状況
旧構成は HttpOnly `csrf` Cookie と `_csrf` フォーム値 / `X-CSRF-Token` ヘッダを照合する二重送信方式。
Void はページアクション（`pages/**` の POST/PUT/PATCH/DELETE）に対し、クロスオリジン（`Origin` 不一致・`null`・`Sec-Fetch-Site: cross-site`）を 403 で拒否する。

## 決定
- ページフォームの CSRF 対策は Void の Origin 検査に委ね、`_csrf` 隠しフィールドと Cookie を廃止する。
- `routes/api/**` の**Bearer トークンを伴わないすべての状態変更要求**（POST/PUT/PATCH/DELETE。未認証の `POST /api/v1/auth/login`・`/api/v1/setup` を含む＝ログイン CSRF 対策）に Origin 検査を適用する:
  `Origin` が存在して自オリジンと不一致（`null` を含む）、または `Sec-Fetch-Site` が `same-origin`/`none` 以外なら 403 `FORBIDDEN`（旧 CSRF 失敗と同じコード）。
  `hono/csrf` はフォーム系 Content-Type しか検査しないため（JSON・text/plain 本文の送信を防げない）、全 Content-Type を対象にする自前の小関数とする。
- Bearer トークン認証の要求は Cookie を使わないため対象外。
- 互換: 旧クライアントが送る `X-CSRF-Token` ヘッダは無視して受理する（送っても害はない）。`csrf` Cookie は発行しない。
- ログアウトはページアクション（Void の Origin 検査対象）とする。
- ローダは副作用を持たない（`Link` のプリフェッチで先行実行されるため）。
- セッション Cookie は `SameSite=Lax; HttpOnly; Secure(https 時)` を維持する。

## 理由
- 現行ブラウザは状態変更要求に必ず `Origin` を付けるため、Origin 検査で CSRF を防げる（OWASP 推奨の一次対策）。トークン配布の仕組みが不要になる。

## 影響（意図的な仕様変更）
- `X-CSRF-Token` を送らない Cookie 認証 API 呼び出しは、Origin がなければ（＝ブラウザ以外）許可される。ブラウザ起点の偽装要求は従来どおり拒否される。
- 回帰スイートの CSRF 関連 AC（AC-011/026/139 等）は「クロスオリジン Origin・`Sec-Fetch-Site: cross-site` で 403、Origin 無しは許可」に置き換える（`docs/migration/feature-mapping.md`）。
