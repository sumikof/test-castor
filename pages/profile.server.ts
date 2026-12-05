import { defineHandler, defineHead } from 'void';
import type { InferProps } from 'void';
import { passwordSchema } from '../src/schemas/limits';
import { LIMITS } from '../src/schemas/limit-values';
import { requirePageUser } from '../src/server/auth/guards';
import { changeOwnPassword } from '../src/server/auth/login';
import { PASSWORD_MSG } from '../src/ui/messages';
import { failValidation, formString, readForm, setQueryFlash } from '../src/ui/server/page';

export type Props = InferProps<typeof loader>;

/** S-20 (every signed-in role). */
export const loader = defineHandler((c) => {
  const user = requirePageUser(c);
  setQueryFlash(c);
  return { displayName: user.displayName, email: user.email, role: user.role };
});

export const head = defineHead(() => ({ title: 'プロフィール' }));

/** Messages of the new password (empty / policy, B-21), '' when acceptable. */
function newPasswordError(value: string): string {
  if (value === '') {
    return PASSWORD_MSG.newRequired;
  }
  if (passwordSchema.safeParse(value).success) {
    return '';
  }
  return value.length > LIMITS.passwordMax ? PASSWORD_MSG.tooLong : PASSWORD_MSG.tooShort;
}

export const actions = {
  changePassword: defineHandler(async (c) => {
    const user = requirePageUser(c);
    const body = await readForm(c);
    const current = formString(body, 'current_password');
    const next = formString(body, 'new_password');
    const confirm = formString(body, 'password_confirm');
    // Everything that needs no password check first (SC-26: the confirmation is checked on the
    // server too, before the current password is verified or counted by the rate limit).
    const errors: Record<string, string> = {};
    if (current === '') {
      errors.current_password = PASSWORD_MSG.currentRequired;
    } else if (current.length > LIMITS.passwordMax) {
      // SEC-05: longer than any valid password, so wrong without hashing it.
      errors.current_password = PASSWORD_MSG.currentInvalid;
    }
    const nextError = newPasswordError(next);
    if (nextError !== '') {
      errors.new_password = nextError;
    }
    if (confirm === '') {
      errors.password_confirm = PASSWORD_MSG.confirmRequired;
    } else if (confirm !== next) {
      errors.password_confirm = PASSWORD_MSG.confirmMismatch;
    }
    if (Object.keys(errors).length > 0) {
      failValidation(errors);
    }
    const result = await changeOwnPassword(user, current, next);
    if (result === 'invalid_current_password') {
      failValidation({ current_password: PASSWORD_MSG.currentInvalid });
    }
    if (typeof result === 'object') {
      failValidation({ current_password: PASSWORD_MSG.currentRateLimited });
    }
    return c.redirect('/profile?flash=profile_password_changed', 303);
  }),
};
