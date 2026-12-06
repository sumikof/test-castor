import { useState } from 'react';
import type { MouseEvent } from 'react';
import { LIMITS } from '../../../../src/schemas/limit-values';
import { CancelLink, Dialog, DialogActions } from '../../../../src/ui/components/dialog';
import { SelectField, TextField, ValidatedForm, useFieldErrors } from '../../../../src/ui/components/fields';
import { ROLE_OPTIONS, UsersPage } from '../../../../src/ui/components/users';
import { USER_MSG } from '../../../../src/ui/messages';
import { userEditUrl } from '../../../../src/ui/urls';
import type { Props } from './edit.server';

const EDIT_FORM_ID = 'user-edit-form';

/** The reset's キャンセル with JavaScript: fold the reset again, keeping what was typed in the edit form. */
function foldReset(e: MouseEvent<HTMLAnchorElement>) {
  const details = e.currentTarget.closest('details');
  if (details) {
    e.preventDefault();
    details.open = false;
    details.querySelector('summary')?.focus();
  }
}

export default function EditUser({ users, ...dialog }: Props) {
  return (
    <UsersPage users={users}>
      <EditDialog key={`${dialog.target.id}:${dialog.target.displayName}:${dialog.target.role}`} {...dialog} />
    </UsersPage>
  );
}

function EditDialog({ target, isSelf, values }: Omit<Props, 'users'>) {
  const errors = useFieldErrors();
  const [roleChanged, setRoleChanged] = useState(values.role !== target.role);
  return (
    <Dialog
      testId="user-edit-dialog"
      title={`ユーザー編集: ${target.displayName}`}
      titleTestId="user-dialog-title"
      closeHref="/admin/users"
      closeTestId="user-edit-dialog-close"
    >
      <ValidatedForm
        action="?save"
        testId="user-edit-form"
        errorKeys={['display_name']}
        id={EDIT_FORM_ID}
        className="form-stack"
      >
        <div className="field">
          <span className="field-label" id="user-email-readonly-label">
            メールアドレス
          </span>
          <p
            className="input readonly-value"
            data-testid="user-email-readonly"
            aria-labelledby="user-email-readonly-label"
          >
            {target.email}
          </p>
          <p className="hint">メールアドレスは変更できません。</p>
        </div>
        <TextField
          id="user-display-name-input"
          errorId="user-display-name-error"
          name="display_name"
          label="表示名"
          defaultValue={values.display_name}
          required
          maxLength={LIMITS.name}
          error={errors.display_name}
          rules={{ required: USER_MSG.displayNameRequired }}
        />
        <SelectField
          id="user-role-select"
          name="role"
          label="ロール"
          options={ROLE_OPTIONS}
          defaultValue={values.role}
          required
          disabled={isSelf}
          title={isSelf ? USER_MSG.selfRoleTooltip : undefined}
          hint={isSelf ? { testId: 'role-select-hint', text: USER_MSG.selfRoleTooltip } : undefined}
          onChange={(role) => setRoleChanged(role !== target.role)}
        >
          <div
            className="banner banner-warn"
            role="status"
            data-testid="user-role-change-warning"
            hidden={!roleChanged}
          >
            <span className="banner-body">
              <span className="dot" aria-hidden="true" />
              <span>{USER_MSG.roleChangeWarning}</span>
            </span>
          </div>
        </SelectField>
      </ValidatedForm>

      <details
        className="reset-disclosure"
        data-testid="user-password-reset-disclosure"
        open={errors.new_password !== undefined}
      >
        <summary className="btn btn-secondary" data-testid="user-password-reset-button">
          パスワードをリセット
        </summary>
        <ValidatedForm
          action="?resetPassword"
          testId="user-reset-password-form"
          errorKeys={['new_password']}
          className="form-stack"
        >
          <TextField
            id="user-reset-password-input"
            errorId="user-reset-password-error"
            name="new_password"
            type="password"
            label="新しいパスワード"
            autoComplete="new-password"
            required
            minLength={LIMITS.passwordMin}
            maxLength={LIMITS.passwordMax}
            error={errors.new_password}
            rules={{ required: USER_MSG.passwordRequired, tooShort: USER_MSG.passwordTooShort }}
            hint={{
              testId: 'user-reset-password-hint',
              text: `${LIMITS.passwordMin}文字以上。リセットすると、このユーザーのすべてのセッションが終了します。`,
            }}
          />
          <div className="btn-row btn-row-end">
            {/* One キャンセル / 実行 pair at a time: while the reset is open the dialog footer is hidden
                (account.css, I-44). Without JavaScript this キャンセル reloads the dialog with the reset closed. */}
            <a
              href={userEditUrl(target.id)}
              className="btn btn-secondary"
              onClick={foldReset}
              data-testid="user-reset-password-cancel"
            >
              キャンセル
            </a>
            <button type="submit" className="btn btn-secondary" data-testid="user-reset-password-submit">
              リセットを実行
            </button>
          </div>
        </ValidatedForm>
      </details>

      <DialogActions>
        <CancelLink href="/admin/users" testId="user-dialog-cancel" />
        <button type="submit" form={EDIT_FORM_ID} className="btn btn-primary" data-testid="user-dialog-submit-edit">
          保存
        </button>
      </DialogActions>
    </Dialog>
  );
}
