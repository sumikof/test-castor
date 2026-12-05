// Structured log helper (C2-07): every line has level and msg, the request id follows the request
// across awaits, and fields cannot replace the fixed keys.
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
});

describe('errorFields', () => {
  it('keeps name, message and stack of an Error and stringifies anything else', () => {
    const error = new TypeError('bad', { cause: { password: 'p' } });
    expect(errorFields(error)).toEqual({ name: 'TypeError', message: 'bad', stack: error.stack });
    expect(JSON.stringify(errorFields(error))).not.toContain('password');
    expect(errorFields('plain')).toBe('plain');
  });
});
