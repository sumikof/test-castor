# ADR-0006 CSRF 対策を二重送信トークンから Origin 検査へ移行

- 状態: Accepted（2026-12-05）

## 状況
旧構成は HttpOnly `csrf` Cookie と `_csrf` フォーム値 / `X-CSRF-Token` ヘッダを照合する二重送信方式。
Void はページアクション（`pages/**` の POST/PUT/PATCH/DELETE）に対し、クロスオリジン（`Origin` 不一致・`null`・`Sec-Fetch-Site: cross-site`）を 403 で拒否する。

## 決定
- ページフォームの CSRF 対策は Void の Origin 検査に委ね、`_csrf` 隠しフィールドと Cookie を廃止する。
- `routes/api/**` で **Cookie 認証**の状態変更要求には、同等の Origin 検査ミドルウェアを適用する（`Origin` が存在して自オリジンと不一致、または `Sec-Fetch-Site` が `same-origin`/`none` 以外なら 403 `CSRF_FAILED`）。
- Bearer トークン認証の要求は Cookie を使わないため対象外。
- セッション Cookie は `SameSite=Lax; HttpOnly; Secure(https 時)` を維持する。

## 理由
- 現行ブラウザは状態変更要求に必ず `Origin` を付けるため、Origin 検査で CSRF を防げる（OWASP 推奨の一次対策）。トークン配布の仕組みが不要になる。

## 影響（意図的な仕様変更）
- `X-CSRF-Token` を送らない Cookie 認証 API 呼び出しは、Origin がなければ（＝ブラウザ以外）許可される。ブラウザ起点の偽装要求は従来どおり拒否される。
- 回帰スイートの CSRF 関連 AC は「クロスオリジンの Origin で 403」に置き換える。
