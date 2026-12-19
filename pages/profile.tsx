import { useState } from 'react';
import { LIMITS } from '../src/schemas/limit-values';
import { Pill } from '../src/ui/components/badges';
import { TextField, ValidatedForm, useFieldErrors } from '../src/ui/components/fields';
import { PageFrame, PageHead } from '../src/ui/components/frame';
import { ROLE_LABEL } from '../src/ui/format';
import { PASSWORD_MSG } from '../src/ui/messages';
import type { Props } from './profile.server';

export default function ProfilePage({ displayName, email, role }: Props) {
  const errors = useFieldErrors();
  const [policyMet, setPolicyMet] = useState(false);
  return (
    <PageFrame head={<PageHead title="プロフィール" titleTestId="profile-title" />}>
      <section className="section profile-section" aria-labelledby="profile-account-heading">
        <div className="page-narrow">
          <div className="section-head">
            <h2 id="profile-account-heading">アカウント</h2>
          </div>
          <div className="props">
            <dl>
              <div className="prop-row">
                <dt>表示名</dt>
                <dd data-testid="profile-display-name">{displayName}</dd>
              </div>
              <div className="prop-row">
                <dt>メールアドレス</dt>
                <dd data-testid="profile-email">{email}</dd>
              </div>
              <div className="prop-row">
                <dt>ロール</dt>
                <dd>
                  <Pill tone="neutral" testId="profile-role">
                    {ROLE_LABEL[role]}
                  </Pill>
                </dd>
              </div>
            </dl>
          </div>
          <p className="hint profile-note">表示名・メールアドレス・ロールの変更は管理者に依頼してください。</p>
        </div>
      </section>

      <section className="section profile-section" aria-labelledby="password-change-heading">
        <div className="page-narrow">
          <div className="section-head">
            <div>
              <h2 id="password-change-heading" data-testid="password-change-heading">
                パスワード変更
              </h2>
              <p className="hint">変更すると、この端末以外のセッションはログアウトされます。</p>
            </div>
          </div>
          <ValidatedForm action="?changePassword" testId="password-change-form" className="form-stack">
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
              hint={{
                testId: 'password-policy-length',
                text: `${LIMITS.passwordMin}文字以上`,
                className: policyMet ? 'policy is-met' : 'policy',
              }}
            />
            <TextField
              id="password-confirm-input"
              errorId="password-confirm-error"
              name="password_confirm"
              type="password"
              label="新しいパスワード（確認）"
              autoComplete="new-password"
              required
              error={errors.password_confirm}
              rules={{
                required: PASSWORD_MSG.confirmRequired,
                match: { id: 'password-new-input', message: PASSWORD_MSG.confirmMismatch },
              }}
            />
            <div className="btn-row">
              <button type="submit" className="btn btn-primary" data-testid="password-change-submit">
                パスワードを変更
              </button>
            </div>
          </ValidatedForm>
        </div>
      </section>
    </PageFrame>
  );
}
