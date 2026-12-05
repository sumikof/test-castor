// Tenant / project isolation (docs/auth-security.md "IDOR の構造防止", sync-protocol.md error table).
// NOTE: cross-ORGANIZATION isolation cannot be exercised black-box: POST /api/v1/setup is one-shot and
// there is no API to create a second organization. See README "Not covered".
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError } from './helpers/shape';
import { createProject, createTestCase, issueToken, tcPath, tcBody, ifMatch, obs } from './helpers/fixtures';

describe('cross-project isolation', () => {
  let admin: Client;
  let a: string;
  let b: string;
  let tcA: any;
  let tokenA: string;

  beforeAll(async () => {
    admin = await adminClient();
    a = (await createProject(admin)).id;
    b = (await createProject(admin)).id;
    tcA = await createTestCase(admin, a);
    tokenA = (await issueToken(admin, a)).token;
  });

  it('a test case id addressed under another project → 404 for every sub-resource (session)', async () => {
    expectError(await admin.get(tcPath(b, tcA.id)), 404, 'NOT_FOUND');
    for (const sub of ['/history', '/identities', '/observations', '/diff']) {
      expectError(await admin.get(tcPath(b, tcA.id, sub)), 404, 'NOT_FOUND');
    }
    expectError(await admin.patch(tcPath(b, tcA.id), { title: 'hijack' }, { headers: ifMatch(1) }), 404, 'NOT_FOUND');
    expectError(await admin.del(tcPath(b, tcA.id)), 404, 'NOT_FOUND');
    expectError(await admin.post(tcPath(b, tcA.id, '/accept-fingerprint'), undefined, { headers: ifMatch(1) }), 404, 'NOT_FOUND');
    const g = await admin.get(tcPath(a, tcA.id));
    expect(g.body.title).toBe(tcA.title);
    expect(g.body.status).toBe('draft');
  });

  it('a project token used against another project → 403 CROSS_TENANT', async () => {
    const sat = new Client({ bearer: tokenA });
    expectError(await sat.get(tcPath(b)), 403, 'CROSS_TENANT');
    expectError(await sat.get(tcPath(b, tcA.id)), 403, 'CROSS_TENANT');
    expectError(await sat.get(`/api/v1/projects/${b}/sync/status`), 403, 'CROSS_TENANT');
    expectError(await sat.post(`/api/v1/projects/${b}/sync/start`, { origin: 'xt-origin' }), 403, 'CROSS_TENANT');
    expectError(await sat.post(`/api/v1/projects/${b}/sync/syn_fake/chunk`, { observations: [obs('x#1', 'f')] }), 403, 'CROSS_TENANT');
    expectError(await sat.post(`/api/v1/projects/${b}/sync/syn_fake/commit`), 403, 'CROSS_TENANT');
    // a non-existent project id is also CROSS_TENANT for a token (not 404)
    expectError(await sat.get(tcPath('00000000-0000-0000-0000-000000000000')), 403, 'CROSS_TENANT');
    // own project works
    expect((await sat.get(tcPath(a))).status).toBe(200);
  });

  it('a sync token of project A cannot be used under project B even with B\'s API token', async () => {
    const satA = new Client({ bearer: tokenA });
    const start = await satA.post(`/api/v1/projects/${a}/sync/start`, { origin: 'iso-origin' });
    expect(start.status).toBe(201);
    const satB = new Client({ bearer: (await issueToken(admin, b)).token });
    expectError(
      await satB.post(`/api/v1/projects/${b}/sync/${start.body.sync_token}/chunk`, { observations: [obs('x#1', 'f')] }),
      410, 'SESSION_EXPIRED',
    );
    expectError(await satB.post(`/api/v1/projects/${b}/sync/${start.body.sync_token}/commit`), 410, 'SESSION_EXPIRED');
  });

  it('a session user addressing an unknown project → 404 NOT_FOUND (existence hidden)', async () => {
    const nope = '00000000-0000-0000-0000-000000000000';
    expectError(await admin.get(tcPath(nope)), 404, 'NOT_FOUND');
    expectError(await admin.get(`/api/v1/projects/${nope}/sync/status`), 404, 'NOT_FOUND');
    expectError(await admin.post(tcPath(nope), tcBody()), 404, 'NOT_FOUND');
  });
});
