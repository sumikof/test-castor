// Validation messages shared by the server-side checks (actions) and the client-side hints (fields).
export const SETUP_MSG = {
  orgNameRequired: '組織名を入力してください',
  orgNameTooLong: '組織名は100文字以内で入力してください',
  emailRequired: 'メールアドレスを入力してください',
  emailInvalid: '有効なメールアドレスを入力してください',
  passwordRequired: 'パスワードを入力してください',
  passwordTooShort: 'パスワードは8文字以上で入力してください',
  passwordTooLong: 'パスワードは128文字以内で入力してください',
  passwordConfirmRequired: '確認用パスワードを入力してください',
  passwordMismatch: 'パスワードが一致しません',
  displayNameRequired: '表示名を入力してください',
  displayNameTooLong: '表示名は100文字以内で入力してください',
  tokenRequired: 'セットアップトークンを入力してください',
  tokenInvalid: 'セットアップトークンが正しくありません',
  tokenNotConfigured: 'サーバに SETUP_TOKEN が設定されていないため、セットアップできません。運用者に連絡してください',
} as const;

export const PROJECT_MSG = {
  nameRequired: 'プロジェクト名を入力してください',
  nameTooLong: 'プロジェクト名が長すぎます',
  repoInvalid: '有効な URL を入力してください',
} as const;

export const PASSWORD_MSG = {
  currentRequired: '現在のパスワードを入力してください',
  currentInvalid: '現在のパスワードが正しくありません',
  /** SC-07: the per-user limit of wrong current passwords. */
  currentRateLimited: '試行回数の上限に達しました。しばらくしてから再度お試しください',
  newRequired: '新しいパスワードを入力してください',
  tooShort: 'パスワードは8文字以上で入力してください',
  /** B-21. */
  tooLong: 'パスワードは128文字以内で入力してください',
  confirmRequired: '確認用パスワードを入力してください',
  confirmMismatch: 'パスワードが一致しません',
} as const;

export const USER_MSG = {
  emailRequired: 'メールアドレスを入力してください',
  emailInvalid: '有効なメールアドレスを入力してください',
  emailTaken: 'このメールアドレスは既に使用されています',
  displayNameRequired: '表示名を入力してください',
  displayNameTooLong: '表示名は100文字以内で入力してください',
  passwordRequired: 'パスワードを入力してください',
  passwordTooShort: 'パスワードは8文字以上で入力してください',
  passwordTooLong: 'パスワードは128文字以内で入力してください',
  roleChangeWarning:
    'ロール変更時は対象ユーザーの全セッションが無効化されます。次回ログイン時から新しいロールが適用されます',
  selfRoleTooltip: '自身のロールは変更できません',
} as const;

export const TOKEN_MSG = {
  nameRequired: 'トークン名を入力してください',
  nameTooLong: 'トークン名が長すぎます',
} as const;
