import { defineMiddleware } from 'void';
import { ApiError } from '../src/server/errors';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const BEARER_RE = /^bearer\s+\S/i;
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
 * our own origin, otherwise 403 FORBIDDEN. Bearer-token requests carry no cookies and are exempt.
 * A legacy `X-CSRF-Token` header is ignored.
 */
export default defineMiddleware(async (c, next) => {
  if (!c.req.path.startsWith('/api/') || !UNSAFE_METHODS.has(c.req.method)) {
    return next();
  }
  if (BEARER_RE.test(c.req.header('authorization') ?? '')) {
    return next();
  }
  if (isCrossOriginRequest(c.req.url, c.req.header('origin'), c.req.header('sec-fetch-site'))) {
    return new ApiError('FORBIDDEN', 'cross-origin request rejected').getResponse();
  }
  return next();
});
