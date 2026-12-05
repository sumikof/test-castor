import { defineMiddleware } from 'void';
import { setSession } from 'void/db';
import { bearerTokenOf } from '../src/server/auth/guards';
import { toSharedUser } from '../src/server/auth/request-context';
import { readSessionCookie } from '../src/server/auth/session-cookie';
import { resolveSession } from '../src/server/auth/sessions';

/** Never authenticated and must keep working without signing keys or a database (SC-09). */
const SESSIONLESS_PATHS = new Set(['/api/v1/health']);

/**
 * Resolves the session cookie once per request:
 * - `c.get('currentUser')`: the signed-in user (id, organization, email, display name, role, session id)
 *   or null; `c.get('sessionStatus')`: anonymous / expired / authenticated (for the 401 message);
 * - `shared.currentUser` for pages: whitelisted public fields only (no hashes, no session id).
 *
 * Requests carrying credentials read from the D1 primary, so a lagging replica can never accept a
 * deleted session or a revoked token. Bearer requests skip cookies entirely (the token decides, in
 * guards.ts). Without a cookie nothing is read, so anonymous pages, health checks and token calls
 * work without signing keys; a request that carries a session cookie while SESSION_SIGNING_KEYS is
 * missing or invalid fails with 500 (fail-closed, B-28).
 */
export default defineMiddleware(async (c, next) => {
  c.set('currentUser', null);
  c.set('sessionStatus', 'anonymous');
  c.set('shared', { ...c.get('shared'), currentUser: null });
  if (SESSIONLESS_PATHS.has(c.req.path)) {
    return next();
  }
  if (bearerTokenOf(c) !== undefined) {
    setSession('first-primary');
    return next();
  }
  const cookieValue = readSessionCookie(c);
  if (cookieValue === undefined) {
    return next();
  }
  setSession('first-primary');
  const session = await resolveSession(cookieValue);
  if (session.status === 'authenticated') {
    c.set('currentUser', session.user);
    c.set('sessionStatus', 'authenticated');
    c.set('shared', { ...c.get('shared'), currentUser: toSharedUser(session.user) });
  } else if (session.status === 'expired') {
    c.set('sessionStatus', 'expired');
  }
  return next();
});
