# ADR-0005 認証は既存方式を維持し Better Auth は採用しない

- 状態: Accepted（2026-12-05）

## 状況
旧認証: `sessions` 表 + HMAC 署名 Cookie（`keyId.sid.sig`、鍵ローテーション）、PBKDF2-SHA256 PHC 形式のパスワード（透過再ハッシュ）、
SHA-256 ハッシュ保存の API トークン（Bearer）、衛星同期トークン、組織（org）ごとに一意なメール。Void は Better Auth 統合（`void/auth`）を提供する。

## 決定
既存方式を維持し、Void の規約に沿って再実装する:
`middleware/` でセッション Cookie を検証して `currentUser` をコンテキストと共有データに設定し、ページ/API 用のガード関数で RBAC を判定する。
Cookie 形式・ハッシュ形式・トークン形式は互換のまま変えない。

## 理由
- 既存ユーザーのパスワード、発行済み API トークン、ログイン中セッションをそのまま有効に保てる（データ移行・強制ログアウト不要）。
- Better Auth はユーザー/アカウント表の移行、メールのグローバル一意化（現行は org 内一意）、全セッション失効を伴い、API トークンは結局自前実装が残る。
- 実装量は小さい（パスワード・署名・トークンの 3 モジュール + ミドルウェア）。

## 影響
- `CloudContextVariables.user` は Void が予約済みのため、独自キーは `currentUser` とする。
- `SESSION_SIGNING_KEYS` 未設定時は本番で要求を拒否（fail-closed。B-28 修正）。開発用既定値は Docker Compose 側でのみ与える。
