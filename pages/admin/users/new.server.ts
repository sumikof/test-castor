import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { ROLES } from '../../../src/schemas/enums';
import type { Role } from '../../../src/schemas/enums';
import { requirePageUser } from '../../../src/server/auth/guards';
import { createUser, listUsers } from '../../../src/server/users';
import { USER_MSG } from '../../../src/ui/messages';
import { formString, formState, pickEnum, readForm } from '../../../src/ui/server/page';
import type { FormState } from '../../../src/ui/server/page';
import { displayNameError, emailError, passwordError, toUserListItem } from '../../../src/ui/server/users';

interface CreateValues {
  email: string;
  display_name: string;
  role: Role;
}

const form: FormState<CreateValues> = formState();

export type Props = InferProps<typeof loader>;

/** S-19 create: the S-18 list with the dialog open (admin only). */
export const loader = defineHandler(async (c) => {
  const user = requirePageUser(c, 'user.manage');
  const users = await listUsers(user.organizationId);
  return {
    users: users.map(toUserListItem),
    values: form.get(c) ?? { email: '', display_name: '', role: 'editor' },
  };
});

export const head = defineHead(() => ({ title: 'ユーザー管理' }));

export const actions = {
  create: defineHandler(async (c) => {
    const user = requirePageUser(c, 'user.manage');
    const body = await readForm(c);
    const values: CreateValues = {
      email: formString(body, 'email').trim(),
      display_name: formString(body, 'display_name').trim(),
      role: pickEnum(formString(body, 'role'), ROLES) ?? 'editor',
    };
    const password = formString(body, 'password');
    const errors: Record<string, string> = {};
    const checks = {
      email: emailError(values.email),
      display_name: displayNameError(values.display_name),
      password: passwordError(password),
    };
    for (const [field, message] of Object.entries(checks)) {
      if (message) {
        errors[field] = message;
      }
    }
    if (Object.keys(errors).length > 0) {
      form.fail(c, errors, values);
    }
    const result = await createUser(user.organizationId, {
      email: values.email,
      password,
      displayName: values.display_name,
      role: values.role,
    });
    if (result === 'email_taken') {
      form.fail(c, { email: USER_MSG.emailTaken }, values);
    }
    return c.redirect(`/admin/users?flash=user_created&id=${encodeURIComponent(result.id)}`, 303);
  }),
};
