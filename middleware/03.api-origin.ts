import { defineMiddleware } from 'void';
import { bearerTokenOf } from '../src/server/auth/bearer';
import { ApiError } from '../src/server/errors';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED_FETCH_SITES = new Set(['same-origin', 'none']);

/**
 * True when a browser marks the request as cross-site: an `Origin` header that differs from ours
 * (including the opaque "null"), or `Sec-Fetch-Site` other than same-origin/none. Requests without
 * either header (curl, satellite agents, server-side clients) are not browser CSRF and pass.
 */
export function isCrossOriginRequest(requestUrl: string, origin: string | undefined, fetchSite: string | undefined) {
  if (origin !== undefined && origin !== new URL(requestUrl).origin) {
    return true;
  }
  return fetchSite !== undefined && !ALLOWED_FETCH_SITES.has(fetchSite.toLowerCase());
}

/**
 * CSRF protection for cookie-authenticated (and unauthenticated, e.g. login/setup) API writes
 * (ADR-0006): every POST/PUT/PATCH/DELETE under /api/ without `Authorization: Bearer …` must come from
 * our own origin, otherwise 403 FORBIDDEN. Bearer-token requests are exempt: they are authenticated by
 * the token only (guards.ts never falls back to the cookie when a bearer is presented). The exemption
 * uses the same parser as the guards (`bearerTokenOf`), so a header the guards would not read as a token
 * (e.g. `Bearer<TAB>x`) is origin-checked like any cookie request (SEC-01).
 * A legacy `X-CSRF-Token` header is ignored.
 */
export default defineMiddleware(async (c, next) => {
  if (!c.req.path.startsWith('/api/') || !UNSAFE_METHODS.has(c.req.method)) {
    return next();
  }
  if (bearerTokenOf(c) !== undefined) {
    return next();
  }
  if (isCrossOriginRequest(c.req.url, c.req.header('origin'), c.req.header('sec-fetch-site'))) {
    return new ApiError('FORBIDDEN', 'cross-origin request rejected').getResponse();
  }
  return next();
});
