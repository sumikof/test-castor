import { getCookie } from 'hono/cookie';
import { defineMiddleware } from 'void';

/** Name of the signed session cookie (format owned by middleware/04.session.ts). */
export const SESSION_COOKIE_NAME = 'session';

const PRIVATE_CONTENT_TYPE_RE = /^(text\/html|application\/json)\b/i;

/**
 * Response hardening that `routing.headers` in void.config.ts cannot express:
 * - drops `x-powered-by` (Void adds it);
 * - `Cache-Control: private, no-store` on every /api response and on HTML/JSON responses to requests
 *   that carry a session cookie, so authenticated content never lands in a shared or disk cache.
 */
export default defineMiddleware(async (c, next) => {
  await next();
  c.res.headers.delete('x-powered-by');
  const isApi = c.req.path === '/api' || c.req.path.startsWith('/api/');
  const contentType = c.res.headers.get('content-type') ?? '';
  const hasSession = getCookie(c, SESSION_COOKIE_NAME) !== undefined;
  if (isApi || (hasSession && PRIVATE_CONTENT_TYPE_RE.test(contentType))) {
    c.res.headers.set('Cache-Control', 'private, no-store');
  }
});
