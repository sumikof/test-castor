// Server-side checks and flash resolution of the S-18/S-19 user pages.
import type { CloudContext } from 'void';
import { emailSchema, nameSchema, passwordSchema } from '../../schemas/limits';
import { LIMITS } from '../../schemas/limit-values';
import type { UserRow } from '@schema';
import { ROLES } from '../../schemas/enums';
import type { Role } from '../../schemas/enums';
import { ROLE_LABEL } from '../format';
import { fixedFlash, userCreatedFlash, userPasswordResetFlash, userRoleChangedFlash } from '../flash';
import type { Flash } from '../flash';
import { USER_MSG } from '../messages';
import type { UserListItem } from '../components/users';

export function displayNameError(value: string): string | undefined {
  if (value === '') {
    return USER_MSG.displayNameRequired;
  }
  return nameSchema.safeParse(value).success ? undefined : USER_MSG.displayNameTooLong;
}

export function emailError(value: string): string | undefined {
  if (value === '') {
    return USER_MSG.emailRequired;
  }
  return emailSchema.safeParse(value).success ? undefined : USER_MSG.emailInvalid;
}

export function passwordError(value: string): string | undefined {
  if (value === '') {
    return USER_MSG.passwordRequired;
  }
  if (passwordSchema.safeParse(value).success) {
    return undefined;
  }
  return value.length > LIMITS.passwordMax ? USER_MSG.passwordTooLong : USER_MSG.passwordTooShort;
}

/** The stored role (a text column) as a Role. */
export function roleOf(u: UserRow): Role {
  return ROLES.find((r) => r === u.role) ?? 'viewer';
}

export function toUserListItem(u: UserRow): UserListItem {
  return { id: u.id, email: u.email, displayName: u.displayName, role: roleOf(u), lastLoginAt: u.lastLoginAt };
}

/**
 * The toast of a user page: fixed keys, plus the keys that name a user, resolved from `&id=` on the
 * server (B-19: the name and role are never taken from the URL).
 */
export function userFlash(c: CloudContext, users: ReadonlyArray<UserRow>): Flash | null {
  const key = c.req.query('flash');
  const target = users.find((u) => u.id === c.req.query('id'));
  if (target) {
    if (key === 'user_created') {
      return userCreatedFlash(target.displayName);
    }
    if (key === 'user_role_changed') {
      return userRoleChangedFlash(target.displayName, ROLE_LABEL[roleOf(target)]);
    }
    if (key === 'user_password_reset') {
      return userPasswordResetFlash(target.displayName);
    }
  }
  return fixedFlash(key);
}
