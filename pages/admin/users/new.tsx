import { LIMITS } from '../../../src/schemas/limit-values';
import { ROLES } from '../../../src/schemas/enums';
import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../src/ui/components/dialog';
import { SelectField, TextField, ValidatedForm, useFieldErrors } from '../../../src/ui/components/fields';
import { UsersPage } from '../../../src/ui/components/users';
import { USER_MSG } from '../../../src/ui/messages';
import type { Props } from './new.server';

const ROLE_OPTIONS = ROLES.map((r) => ({ value: r, label: r }));

export default function NewUser({ users, values }: Props) {
  const errors = useFieldErrors();
  return (
    <UsersPage users={users}>
      <Dialog
        testId="user-create-dialog"
        title="ユーザー追加"
        titleTestId="user-dialog-title"
        closeHref="/admin/users"
        closeTestId="user-create-dialog-close"
      >
        <ValidatedForm action="?create" testId="user-create-form">
          <TextField
            id="user-email-input"
            errorId="user-email-error"
            name="email"
            type="email"
            label="メールアドレス"
            defaultValue={values.email}
            required
            maxLength={LIMITS.email}
            error={errors.email}
            rules={{ required: USER_MSG.emailRequired, type: USER_MSG.emailInvalid }}
          />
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
          />
          <TextField
            id="user-password-input"
            errorId="user-password-error"
            name="password"
            type="password"
            label="初期パスワード"
            autoComplete="new-password"
            required
            minLength={LIMITS.passwordMin}
            maxLength={LIMITS.passwordMax}
            error={errors.password}
            rules={{ required: USER_MSG.passwordRequired, tooShort: USER_MSG.passwordTooShort }}
          />
          <DialogActions>
            <CancelLink href="/admin/users" testId="user-dialog-cancel" />
            <SubmitButton testId="user-dialog-submit-create">追加</SubmitButton>
          </DialogActions>
        </ValidatedForm>
      </Dialog>
    </UsersPage>
  );
}
