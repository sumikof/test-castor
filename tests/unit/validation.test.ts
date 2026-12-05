import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ApiError } from '../../src/server/errors';
import { parseInput, parseJsonBody, readJsonBody } from '../../src/server/validation';

const schema = z.object({ name: z.string().min(1), tags: z.array(z.string()).optional() });

function validationDetails(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'VALIDATION_FAILED', status: 422, message: 'validation failed' });
    return (error as ApiError).details;
  }
  throw new Error('expected a validation failure');
}

describe('parseInput', () => {
  it('returns parsed output and strips unknown keys', () => {
    expect(parseInput(schema, { name: 'a', extra: 1 })).toEqual({ name: 'a' });
  });

  it('reports every issue as {path,msg} with dotted paths', () => {
    const details = validationDetails(() => parseInput(schema, { name: '', tags: ['ok', 3] }));
    expect(details).toEqual([
      { path: 'name', msg: expect.any(String) },
      { path: 'tags.1', msg: expect.any(String) },
    ]);
  });

  it('uses an empty path for a root-level issue', () => {
    expect(validationDetails(() => parseInput(schema, 'not an object'))).toEqual([
      { path: '', msg: expect.any(String) },
    ]);
  });
});

async function post(body: string, contentType?: string) {
  const app = new Hono();
  app.post('/', async (c) => {
    try {
      return c.json({ body: await readJsonBody(c) });
    } catch (error) {
      if (error instanceof ApiError) {
        return error.getResponse();
      }
      throw error;
    }
  });
  app.post('/parsed', async (c) => {
    try {
      return c.json(await parseJsonBody(c, schema));
    } catch (error) {
      if (error instanceof ApiError) {
        return error.getResponse();
      }
      throw error;
    }
  });
  const headers: Record<string, string> = contentType ? { 'content-type': contentType } : {};
  return {
    raw: await app.request('/', { method: 'POST', body, headers }),
    parsed: await app.request('/parsed', { method: 'POST', body, headers }),
  };
}

describe('readJsonBody / parseJsonBody', () => {
  it('parses a JSON body (also with charset and +json types)', async () => {
    expect(await (await post('{"name":"a"}', 'application/json')).raw.json()).toEqual({ body: { name: 'a' } });
    expect(await (await post('{"name":"a"}', 'application/json; charset=utf-8')).raw.json()).toEqual({
      body: { name: 'a' },
    });
    expect(await (await post('{"name":"a"}', 'application/merge-patch+json')).raw.json()).toEqual({
      body: { name: 'a' },
    });
  });

  it('treats a non-JSON content type as an empty object → 422 for required fields (legacy)', async () => {
    const { raw, parsed } = await post('name=formy', 'application/x-www-form-urlencoded');
    expect(await raw.json()).toEqual({ body: {} });
    expect(parsed.status).toBe(422);
    expect(await parsed.json()).toMatchObject({ error: { code: 'VALIDATION_FAILED', details: [{ path: 'name' }] } });
    expect((await post('{"name":"a"}')).parsed.status).toBe(422);
  });

  it('answers malformed or empty JSON with 422 VALIDATION_FAILED (legacy answered 500 INTERNAL)', async () => {
    for (const body of ['{"name":', '']) {
      const { raw } = await post(body, 'application/json');
      expect(raw.status).toBe(422);
      expect(await raw.json()).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'validation failed',
          details: [{ path: '', msg: 'malformed JSON body' }],
          retryable: false,
        },
      });
    }
  });
});
