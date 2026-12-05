import { defineHandler } from 'void';
import { clearSessionCookie } from '../src/server/auth/session-cookie';
import { deleteSession } from '../src/server/auth/sessions';

/** Action-only page (architecture §8.5): GET /logout is 404. */
export const loader = defineHandler((c) => c.notFound());

export const actions = {
  logout: defineHandler(async (c) => {
    const user = c.get('currentUser');
    if (user) {
      await deleteSession(user.sessionId);
    }
    clearSessionCookie(c);
    return c.redirect('/login', 303);
  }),
};
