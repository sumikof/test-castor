import { useState } from 'react';
import { LIMITS } from '../src/schemas/limit-values';
import { TextField, ValidatedForm, useFieldErrors } from '../src/ui/components/fields';
import { PageFrame } from '../src/ui/components/frame';
import { ROLE_LABEL } from '../src/ui/format';
import { PASSWORD_MSG } from '../src/ui/messages';
import type { Props } from './profile.server';

export default function ProfilePage({ displayName, email, role }: Props) {
  const errors = useFieldErrors();
  const [policyMet, setPolicyMet] = useState(false);
  return (
    <PageFrame>
      <h1 data-testid="profile-title">プロフィール</h1>
      <dl className="profile-summary">
        <dt>表示名</dt>
        <dd data-testid="profile-display-name">{displayName}</dd>
        <dt>メール</dt>
        <dd data-testid="profile-email">{email}</dd>
        <dt>ロール</dt>
        <dd>
          <span className={`badge badge-role-${role}`} data-testid="profile-role">
            {ROLE_LABEL[role]}
          </span>
        </dd>
      </dl>

      <h2 data-testid="password-change-heading">パスワード変更</h2>
      <ValidatedForm action="?changePassword" testId="password-change-form" className="narrow-form">
        <TextField
          id="password-current-input"
          errorId="password-current-error"
          name="current_password"
          type="password"
          label="現在のパスワード"
          autoComplete="current-password"
          required
          error={errors.current_password}
          rules={{ required: PASSWORD_MSG.currentRequired }}
        />
        <div>
          <TextField
            id="password-new-input"
            errorId="password-new-error"
            name="new_password"
            type="password"
            label="新しいパスワード"
            autoComplete="new-password"
            required
            minLength={LIMITS.passwordMin}
            maxLength={LIMITS.passwordMax}
            onValueChange={(value) => setPolicyMet(value.length >= LIMITS.passwordMin)}
            error={errors.new_password}
            rules={{
              required: PASSWORD_MSG.newRequired,
              tooShort: PASSWORD_MSG.tooShort,
              tooLong: PASSWORD_MSG.tooLong,
            }}
          />
          <p data-testid="password-policy-length" className={policyMet ? 'hint policy-met' : 'hint'}>
            8文字以上
          </p>
        </div>
        <TextField
          id="password-confirm-input"
          errorId="password-confirm-error"
          name="password_confirm"
          type="password"
          label="パスワード確認"
          autoComplete="new-password"
          required
          error={errors.password_confirm}
          rules={{
            required: PASSWORD_MSG.confirmRequired,
            match: { id: 'password-new-input', message: PASSWORD_MSG.confirmMismatch },
          }}
        />
        <button type="submit" className="btn btn-primary" data-testid="password-change-submit">
          パスワードを変更
        </button>
      </ValidatedForm>
    </PageFrame>
  );
}
