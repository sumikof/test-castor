// API token management (docs/apis/tokens.md). admin-only, session-only.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError, expectShape, expectValidation, TOKEN_ISSUE_SHAPE, TOKEN_LIST_ITEM_SHAPE, UUID_RE } from './helpers/shape';
import { createProject, issueToken, userClient, uid } from './helpers/fixtures';

describe('tokens API', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  it('POST /projects/:pid/tokens → 201 {id,name,token,created_at}, Cache-Control: no-store', async () => {
    const name = uid('ci-');
    const r = await admin.post(`/api/v1/projects/${pid}/tokens`, { name });
    expect(r.status).toBe(201);
    expectShape(r.body, TOKEN_ISSUE_SHAPE);
    expect(r.body.id).toMatch(UUID_RE);
    expect(r.body.name).toBe(name);
    expect(r.body.token.length).toBeGreaterThanOrEqual(20);
    expect(r.headers.get('cache-control') ?? '').toContain('no-store');
  });

  it('each issued token is unique', async () => {
    const a = await issueToken(admin, pid);
    const b = await issueToken(admin, pid);
    expect(a.token).not.toBe(b.token);
  });

  it('GET /projects/:pid/tokens → {items} never containing the plaintext token', async () => {
    const t = await issueToken(admin, pid);
    const r = await admin.get(`/api/v1/projects/${pid}/tokens`);
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(['items']);
    for (const it of r.body.items) expectShape(it, TOKEN_LIST_ITEM_SHAPE, 'token');
    const row = r.body.items.find((x: any) => x.id === t.id);
    expect(row.revoked_at).toBeNull();
    expect(row.last_used_at).toBeNull();
    expect(r.text).not.toContain(t.token);
  });

  it('last_used_at is set after the token is used', async () => {
    const t = await issueToken(admin, pid);
    expect((await new Client({ bearer: t.token }).get(`/api/v1/projects/${pid}/testcases`)).status).toBe(200);
    const r = await admin.get(`/api/v1/projects/${pid}/tokens`);
    expect(typeof r.body.items.find((x: any) => x.id === t.id).last_used_at).toBe('number');
  });

  it('DELETE /projects/:pid/tokens/:id → 200 {id,name,revoked_at}; idempotent; revoked token → 401', async () => {
    const t = await issueToken(admin, pid);
    const sat = new Client({ bearer: t.token });
    expect((await sat.get(`/api/v1/projects/${pid}/testcases`)).status).toBe(200);

    const r1 = await admin.del(`/api/v1/projects/${pid}/tokens/${t.id}`);
    expect(r1.status).toBe(200);
    expectShape(r1.body, { id: 'string', name: 'string', revoked_at: 'integer' });
    expect(r1.body.id).toBe(t.id);
    const r2 = await admin.del(`/api/v1/projects/${pid}/tokens/${t.id}`);
    expect(r2.status).toBe(200);
    expect(r2.body.revoked_at).toBe(r1.body.revoked_at);

    expectError(await sat.get(`/api/v1/projects/${pid}/testcases`), 401, 'UNAUTHORIZED');
    const list = await admin.get(`/api/v1/projects/${pid}/tokens`);
    expect(list.body.items.find((x: any) => x.id === t.id).revoked_at).toBe(r1.body.revoked_at);
  });

  it('DELETE unknown token, or a token of another project → 404 NOT_FOUND', async () => {
    expectError(await admin.del(`/api/v1/projects/${pid}/tokens/00000000-0000-0000-0000-000000000000`), 404, 'NOT_FOUND');
    const other = await createProject(admin);
    const t = await issueToken(admin, other.id);
    expectError(await admin.del(`/api/v1/projects/${pid}/tokens/${t.id}`), 404, 'NOT_FOUND');
    // and the token is still valid
    expect((await new Client({ bearer: t.token }).get(`/api/v1/projects/${other.id}/testcases`)).status).toBe(200);
  });

  it('name validation (1..100)', async () => {
    expectValidation(await admin.post(`/api/v1/projects/${pid}/tokens`, {}), ['name']);
    expectValidation(await admin.post(`/api/v1/projects/${pid}/tokens`, { name: '' }), ['name']);
    expectValidation(await admin.post(`/api/v1/projects/${pid}/tokens`, { name: 't'.repeat(101) }), ['name']);
  });

  it('unknown project → 404', async () => {
    const nope = '00000000-0000-0000-0000-000000000000';
    expectError(await admin.get(`/api/v1/projects/${nope}/tokens`), 404, 'NOT_FOUND');
    expectError(await admin.post(`/api/v1/projects/${nope}/tokens`, { name: 'x' }), 404, 'NOT_FOUND');
  });

  it('RBAC: editor/viewer → 403; API token → 403; unauthenticated → 401', async () => {
    const t = await issueToken(admin, pid);
    for (const role of ['editor', 'viewer'] as const) {
      const { client } = await userClient(admin, role);
      expectError(await client.get(`/api/v1/projects/${pid}/tokens`), 403, 'FORBIDDEN');
      expectError(await client.post(`/api/v1/projects/${pid}/tokens`, { name: 'x' }), 403, 'FORBIDDEN');
      expectError(await client.del(`/api/v1/projects/${pid}/tokens/${t.id}`), 403, 'FORBIDDEN');
    }
    const sat = new Client({ bearer: t.token });
    expectError(await sat.get(`/api/v1/projects/${pid}/tokens`), 403, 'FORBIDDEN');
    expectError(await sat.post(`/api/v1/projects/${pid}/tokens`, { name: 'x' }), 403, 'FORBIDDEN');
    expectError(await sat.del(`/api/v1/projects/${pid}/tokens/${t.id}`), 403, 'FORBIDDEN');
    expectError(await new Client().get(`/api/v1/projects/${pid}/tokens`), 401, 'UNAUTHORIZED');
  });
});
