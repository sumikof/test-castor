import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { defineMiddleware } from 'void';
import type { ErrorCode } from '../src/schemas/errors';
import { ApiError, INTERNAL_ERROR_ENVELOPE, toErrorEnvelope } from '../src/server/errors';

function httpExceptionCode(status: number): ErrorCode | undefined {
  switch (status) {
    case 401:
      return 'UNAUTHORIZED';
    case 403:
      return 'FORBIDDEN';
    case 404:
      return 'NOT_FOUND';
    default:
      return undefined;
  }
}

function isApiPath(path: string): boolean {
  return path === '/api' || path.startsWith('/api/');
}

function envelopeResponse(c: Context, error: unknown): Response {
  if (error instanceof ApiError) {
    return error.getResponse();
  }
  if (error instanceof HTTPException) {
    const code = httpExceptionCode(error.status);
    if (code) {
      return c.json(toErrorEnvelope(new ApiError(code, error.message || code.toLowerCase())), error.status);
    }
  }
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'api_unhandled_error',
      method: c.req.method,
      path: c.req.path,
      error: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error),
    }),
  );
  return c.json(INTERNAL_ERROR_ENVELOPE, 500);
}

/**
 * Error envelope for /api/* (feature-inventory §1.1.1):
 * - ApiError → its status and `{error:{code,message,details?,retryable}}` (+ its headers);
 * - HTTPException 401/403/404 → UNAUTHORIZED/FORBIDDEN/NOT_FOUND envelope;
 * - anything else (including errors thrown by later middleware) → 500 INTERNAL, details logged only;
 * - no route matched → 404 NOT_FOUND envelope instead of the HTML not-found page.
 * Hono catches handler errors and stores them in `c.error`, so both that and a rethrow are handled.
 */
export default defineMiddleware(async (c, next) => {
  if (!isApiPath(c.req.path)) {
    return next();
  }
  try {
    await next();
  } catch (error) {
    c.res = envelopeResponse(c, error);
    return;
  }
  if (c.error !== undefined) {
    c.res = undefined;
    c.res = envelopeResponse(c, c.error);
    return;
  }
  const contentType = c.res.headers.get('content-type') ?? '';
  if (c.res.status === 404 && !contentType.includes('application/json')) {
    c.res = undefined;
    c.res = c.json(toErrorEnvelope(new ApiError('NOT_FOUND', 'not found')), 404);
  }
});
