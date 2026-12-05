import { getCookie } from 'hono/cookie';
import { defineMiddleware } from 'void';

/** Name of the signed session cookie (format owned by middleware/04.session.ts). */
export const SESSION_COOKIE_NAME = 'session';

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

const PRIVATE_CONTENT_TYPE_RE = /^(text\/html|application\/json)\b/i;

/**
 * Response hardening that `routing.headers` in void.config.ts cannot express:
 * - drops `x-powered-by` (Void adds it);
 * - Content-Security-Policy outside the dev server (routing.headers would also apply in dev);
 * - `Cache-Control: private, no-store` on every /api response and on HTML/JSON responses to requests
 *   that carry a session cookie, so authenticated content never lands in a shared or disk cache.
 */
export default defineMiddleware(async (c, next) => {
  await next();
  c.res.headers.delete('x-powered-by');
  if (!import.meta.env.DEV) {
    c.res.headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
  const isApi = c.req.path === '/api' || c.req.path.startsWith('/api/');
  const contentType = c.res.headers.get('content-type') ?? '';
  const hasSession = getCookie(c, SESSION_COOKIE_NAME) !== undefined;
  if (isApi || (hasSession && PRIVATE_CONTENT_TYPE_RE.test(contentType))) {
    c.res.headers.set('Cache-Control', 'private, no-store');
  }
});
