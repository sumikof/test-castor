import { useState } from 'react';
import { LIMITS } from '../../../../src/schemas/limit-values';
import { ROLES } from '../../../../src/schemas/enums';
import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../../src/ui/components/dialog';
import { SelectField, TextField, ValidatedForm, useFieldErrors } from '../../../../src/ui/components/fields';
import { UsersPage } from '../../../../src/ui/components/users';
import { USER_MSG } from '../../../../src/ui/messages';
import { userEditUrl } from '../../../../src/ui/urls';
import type { Props } from './edit.server';

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: r }));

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
      <ValidatedForm action="?save" testId="user-edit-form">
        <div className="field">
          <span className="field-label">メールアドレス</span>
          <p data-testid="user-email-readonly">{target.email}</p>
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
          disabled={isSelf}
          title={isSelf ? USER_MSG.selfRoleTooltip : undefined}
          onChange={(role) => setRoleChanged(role !== target.role)}
        >
          {isSelf && <p className="hint">{USER_MSG.selfRoleTooltip}</p>}
          <p className="alert alert-warn" data-testid="user-role-change-warning" hidden={!roleChanged}>
            {USER_MSG.roleChangeWarning}
          </p>
        </SelectField>
        <DialogActions>
          <CancelLink href="/admin/users" testId="user-dialog-cancel" />
          <SubmitButton testId="user-dialog-submit-edit">保存</SubmitButton>
        </DialogActions>
      </ValidatedForm>

      <details data-testid="user-password-reset-disclosure" open={errors.new_password !== undefined}>
        <summary data-testid="user-password-reset-button">パスワードリセット</summary>
        <ValidatedForm action="?resetPassword" testId="user-reset-password-form">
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
          />
          <DialogActions>
            <CancelLink href={userEditUrl(target.id)} testId="user-reset-password-cancel" />
            <SubmitButton testId="user-reset-password-submit">実行</SubmitButton>
          </DialogActions>
        </ValidatedForm>
      </details>

      <button type="button" className="btn btn-secondary" disabled data-testid="user-disable-button" title="未実装">
        ユーザー無効化
      </button>
    </Dialog>
  );
}
