// Projects API (docs/apis/projects.md).
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError, expectShape, expectValidation, PROJECT_SHAPE, PROJECT_LIST_ITEM_SHAPE, UUID_RE } from './helpers/shape';
import { createProject, createTestCase, issueToken, userClient, uid, tcPath } from './helpers/fixtures';

describe('projects API', () => {
  let admin: Client;
  beforeAll(async () => { admin = await adminClient(); });

  it('POST /projects → 201 project WITHOUT testcase_count', async () => {
    const name = uid('p-');
    const r = await admin.post('/api/v1/projects', { name, repo_url: 'https://github.com/example/repo' });
    expect(r.status).toBe(201);
    expectShape(r.body, PROJECT_SHAPE);
    expect(r.body.id).toMatch(UUID_RE);
    expect(r.body.name).toBe(name);
    expect(r.body.repo_url).toBe('https://github.com/example/repo');
    expect(r.body.created_at).toBe(r.body.updated_at);
  });

  it('repo_url is optional (null when omitted)', async () => {
    const r = await admin.post('/api/v1/projects', { name: uid('p-') });
    expect(r.status).toBe(201);
    expect(r.body.repo_url).toBeNull();
  });

  it('GET /projects → {items} with testcase_count counting non-archived test cases', async () => {
    const p = await createProject(admin);
    const a = await createTestCase(admin, p.id);
    await createTestCase(admin, p.id);
    let list = await admin.get('/api/v1/projects');
    expect(list.status).toBe(200);
    expect(Object.keys(list.body)).toEqual(['items']);
    for (const it of list.body.items) expectShape(it, PROJECT_LIST_ITEM_SHAPE, 'project');
    expect(list.body.items.find((x: any) => x.id === p.id).testcase_count).toBe(2);
    expect((await admin.del(tcPath(p.id, a.id))).status).toBe(200);
    list = await admin.get('/api/v1/projects');
    expect(list.body.items.find((x: any) => x.id === p.id).testcase_count).toBe(1);
  });

  it('validation: name required, 1..100 chars; repo_url must be http(s) URL ≤ 2000', async () => {
    expectValidation(await admin.post('/api/v1/projects', {}), ['name']);
    expectValidation(await admin.post('/api/v1/projects', { name: '' }), ['name']);
    expectValidation(await admin.post('/api/v1/projects', { name: 'n'.repeat(101) }), ['name']);
    expect((await admin.post('/api/v1/projects', { name: `${uid()}`.padEnd(100, 'n') })).status).toBe(201);
    expectValidation(await admin.post('/api/v1/projects', { name: uid(), repo_url: 'not a url' }), ['repo_url']);
    expectValidation(await admin.post('/api/v1/projects', { name: uid(), repo_url: 'ftp://example.com/x' }), ['repo_url']);
    expectValidation(await admin.post('/api/v1/projects', { name: uid(), repo_url: `https://example.com/${'a'.repeat(2000)}` }), ['repo_url']);
  });

  it('PATCH /projects/:pid → 200; key omitted = unchanged, null = clear', async () => {
    const p = await createProject(admin, uid('p-'), 'https://example.com/r');
    const renamed = await admin.patch(`/api/v1/projects/${p.id}`, { name: 'renamed-' + p.name });
    expect(renamed.status).toBe(200);
    expectShape(renamed.body, PROJECT_SHAPE);
    expect(renamed.body.name).toBe('renamed-' + p.name);
    expect(renamed.body.repo_url).toBe('https://example.com/r');
    const cleared = await admin.patch(`/api/v1/projects/${p.id}`, { repo_url: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.repo_url).toBeNull();
    expect(cleared.body.name).toBe('renamed-' + p.name);
    expectValidation(await admin.patch(`/api/v1/projects/${p.id}`, { repo_url: 'ftp://x.example' }), ['repo_url']);
    expectValidation(await admin.patch(`/api/v1/projects/${p.id}`, { name: '' }), ['name']);
  });

  it('PATCH unknown project → 404 NOT_FOUND', async () => {
    expectError(await admin.patch('/api/v1/projects/00000000-0000-0000-0000-000000000000', { name: 'x' }), 404, 'NOT_FOUND');
  });

  it('RBAC: viewer/editor may list, only admin may create/patch (403 FORBIDDEN)', async () => {
    const p = await createProject(admin);
    for (const role of ['viewer', 'editor'] as const) {
      const { client } = await userClient(admin, role);
      const list = await client.get('/api/v1/projects');
      expect(list.status).toBe(200);
      expect(list.body.items.some((x: any) => x.id === p.id)).toBe(true);
      expectError(await client.post('/api/v1/projects', { name: uid() }), 403, 'FORBIDDEN');
      expectError(await client.patch(`/api/v1/projects/${p.id}`, { name: 'x' }), 403, 'FORBIDDEN');
    }
  });

  it('unauthenticated → 401; API token → 403 on /projects', async () => {
    expectError(await new Client().get('/api/v1/projects'), 401, 'UNAUTHORIZED');
    const p = await createProject(admin);
    const t = await issueToken(admin, p.id);
    const sat = new Client({ bearer: t.token });
    expectError(await sat.get('/api/v1/projects'), 403, 'FORBIDDEN');
    expectError(await sat.post('/api/v1/projects', { name: uid() }), 403, 'FORBIDDEN');
  });
});
