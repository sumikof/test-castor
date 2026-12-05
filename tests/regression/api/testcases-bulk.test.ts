// POST /projects/:pid/testcases/bulk (docs/apis/testcases.md). No OCC; per-id results.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectShape, expectValidation, expectError } from './helpers/shape';
import { createProject, createTestCase, issueToken, runSync, obs, tcPath, ifMatch, uid } from './helpers/fixtures';

const BULK_SHAPE = { updated: 'integer', skipped: 'integer', errors: 'array' } as const;

describe('bulk operations', () => {
  let admin: Client;
  let pid: string;
  const bulk = (ids: string[], action: string) => admin.post(tcPath(pid, undefined, '/bulk'), { ids, action });
  const get = async (id: string) => (await admin.get(tcPath(pid, id))).body;

  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  it('approve: draft→approved (updated), approved skipped, archived → per-id VALIDATION_FAILED, unknown → NOT_FOUND', async () => {
    const draft = await createTestCase(admin, pid);
    const approved = await createTestCase(admin, pid, { status: 'approved' });
    const archived = await createTestCase(admin, pid);
    await admin.del(tcPath(pid, archived.id));
    const missing = '00000000-0000-0000-0000-000000000000';

    const r = await bulk([draft.id, approved.id, archived.id, missing], 'approve');
    expect(r.status).toBe(200);
    expectShape(r.body, BULK_SHAPE);
    expect(r.body.updated).toBe(1);
    expect(r.body.skipped).toBe(1);
    expect(r.body.errors).toHaveLength(2);
    for (const e of r.body.errors) expectShape(e, { id: 'string', code: 'string', message: 'string' }, 'bulk error');
    const byId = Object.fromEntries(r.body.errors.map((e: any) => [e.id, e.code]));
    expect(byId).toEqual({ [archived.id]: 'VALIDATION_FAILED', [missing]: 'NOT_FOUND' });

    const d = await get(draft.id);
    expect(d.status).toBe('approved');
    expect(d.version).toBe(2);
    expect((await get(approved.id)).version).toBe(1);
    expect((await get(archived.id)).status).toBe('archived');
  });

  it('archive: draft/approved → archived, archived skipped', async () => {
    const a = await createTestCase(admin, pid);
    const b = await createTestCase(admin, pid, { status: 'approved' });
    const c = await createTestCase(admin, pid);
    await admin.del(tcPath(pid, c.id));
    const r = await bulk([a.id, b.id, c.id], 'archive');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ updated: 2, skipped: 1, errors: [] });
    expect((await get(a.id)).status).toBe('archived');
    expect((await get(b.id)).status).toBe('archived');
  });

  it('restore: archived → draft; non-archived skipped', async () => {
    const a = await createTestCase(admin, pid);
    await admin.del(tcPath(pid, a.id));
    const b = await createTestCase(admin, pid, { status: 'approved' });
    const r = await bulk([a.id, b.id], 'restore');
    expect(r.body).toEqual({ updated: 1, skipped: 1, errors: [] });
    expect((await get(a.id)).status).toBe('draft');
    expect((await get(b.id)).status).toBe('approved');
  });

  it('duplicate ids are processed once', async () => {
    const a = await createTestCase(admin, pid);
    const r = await bulk([a.id, a.id, a.id], 'approve');
    expect(r.body).toEqual({ updated: 1, skipped: 0, errors: [] });
    expect((await get(a.id)).version).toBe(2);
    const h = await admin.get(tcPath(pid, a.id, '/history'));
    expect(h.body.items.filter((i: any) => i.action === 'status_changed')).toHaveLength(1);
  });

  it('bulk writes status_changed history entries', async () => {
    const a = await createTestCase(admin, pid);
    await bulk([a.id], 'archive');
    const h = await admin.get(tcPath(pid, a.id, '/history'));
    expect(h.body.items[0].action).toBe('status_changed');
    expect(h.body.items[0].delta).toEqual({ status: { before: 'draft', after: 'archived' } });
  });

  it('bulk approve of a machine-owned test case transitions ownership to human', async () => {
    const t = await issueToken(admin, pid);
    const sat = new Client({ bearer: t.token });
    const { commit } = await runSync(sat, pid, `bulk-${uid()}`, [obs('bulk.T#m1', 'fp1')]);
    const id = commit.mappings[0].test_case_id;
    expect((await get(id)).ownership).toBe('machine');
    expect((await bulk([id], 'approve')).body.updated).toBe(1);
    const after = await get(id);
    expect(after.status).toBe('approved');
    expect(after.ownership).toBe('human');
  });

  it('a test case of another project is reported NOT_FOUND (no cross-project effect)', async () => {
    const other = await createProject(admin);
    const foreign = await createTestCase(admin, other.id);
    const r = await bulk([foreign.id], 'archive');
    expect(r.body.updated).toBe(0);
    expect(r.body.errors).toEqual([{ id: foreign.id, code: 'NOT_FOUND', message: expect.any(String) }]);
    expect((await admin.get(tcPath(other.id, foreign.id))).body.status).toBe('draft');
  });

  it('validation: ids 1..100, action enum', async () => {
    const a = await createTestCase(admin, pid);
    expectValidation(await bulk([], 'approve'), ['ids']);
    expectValidation(await bulk(Array.from({ length: 101 }, (_, i) => `id-${i}`), 'approve'), ['ids']);
    expectValidation(await bulk([a.id], 'delete'), ['action']);
    expectValidation(await admin.post(tcPath(pid, undefined, '/bulk'), {}), ['ids', 'action']);
    const max = await bulk([a.id, ...Array.from({ length: 99 }, (_, i) => `missing-${i}`)], 'approve');
    expect(max.status).toBe(200);
    expect(max.body.errors).toHaveLength(99);
  });

  it('unknown project → 404', async () => {
    const r = await admin.post(tcPath('00000000-0000-0000-0000-000000000000', undefined, '/bulk'), { ids: ['x'], action: 'approve' });
    expectError(r, 404, 'NOT_FOUND');
  });

  it('bulk does not use OCC (succeeds regardless of version)', async () => {
    const a = await createTestCase(admin, pid);
    await admin.patch(tcPath(pid, a.id), { title: 'bumped' }, { headers: ifMatch(1) });
    expect((await bulk([a.id], 'approve')).body.updated).toBe(1);
    expect((await get(a.id)).version).toBe(3);
  });
});
