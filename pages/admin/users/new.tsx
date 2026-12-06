import { LIMITS } from '../../../src/schemas/limit-values';
import { CancelLink, Dialog, DialogActions, SubmitButton } from '../../../src/ui/components/dialog';
import { SelectField, TextField, ValidatedForm, useFieldErrors } from '../../../src/ui/components/fields';
import { ROLE_OPTIONS, UsersPage } from '../../../src/ui/components/users';
import { USER_MSG } from '../../../src/ui/messages';
import type { Props } from './new.server';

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
        <ValidatedForm action="?create" testId="user-create-form" className="form-stack">
          <TextField
            id="user-email-input"
            errorId="user-email-error"
            name="email"
            type="email"
            label="メールアドレス"
            autoComplete="off"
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
            required
            hint={{
              testId: 'role-select-hint',
              text: '管理者: すべての操作 / 編集者: テストケースの作成・編集・承認 / 閲覧者: 閲覧のみ',
            }}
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
            hint={{
              testId: 'user-password-hint',
              text: `${LIMITS.passwordMin}文字以上。本人に安全な方法で伝え、ログイン後に変更してもらってください。`,
            }}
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
