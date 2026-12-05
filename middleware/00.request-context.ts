import { defineMiddleware } from 'void';
import { errorFields, log, requestIdOf, withRequestId } from '../src/server/log';
import { isApiPath } from './02.api-errors';

/**
 * Runs first. Attaches the request id (`cf-ray`, else random) to every log line of the request, and
 * logs each page 500 once as `page_unhandled_error` (C2-07): method, path without the query string,
 * status and, when the error reaches the middleware chain, its name/message/stack. Never headers,
 * cookies or the body. A GET loader error is rendered by Void's error boundary inside the page
 * handler (Void logs the error itself), so only the 500 status arrives here. API errors are logged
 * by 02.api-errors (`api_unhandled_error`).
 */
export default defineMiddleware(async (c, next) =>
  withRequestId(requestIdOf(c.req.raw.headers), async () => {
    const logPageError = (status: number, error: unknown) =>
      log('error', 'page_unhandled_error', {
        method: c.req.method,
        path: c.req.path,
        status,
        error: error === undefined ? undefined : errorFields(error),
      });
    try {
      await next();
    } catch (error) {
      if (!isApiPath(c.req.path)) {
        logPageError(500, error);
      }
      throw error;
    }
    if (c.res.status >= 500 && !isApiPath(c.req.path)) {
      logPageError(c.res.status, c.error);
    }
  }),
);
