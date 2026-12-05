// Input limits (src/schemas/limits.ts contract: docs/data-model.md) + the unified error envelope.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError, expectValidation } from './helpers/shape';
import { createProject, tcBody, tcPath } from './helpers/fixtures';

/** JSON byte size helper */
const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** builds a parameters array whose JSON encoding is exactly `target` bytes */
function paramsOfSize(target: number) {
  const base = [{ inputs: '', expected: 'e' }];
  const pad = target - bytes(base);
  if (pad < 0) throw new Error('target too small');
  return [{ inputs: 'x'.repeat(pad), expected: 'e' }];
}
function metadataOfSize(target: number) {
  const base = { k: '' };
  return { k: 'm'.repeat(target - bytes(base)) };
}

describe('input limits on test cases', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  const create = (o: Record<string, unknown>) => admin.post(tcPath(pid), tcBody(o));

  it('title: required, ≤ 200 chars', async () => {
    expectValidation(await create({ title: '' }), ['title']);
    expectValidation(await admin.post(tcPath(pid), { category: 'normal', given: 'g', when: 'w', then: 't' }), ['title']);
    expectValidation(await create({ title: 'a'.repeat(201) }), ['title']);
    expect((await create({ title: 'a'.repeat(200) })).status).toBe(201);
  });

  it('target: optional, ≤ 512 chars', async () => {
    expectValidation(await create({ target: 't'.repeat(513) }), ['target']);
    expect((await create({ target: 't'.repeat(512) })).status).toBe(201);
  });

  it('given/when/then: required, ≤ 10,000 chars each', async () => {
    for (const f of ['given', 'when', 'then']) {
      expectValidation(await create({ [f]: '' }), [f]);
      expectValidation(await create({ [f]: 'g'.repeat(10_001) }), [f]);
    }
    expect((await create({ given: 'g'.repeat(10_000), when: 'w'.repeat(10_000), then: 't'.repeat(10_000) })).status).toBe(201);
  });

  it('category: required enum', async () => {
    expectValidation(await create({ category: 'happy' }), ['category']);
    expectValidation(await admin.post(tcPath(pid), { title: 't', given: 'g', when: 'w', then: 't' }), ['category']);
  });

  it('status on create: enum (default draft)', async () => {
    expectValidation(await create({ status: 'deleted' }), ['status']);
    expect((await create({})).body.status).toBe('draft');
  });

  it('parameters: ≤ 100 KiB (102,400 bytes) of JSON; row shape enforced', async () => {
    const ok = paramsOfSize(100 * 1024);
    expect(bytes(ok)).toBe(102_400);
    const okRes = await create({ parameters: ok });
    expect(okRes.status, okRes.text.slice(0, 200)).toBe(201);
    const tooBig = paramsOfSize(100 * 1024 + 1);
    expectValidation(await create({ parameters: tooBig }), ['parameters']);
    expectValidation(await create({ parameters: 'not-an-array' }), ['parameters']);
    expectValidation(await create({ parameters: [{ name: 'n'.repeat(101), inputs: 1, expected: 1 }] }));
  });

  it('metadata: object ≤ 10 KiB of JSON', async () => {
    expect((await create({ metadata: metadataOfSize(10 * 1024) })).status).toBe(201);
    expectValidation(await create({ metadata: metadataOfSize(10 * 1024 + 1) }), ['metadata']);
    expectValidation(await create({ metadata: ['array'] }), ['metadata']);
  });

  it('confidence: number in [0,1]', async () => {
    expect((await create({ confidence: 0 })).status).toBe(201);
    expect((await create({ confidence: 1 })).status).toBe(201);
    expectValidation(await create({ confidence: 1.01 }), ['confidence']);
    expectValidation(await create({ confidence: -0.1 }), ['confidence']);
    expectValidation(await create({ confidence: '0.5' }), ['confidence']);
  });

  it('validation details list every failing field with {path,msg}', async () => {
    const r = await admin.post(tcPath(pid), { title: '', category: 'x', given: '', when: '', then: '' });
    const e = expectValidation(r, ['title', 'category', 'given', 'when', 'then']);
    expect(e.message).toBeTruthy();
  });
});

describe('unified error envelope', () => {
  it('unknown API route → 404 NOT_FOUND envelope', async () => {
    expectError(await new Client().get('/api/v1/does-not-exist'), 404, 'NOT_FOUND', { retryable: false });
  });

  it('every documented error class uses {error:{code,message,retryable[,details]}}', async () => {
    const admin = await adminClient();
    expectError(await new Client().get('/api/v1/auth/me'), 401, 'UNAUTHORIZED', { retryable: false, details: false });
    expectError(await admin.post('/api/v1/projects', { name: 'x' }, { csrf: false }), 403, 'FORBIDDEN', { retryable: false });
    expectError(await admin.post('/api/v1/projects', {}), 422, 'VALIDATION_FAILED', { retryable: false, details: true });
  });

  it('wrong content-type (form-encoded) on a JSON endpoint → 422 VALIDATION_FAILED', async () => {
    const admin = await adminClient();
    const r = await admin.req('POST', '/api/v1/projects', {
      rawBody: 'name=formy', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    expectError(r, 422, 'VALIDATION_FAILED');
  });

  it('[legacy-bug?] malformed JSON body → 500 INTERNAL (expected 400/422), still a safe envelope without internals', async () => {
    const admin = await adminClient();
    const r = await admin.req('POST', '/api/v1/projects', { rawBody: '{"name":', headers: { 'content-type': 'application/json' } });
    const e = expectError(r, 500, 'INTERNAL', { retryable: true, details: false });
    expect(e.message).toBe('internal error');
  });
});
