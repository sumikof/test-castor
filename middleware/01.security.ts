import { getCookie } from 'hono/cookie';
import { defineMiddleware } from 'void';
import { SESSION_COOKIE_NAME } from '../src/server/auth/session-cookie';

/**
 * Production Content-Security-Policy. Built pages contain no inline executable script (page data is
 * a JSON <script> block), so scripts and styles are limited to our own origin. Not sent by the dev
 * server, whose Vite client relies on inline scripts and a WebSocket.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  // Void's client router writes style attributes (verified with Playwright on `vite preview`);
  // attributes cannot load or run code, so they alone are allowed inline.
  "style-src-attr 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/**
 * HSTS for one year, subdomains included (SEC-06). Outside the dev server only: browsers ignore it over
 * plain http anyway, but a local https proxy would otherwise pin `localhost`. Not `preload`: that is a
 * zone-level commitment that cannot be undone quickly.
 */
export const STRICT_TRANSPORT_SECURITY = 'max-age=31536000; includeSubDomains';

const PRIVATE_CONTENT_TYPE_RE = /^(text\/html|application\/json)\b/i;

/**
 * Response hardening that `routing.headers` in void.config.ts cannot express:
 * - drops `x-powered-by` (Void adds it);
 * - Content-Security-Policy and Strict-Transport-Security outside the dev server (routing.headers would
 *   also apply in dev);
 * - `Cache-Control: private, no-store` on every /api response and on HTML/JSON responses to requests
 *   that carry a session cookie, so authenticated content never lands in a shared or disk cache.
 */
export default defineMiddleware(async (c, next) => {
  await next();
  c.res.headers.delete('x-powered-by');
  if (!import.meta.env.DEV) {
    c.res.headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    c.res.headers.set('Strict-Transport-Security', STRICT_TRANSPORT_SECURITY);
  }
  const isApi = c.req.path === '/api' || c.req.path.startsWith('/api/');
  const contentType = c.res.headers.get('content-type') ?? '';
  const hasSession = getCookie(c, SESSION_COOKIE_NAME) !== undefined;
  if (isApi || (hasSession && PRIVATE_CONTENT_TYPE_RE.test(contentType))) {
    c.res.headers.set('Cache-Control', 'private, no-store');
  }
});
