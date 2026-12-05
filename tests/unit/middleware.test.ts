// Middleware 00–03 composed in a plain Hono app the way Void composes them. Void's own error handler
// is reproduced by `voidLikeOnError` (node_modules/void/dist/runtime/routing: `getResponse()` errors
// answer with their response, anything else is logged and becomes the HTML 500 page).
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { afterEach, describe, expect, it, vi } from 'vitest';
import requestContext from '../../middleware/00.request-context';
import security, { CONTENT_SECURITY_POLICY } from '../../middleware/01.security';
import apiErrors from '../../middleware/02.api-errors';
import apiOrigin, { isCrossOriginRequest } from '../../middleware/03.api-origin';
import bodyLimit, { bodyLimitFor, BODY_LIMITS } from '../../middleware/03.body-limit';
import { ApiError } from '../../src/server/errors';

const ORIGIN = 'http://tms.test';

function createApp() {
  const app = new Hono();
  app.use(requestContext, security, apiErrors, apiOrigin, bodyLimit);
  // Void adds x-powered-by to its responses; reproduce it inside the chain.
  app.use(async (c, next) => {
    await next();
    c.res.headers.set('x-powered-by', 'Void');
  });
  app.get('/api/v1/ok', (c) => c.json({ ok: true }));
  app.post('/api/v1/ok', (c) => c.json({ ok: true }));
  app.post('/api/v1/echo-length', async (c) => c.json({ length: (await c.req.text()).length }));
  app.post('/api/v1/auth/login', async (c) => c.json({ length: (await c.req.text()).length }));
  app.post('/api/v1/projects/:pid/sync/:token/chunk', async (c) => c.json({ length: (await c.req.text()).length }));
  app.post('/page-action', async (c) => c.text(String((await c.req.text()).length)));
  app.get('/api/v1/api-error', () => {
    throw new ApiError('RATE_LIMITED', 'too many attempts', undefined, { headers: { 'Retry-After': '9' } });
  });
  app.get('/api/v1/validation', () => {
    throw new ApiError('VALIDATION_FAILED', 'validation failed', [{ path: 'name', msg: 'Required' }]);
  });
  app.get('/api/v1/http-exception', () => {
    throw new HTTPException(403, { message: 'nope' });
  });
  app.get('/api/v1/crash', () => {
    throw new Error('leaked-db-password=hunter2');
  });
  app.get('/page', (c) => c.html('<p>page</p>'));
  app.get('/page-crash', () => {
    throw new Error('boom');
  });
  // Void's error boundary renders a GET loader failure inside the page handler: only a 500 arrives.
  app.get('/page-boundary-500', (c) => c.html('<h1>error page</h1>', 500));
  app.get('/page-forbidden', () => {
    throw new HTTPException(403, { message: 'nope' });
  });
  app.notFound((c) => c.html('<h1>not found</h1>', 404));
  app.onError((error, c) => {
    if (error instanceof ApiError || error instanceof HTTPException) {
      return error.getResponse();
    }
    console.error(error);
    return c.html('<h1>500</h1>', 500);
  });
  return app;
}

function request(path: string, init: RequestInit = {}) {
  return createApp().request(`${ORIGIN}${path}`, init);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('01.security', () => {
  it('marks every API response private, no-store and drops x-powered-by', async () => {
    const res = await request('/api/v1/ok');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('x-powered-by')).toBeNull();
  });

  it('sends the Content-Security-Policy outside the dev server only', async () => {
    expect((await request('/page')).headers.get('content-security-policy')).toBeNull();
    vi.stubEnv('DEV', false);
    expect((await request('/page')).headers.get('content-security-policy')).toBe(CONTENT_SECURITY_POLICY);
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self';");
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/script-src[^;]*unsafe/);
  });

  it('sends Strict-Transport-Security outside the dev server only (SEC-06)', async () => {
    expect((await request('/page')).headers.get('strict-transport-security')).toBeNull();
    vi.stubEnv('DEV', false);
    for (const path of ['/page', '/api/v1/ok']) {
      expect((await request(path)).headers.get('strict-transport-security'), path).toBe(
        'max-age=31536000; includeSubDomains',
      );
    }
  });

  it('marks HTML private only when a session cookie is present', async () => {
    expect((await request('/page')).headers.get('cache-control')).toBeNull();
    const res = await request('/page', { headers: { cookie: 'session=k1.sid.sig' } });
    expect(res.headers.get('cache-control')).toBe('private, no-store');
  });
});

describe('02.api-errors', () => {
  it('turns an ApiError into its envelope, status and headers', async () => {
    const res = await request('/api/v1/api-error');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('9');
    expect(await res.json()).toEqual({
      error: { code: 'RATE_LIMITED', message: 'too many attempts', retryable: true },
    });
  });

  it('keeps details', async () => {
    const res = await request('/api/v1/validation');
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'validation failed',
        details: [{ path: 'name', msg: 'Required' }],
        retryable: false,
      },
    });
  });

  it('maps HTTPException 403 to FORBIDDEN', async () => {
    const res = await request('/api/v1/http-exception');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'nope', retryable: false } });
  });

  it('answers unexpected errors with the fixed INTERNAL envelope and logs the details', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request('/api/v1/crash');
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: { code: 'INTERNAL', message: 'internal error', retryable: true } });
    expect(text).not.toContain('hunter2');
    expect(log.mock.calls.flat().join(' ')).toContain('hunter2');
  });

  it('answers an unknown API route with the NOT_FOUND envelope', async () => {
    const res = await request('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'not found', retryable: false } });
  });

  it('leaves pages to the framework error pages', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await (await request('/nope')).text()).toBe('<h1>not found</h1>');
    expect(await (await request('/page-crash')).text()).toBe('<h1>500</h1>');
  });
});

/** The JSON lines the app logged (Void's own `console.error(error)` is not JSON). */
function jsonLines(spy: { mock: { calls: Array<Array<unknown>> } }): Array<Record<string, unknown>> {
  return spy.mock.calls
    .map((call) => call[0])
    .filter((line): line is string => typeof line === 'string' && line.startsWith('{'))
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe('00.request-context (C2-07)', () => {
  it('logs a page 500 once with the cf-ray request id, without query string, cookies or body', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request('/page-crash?email=secret%40example.com', {
      headers: { 'cf-ray': '8f00aa11bb22cc33-NRT', cookie: 'session=k1.sid.sig' },
    });
    expect(res.status).toBe(500);
    const lines = jsonLines(error);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'error',
      msg: 'page_unhandled_error',
      request_id: '8f00aa11bb22cc33-NRT',
      method: 'GET',
      path: '/page-crash',
      status: 500,
      error: { name: 'Error', message: 'boom' },
    });
    const text = JSON.stringify(lines);
    expect(text).not.toContain('secret');
    expect(text).not.toContain('k1.sid.sig');
  });

  it('logs a 500 rendered by the error boundary once, with status and without error details', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await request('/page-boundary-500')).status).toBe(500);
    expect(jsonLines(error)).toEqual([
      expect.objectContaining({ msg: 'page_unhandled_error', path: '/page-boundary-500', status: 500 }),
    ]);
    expect(jsonLines(error)[0]).not.toHaveProperty('error');
  });

  it('leaves API 500s to api_unhandled_error (one line, generated request id) and ignores 4xx pages', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await request('/api/v1/crash')).status).toBe(500);
    expect((await request('/page-forbidden')).status).toBe(403);
    expect((await request('/nope')).status).toBe(404);
    const lines = jsonLines(error);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'error', msg: 'api_unhandled_error', path: '/api/v1/crash' });
    expect(lines[0]?.request_id).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('03.api-origin', () => {
  const post = (headers: Record<string, string>) => request('/api/v1/ok', { method: 'POST', headers });

  it('rejects cross-origin and opaque origins with 403 FORBIDDEN', async () => {
    for (const origin of ['https://evil.example', 'null', 'http://tms.test:8080']) {
      const res = await post({ origin });
      expect(res.status, origin).toBe(403);
      expect(await res.json()).toEqual({
        error: { code: 'FORBIDDEN', message: 'cross-origin request rejected', retryable: false },
      });
    }
  });

  it('rejects Sec-Fetch-Site cross-site and same-site', async () => {
    expect((await post({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post({ 'sec-fetch-site': 'same-site' })).status).toBe(403);
  });

  it('accepts same-origin browser requests and clients without Origin (legacy X-CSRF-Token ignored)', async () => {
    expect((await post({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' })).status).toBe(200);
    expect((await post({ 'sec-fetch-site': 'none' })).status).toBe(200);
    expect((await post({ 'x-csrf-token': 'stale' })).status).toBe(200);
  });

  it('exempts bearer-token requests and safe methods', async () => {
    expect((await post({ origin: 'https://evil.example', authorization: 'bearer tms_abc' })).status).toBe(200);
    expect((await request('/api/v1/ok', { headers: { origin: 'https://evil.example' } })).status).toBe(200);
  });

  it('a malformed bearer header (tab, missing token, other scheme) does not skip the origin check (SEC-01)', async () => {
    for (const authorization of ['Bearer\tbogus', 'Bearer', 'Bearer ', 'Bearertms_abc', 'Basic YTpi']) {
      const res = await post({ origin: 'https://evil.example', authorization });
      expect(res.status, JSON.stringify(authorization)).toBe(403);
    }
  });

  it('isCrossOriginRequest compares the full origin', () => {
    expect(isCrossOriginRequest('https://a.test/x', 'https://a.test', undefined)).toBe(false);
    expect(isCrossOriginRequest('https://a.test/x', 'http://a.test', undefined)).toBe(true);
    expect(isCrossOriginRequest('https://a.test/x', undefined, 'Cross-Site')).toBe(true);
  });
});

describe('03.body-limit (SEC-03)', () => {
  const big = (bytes: number) => 'x'.repeat(bytes);

  /** A body without Content-Length (chunked transfer), delivered in 64 KiB pieces. */
  function chunked(bytes: number): ReadableStream<Uint8Array> {
    let sent = 0;
    return new ReadableStream({
      pull(controller) {
        if (sent >= bytes) {
          controller.close();
          return;
        }
        const size = Math.min(64 * 1024, bytes - sent);
        sent += size;
        controller.enqueue(new Uint8Array(size).fill(120));
      },
    });
  }

  const postBody = (path: string, body: BodyInit, headers: Record<string, string> = {}) => {
    const init: RequestInit & { duplex?: 'half' } = {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    };
    if (body instanceof ReadableStream) {
      // Node's fetch Request needs `duplex` for a stream body.
      init.duplex = 'half';
    }
    return request(path, init);
  };

  it('picks the limit per route family', () => {
    expect(bodyLimitFor('/api/v1/auth/login')).toBe(BODY_LIMITS.auth);
    expect(bodyLimitFor('/api/v1/setup')).toBe(BODY_LIMITS.auth);
    expect(bodyLimitFor('/api/v1/projects/p1/sync/syn_x/chunk')).toBe(BODY_LIMITS.syncChunk);
    expect(bodyLimitFor('/api/v1/projects/p1/testcases')).toBe(BODY_LIMITS.default);
    expect(BODY_LIMITS).toEqual({ auth: 64 * 1024, default: 1024 * 1024, syncChunk: 10 * 1024 * 1024 });
  });

  it('rejects a declared Content-Length over the limit with 413 and the envelope, without reading the body', async () => {
    const res = await postBody('/api/v1/echo-length', big(BODY_LIMITS.default + 1), {
      'content-length': String(BODY_LIMITS.default + 1),
    });
    expect(res.status).toBe(413);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.json()).toEqual({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'request body too large',
        details: [{ path: '', msg: `request body exceeds ${BODY_LIMITS.default} bytes` }],
        retryable: false,
      },
    });
  });

  it('caps chunked bodies without Content-Length while streaming', async () => {
    const res = await postBody('/api/v1/echo-length', chunked(BODY_LIMITS.default + 1));
    expect(res.status).toBe(413);
    const ok = await postBody('/api/v1/echo-length', chunked(200_000));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ length: 200_000 });
  });

  it('bodies within the limit reach the handler unchanged', async () => {
    const res = await postBody('/api/v1/echo-length', big(BODY_LIMITS.default));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ length: BODY_LIMITS.default });
  });

  it('auth endpoints get the small limit, sync chunks the large one', async () => {
    expect((await postBody('/api/v1/auth/login', big(BODY_LIMITS.auth + 1))).status).toBe(413);
    expect((await postBody('/api/v1/auth/login', big(BODY_LIMITS.auth))).status).toBe(200);
    const chunk = '/api/v1/projects/p1/sync/syn_x/chunk';
    expect((await postBody(chunk, big(5 * 1024 * 1024))).status).toBe(200);
    expect((await postBody(chunk, big(BODY_LIMITS.syncChunk + 1))).status).toBe(413);
  });

  it('page actions: a declared Content-Length over the default limit is a plain 413', async () => {
    const res = await postBody('/page-action', big(BODY_LIMITS.default + 1), {
      'content-type': 'application/x-www-form-urlencoded',
      'content-length': String(BODY_LIMITS.default + 1),
    });
    expect(res.status).toBe(413);
    expect(await res.text()).toBe('Payload Too Large');
    expect((await postBody('/page-action', 'a=1')).status).toBe(200);
  });

  it('page actions: a chunked body without Content-Length is counted while streaming (C1-12)', async () => {
    const form = { 'content-type': 'application/x-www-form-urlencoded' };
    const res = await postBody('/page-action', chunked(BODY_LIMITS.default + 1), form);
    expect(res.status).toBe(413);
    expect(await res.text()).toBe('Payload Too Large');
    expect((await postBody('/page-action', chunked(200_000), form)).status).toBe(200);
  });

  it('GET requests are untouched', async () => {
    expect((await request('/api/v1/ok')).status).toBe(200);
  });
});
