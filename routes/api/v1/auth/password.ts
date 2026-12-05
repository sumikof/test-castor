import { defineHandler } from 'void';
import { changePasswordInput } from '../../../../src/schemas/accounts';
import { requireApiActor } from '../../../../src/server/auth/guards';
import { changeOwnPassword } from '../../../../src/server/auth/login';
import { ApiError } from '../../../../src/server/errors';
import { rateLimitedError } from '../../../../src/server/rate-limit';
import { parseJsonBody } from '../../../../src/server/validation';

/** E05: change one's own password; other sessions end, this one stays (rate-limited per user: B-20). */
export const PATCH = defineHandler(async (c) => {
  const { user } = await requireApiActor(c, { auth: ['session'] });
  const input = await parseJsonBody(c, changePasswordInput);
  const result = await changeOwnPassword(user, input.current_password, input.new_password);
  if (result === 'invalid_current_password') {
    throw new ApiError('UNAUTHORIZED', 'invalid current password');
  }
  if (result !== 'changed') {
    throw rateLimitedError(result.rateLimitedFor);
  }
  return c.json({ message: 'password_changed' });
});
