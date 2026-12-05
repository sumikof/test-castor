// Structured log helper (C2-07): every line has level and msg, the request id follows the request
// across awaits, and fields cannot replace the fixed keys.
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorFields, log, requestIdOf, withRequestId } from '../../src/server/log';

afterEach(() => {
  vi.restoreAllMocks();
});

function lineOf(spy: { mock: { calls: Array<Array<unknown>> } }): unknown {
  expect(spy.mock.calls).toHaveLength(1);
  return JSON.parse(String(spy.mock.calls[0]?.[0]));
}

describe('log', () => {
  it('writes one JSON line per level to the matching console method', () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    log('info', 'a', { n: 1 });
    log('warn', 'b');
    log('error', 'c', { detail: 'x' });
    expect(lineOf(info)).toEqual({ level: 'info', msg: 'a', n: 1 });
    expect(lineOf(warn)).toEqual({ level: 'warn', msg: 'b' });
    expect(lineOf(error)).toEqual({ level: 'error', msg: 'c', detail: 'x' });
  });

  it('keeps level, msg and request_id first and not replaceable by fields', () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    withRequestId('rid-1', () => log('info', 'real', { level: 'error', msg: 'fake', request_id: 'x', k: 'v' }));
    expect(String(info.mock.calls[0]?.[0])).toBe('{"level":"info","msg":"real","request_id":"rid-1","k":"v"}');
  });

  it('carries the request id across awaits and drops it outside the request', async () => {
    const info = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await withRequestId('rid-2', async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 1);
      });
      log('info', 'inside');
    });
    log('info', 'outside');
    expect(info.mock.calls.map((call): unknown => JSON.parse(String(call[0])))).toEqual([
      { level: 'info', msg: 'inside', request_id: 'rid-2' },
      { level: 'info', msg: 'outside' },
    ]);
  });
});

describe('requestIdOf', () => {
  it('uses cf-ray when present, otherwise a random UUID', () => {
    expect(requestIdOf(new Headers({ 'cf-ray': '8f00aa11bb22cc33-NRT' }))).toBe('8f00aa11bb22cc33-NRT');
    const generated = requestIdOf(new Headers());
    expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(requestIdOf(new Headers())).not.toBe(generated);
  });

  it('replaces a cf-ray that is too long or has other characters with a random UUID (C3-05)', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(requestIdOf(new Headers({ 'cf-ray': 'a'.repeat(128) }))).toBe('a'.repeat(128));
    for (const bad of ['a'.repeat(129), 'abc def', 'x"}{"level":"info', 'id\u00e9', 'a/b', 'a.b', 'a_b']) {
      expect(requestIdOf(new Headers({ 'cf-ray': bad })), bad).toMatch(uuid);
    }
  });
});

describe('errorFields', () => {
  it('keeps name, message and stack frames of an Error and stringifies anything else', () => {
    const error = new TypeError('bad', { cause: { password: 'p' } });
    expect(errorFields(error)).toEqual({ name: 'TypeError', message: 'bad', stack: error.stack });
    expect(JSON.stringify(errorFields(error))).not.toContain('password');
    expect(errorFields('plain')).toBe('plain');
  });

  // C3-03: Drizzle puts the bound values into the message ("params: …") and so into the stack header.
  it('drops the bound parameters of a failed query from message and stack, keeps SQL and the D1 cause', () => {
    const sql = 'insert into "users" ("id", "email", "password_hash") values (?, ?, ?)';
    const params = ['u-1', 'secret@example.com', 'pbkdf2-sha256$600000$c2FsdA$aGFzaA'];
    const cause = new Error(
      'D1_ERROR: UNIQUE constraint failed: users.organization_id, users.email: SQLITE_CONSTRAINT',
    );
    const error = new DrizzleQueryError(sql, params, cause);
    expect(error.message).toContain('secret@example.com'); // what used to be logged

    const fields = errorFields(error);
    const json = JSON.stringify(fields);
    expect(json).not.toContain('secret@example.com');
    expect(json).not.toContain('pbkdf2-sha256');
    expect(json).not.toContain('params');
    expect(fields).toMatchObject({
      name: 'Error',
      message: `Failed query: ${sql}`,
      cause: { name: 'Error', message: cause.message },
    });
    const stack = typeof fields === 'string' ? '' : (fields.stack ?? '');
    expect(stack.split('\n')[0]).toBe(`Error: Failed query: ${sql}`);
    expect(stack.split('\n').slice(1).length).toBeGreaterThan(0);
    for (const line of stack.split('\n').slice(1)) {
      expect(line).toMatch(/^\s+at /);
    }
  });

  it('a failed query as the cause of another error is sanitized too', () => {
    const inner = new DrizzleQueryError('select 1 where "email" = ?', ['secret@example.com'], undefined);
    const outer = new Error('wrapped', { cause: inner });
    const fields = errorFields(outer);
    expect(JSON.stringify(fields)).not.toContain('secret@example.com');
    expect(fields).toMatchObject({ cause: { message: 'Failed query: select 1 where "email" = ?' } });
  });

  it('cuts long messages at 500 characters', () => {
    const fields = errorFields(new Error('x'.repeat(2000)));
    expect(typeof fields === 'string' ? fields : fields.message).toHaveLength(501);
    expect(errorFields('y'.repeat(2000))).toHaveLength(501);
  });
});
