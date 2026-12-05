import { bodyLimit } from 'hono/body-limit';
import { defineMiddleware } from 'void';
import { payloadTooLargeError } from '../src/server/errors';

/**
 * Request body size limits in bytes (SEC-03). Every legitimate body fits with a wide margin:
 * - auth: login, setup, password change (a few hundred bytes of credentials and names);
 * - default: every other JSON write; the largest is a test case (title, 3 × 10,000-character steps,
 *   100 KiB parameters, 10 KiB metadata, 10 KiB source_ref) at well under 1 MiB even fully escaped;
 * - syncChunk: up to 500 observations. The schema alone would allow 500 × 256 KiB = 125 MiB, more
 *   than a Worker isolate's 128 MB of memory once held as a string and parsed, so a chunk is capped
 *   at 10 MiB (about 20 KiB per observation at the maximum count); larger sets must be sent as more,
 *   smaller chunks (SC-27).
 */
export const BODY_LIMITS = {
  auth: 64 * 1024,
  default: 1024 * 1024,
  syncChunk: 10 * 1024 * 1024,
} as const;

const AUTH_PATH_RE = /^\/api\/v1\/(auth\/[^/]+|setup)$/;
const SYNC_CHUNK_PATH_RE = /^\/api\/v1\/projects\/[^/]+\/sync\/[^/]+\/chunk$/;
const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** The body limit of an /api path. */
export function bodyLimitFor(path: string): number {
  if (AUTH_PATH_RE.test(path)) {
    return BODY_LIMITS.auth;
  }
  if (SYNC_CHUNK_PATH_RE.test(path)) {
    return BODY_LIMITS.syncChunk;
  }
  return BODY_LIMITS.default;
}

const apiLimiters = new Map(
  Object.values(BODY_LIMITS).map((maxSize) => [
    maxSize,
    bodyLimit({ maxSize, onError: () => payloadTooLargeError(maxSize).getResponse() }),
  ]),
);

/** Page actions (form posts): plain-text 413, same counting as the /api limiters (C1-12). */
const pageLimiter = bodyLimit({
  maxSize: BODY_LIMITS.default,
  onError: () => new Response('Payload Too Large', { status: 413, headers: { 'content-type': 'text/plain' } }),
});

/**
 * Rejects oversized request bodies before anything reads them (SEC-03):
 * - /api/*: 413 with the error envelope (`VALIDATION_FAILED`, see `payloadTooLargeError`). A declared
 *   `Content-Length` over the limit is refused without reading; a body without one (chunked) is
 *   counted while it streams and refused as soon as it passes the limit (hono/body-limit), so no
 *   handler ever buffers more than the limit.
 * - other paths (page actions): the same over the default limit, with a plain-text 413. Browsers
 *   declare the length of a form post, but a chunked body is counted as well (C1-12).
 * Independent of the order relative to 03.api-origin (both only reject).
 */
export default defineMiddleware(async (c, next) => {
  if (!BODY_METHODS.has(c.req.method)) {
    return next();
  }
  if (c.req.path.startsWith('/api/')) {
    const limiter = apiLimiters.get(bodyLimitFor(c.req.path));
    return limiter ? limiter(c, next) : next();
  }
  return pageLimiter(c, next);
});
