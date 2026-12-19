import { LIMITS } from '../src/schemas/limit-values';
import { TextField, ValidatedForm, useFieldErrors } from '../src/ui/components/fields';
import { BrandMark, ProductBrief, Toast } from '../src/ui/components/frame';
import { SETUP_MSG as MSG } from '../src/ui/messages';
import type { Props } from './setup.server';

/** S-01 (DESIGN.md: c-auth): the login card, grouped into token / organisation / administrator. */
export default function SetupPage({ values }: Props) {
  const errors = useFieldErrors();
  return (
    <>
      <div className="app-header">
        <div className="brand" role="img" aria-label="TMS">
          <BrandMark />
          <span aria-hidden="true">TMS</span>
        </div>
      </div>
      <div className="auth-main">
        <ProductBrief />
        <Toast />
        <section className="auth-card" aria-labelledby="setup-title">
          <div className="auth-head">
            <h1 id="setup-title" data-testid="setup-title">
              TMS セットアップ
            </h1>
            <p className="hint">組織と最初の管理者アカウントを作成します。セットアップは一度だけ行います。</p>
          </div>
          <ValidatedForm action="?setup" testId="setup-form" className="form-stack">
            <TextField
              id="setup-token"
              name="setup_token"
              type="password"
              label="セットアップトークン"
              autoComplete="off"
              required
              error={errors.setup_token}
              rules={{ required: MSG.tokenRequired }}
              hint={{ testId: 'setup-token-hint', text: '運用者がサーバの SETUP_TOKEN に設定した値' }}
            />
            <fieldset className="auth-group">
              <legend>組織</legend>
              <TextField
                id="setup-org-name"
                name="organization_name"
                label="組織名"
                placeholder="例: 株式会社Example"
                defaultValue={values.organization_name}
                required
                maxLength={LIMITS.name}
                error={errors.organization_name}
                rules={{ required: MSG.orgNameRequired }}
              />
            </fieldset>
            <fieldset className="auth-group">
              <legend>管理者アカウント</legend>
              <TextField
                id="setup-admin-display-name"
                name="admin_display_name"
                label="表示名"
                defaultValue={values.admin_display_name}
                required
                maxLength={LIMITS.name}
                error={errors.admin_display_name}
                rules={{ required: MSG.displayNameRequired }}
              />
              <TextField
                id="setup-admin-email"
                name="admin_email"
                type="email"
                label="メールアドレス"
                autoComplete="email"
                defaultValue={values.admin_email}
                required
                maxLength={LIMITS.email}
                error={errors.admin_email}
                rules={{ required: MSG.emailRequired, type: MSG.emailInvalid }}
              />
              <TextField
                id="setup-admin-password"
                name="admin_password"
                type="password"
                label="パスワード"
                autoComplete="new-password"
                required
                minLength={LIMITS.passwordMin}
                maxLength={LIMITS.passwordMax}
                error={errors.admin_password}
                rules={{ required: MSG.passwordRequired, tooShort: MSG.passwordTooShort }}
                hint={{ testId: 'setup-admin-password-hint', text: `${LIMITS.passwordMin}文字以上` }}
              />
              <TextField
                id="setup-admin-password-confirm"
                name="admin_password_confirm"
                type="password"
                label="パスワード（確認）"
                autoComplete="new-password"
                required
                maxLength={LIMITS.passwordMax}
                error={errors.admin_password_confirm}
                rules={{
                  required: MSG.passwordConfirmRequired,
                  match: { id: 'setup-admin-password', message: MSG.passwordMismatch },
                }}
              />
            </fieldset>
            <button type="submit" className="btn btn-primary btn-block" data-testid="setup-submit">
              セットアップ開始
            </button>
          </ValidatedForm>
        </section>
      </div>
    </>
  );
}
