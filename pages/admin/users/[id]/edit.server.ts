import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { HTTPException } from 'hono/http-exception';
import { ROLES } from '../../../../src/schemas/enums';
import type { Role } from '../../../../src/schemas/enums';
import { requirePageUser } from '../../../../src/server/auth/guards';
import { findUser, listUsers, resetUserPassword, updateUser } from '../../../../src/server/users';
import { failValidation, formString, formState, pickEnum, readForm, setFlash } from '../../../../src/ui/server/page';
import type { FormState } from '../../../../src/ui/server/page';
import { displayNameError, passwordError, roleOf, toUserListItem, userFlash } from '../../../../src/ui/server/users';
import { userEditUrl } from '../../../../src/ui/urls';

interface EditValues {
  display_name: string;
  role: Role;
}

const form: FormState<EditValues> = formState();

export type Props = InferProps<typeof loader>;

/** S-19 edit: the S-18 list with the edit dialog of one user open (admin only). */
export const loader = defineHandler(async (c) => {
  const user = requirePageUser(c, 'user.manage');
  const id = c.req.param('id') ?? '';
  const target = await findUser(user.organizationId, id);
  if (!target) {
    throw new HTTPException(404, { message: 'user not found' });
  }
  const users = await listUsers(user.organizationId);
  setFlash(c, userFlash(c, users));
  return {
    users: users.map(toUserListItem),
    target: toUserListItem(target),
    isSelf: target.id === user.id,
    values: form.get(c) ?? { display_name: target.displayName, role: roleOf(target) },
  };
});

export const head = defineHead(() => ({ title: 'ユーザー管理' }));

export const actions = {
  save: defineHandler(async (c) => {
    const user = requirePageUser(c, 'user.manage');
    const id = c.req.param('id') ?? '';
    const current = await findUser(user.organizationId, id);
    if (!current) {
      return c.redirect(userEditUrl(id), 303);
    }
    const body = await readForm(c);
    const isSelf = current.id === user.id;
    const values: EditValues = {
      display_name: formString(body, 'display_name').trim(),
      // The own role cannot be changed (the select is disabled and submits nothing).
      role: isSelf ? roleOf(current) : (pickEnum(formString(body, 'role'), ROLES) ?? roleOf(current)),
    };
    const nameError = displayNameError(values.display_name);
    if (nameError) {
      form.fail(c, { display_name: nameError }, values);
    }
    if (values.role !== current.role) {
      const result = await updateUser(user.organizationId, id, { role: values.role, displayName: values.display_name });
      if (result.kind === 'last_admin') {
        return c.redirect(`${userEditUrl(id)}?flash=user_last_admin_blocked`, 303);
      }
      if (result.kind === 'not_found') {
        return c.redirect(userEditUrl(id), 303);
      }
      return c.redirect(`/admin/users?flash=user_role_changed&id=${encodeURIComponent(id)}`, 303);
    }
    if (values.display_name !== current.displayName) {
      await updateUser(user.organizationId, id, { displayName: values.display_name });
    }
    return c.redirect('/admin/users?flash=user_updated', 303);
  }),

  resetPassword: defineHandler(async (c) => {
    const user = requirePageUser(c, 'user.manage');
    const id = c.req.param('id') ?? '';
    const body = await readForm(c);
    const password = formString(body, 'new_password');
    const error = passwordError(password);
    if (error) {
      failValidation({ new_password: error });
    }
    const changed = await resetUserPassword(user.organizationId, id, password);
    if (!changed) {
      return c.redirect(userEditUrl(id), 303);
    }
    return c.redirect(`${userEditUrl(id)}?flash=user_password_reset&id=${encodeURIComponent(id)}`, 303);
  }),
};
