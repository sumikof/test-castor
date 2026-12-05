import { defineHandler } from 'void';
import { loginInput } from '../../../../src/schemas/accounts';
import { login } from '../../../../src/server/auth/login';
import { setSessionCookie } from '../../../../src/server/auth/session-cookie';
import { ApiError } from '../../../../src/server/errors';
import { clientIp, rateLimitedError } from '../../../../src/server/rate-limit';
import { parseJsonBody } from '../../../../src/server/validation';

/** E02: password login → session cookie (no `csrf` cookie any more: SC-02). */
export const POST = defineHandler(async (c) => {
  const { email, password } = await parseJsonBody(c, loginInput);
  const result = await login({ email, password, ip: clientIp(c) });
  if (!result.ok) {
    if (result.reason === 'rate_limited') {
      throw rateLimitedError(result.retryAfterSec);
    }
    throw new ApiError('UNAUTHORIZED', 'invalid email or password');
  }
  setSessionCookie(c, result.cookieValue);
  const { user } = result;
  return c.json({ user: { id: user.id, email: user.email, display_name: user.displayName, role: user.role } });
});
