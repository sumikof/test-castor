import { LIMITS } from '../src/schemas/limit-values';
import { TextField, ValidatedForm, useFieldErrors } from '../src/ui/components/fields';
import { PageFrame } from '../src/ui/components/frame';
import { SETUP_MSG as MSG } from '../src/ui/messages';
import type { Props } from './setup.server';

export default function SetupPage({ values }: Props) {
  const errors = useFieldErrors();
  return (
    <PageFrame>
      <div className="auth-card">
        <h1 data-testid="setup-title">TMS セットアップ</h1>
        <ValidatedForm action="?setup" testId="setup-form">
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
          <TextField
            id="setup-org-name"
            name="organization_name"
            label="組織名"
            placeholder="例「株式会社Example」"
            defaultValue={values.organization_name}
            required
            maxLength={LIMITS.name}
            error={errors.organization_name}
            rules={{ required: MSG.orgNameRequired }}
          />
          <TextField
            id="setup-admin-email"
            name="admin_email"
            type="email"
            label="管理者メール"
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
          />
          <TextField
            id="setup-admin-password-confirm"
            name="admin_password_confirm"
            type="password"
            label="パスワード確認"
            autoComplete="new-password"
            required
            maxLength={LIMITS.passwordMax}
            error={errors.admin_password_confirm}
            rules={{
              required: MSG.passwordConfirmRequired,
              match: { id: 'setup-admin-password', message: MSG.passwordMismatch },
            }}
          />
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
          <button type="submit" className="btn btn-primary" data-testid="setup-submit">
            セットアップ開始
          </button>
        </ValidatedForm>
      </div>
    </PageFrame>
  );
}
