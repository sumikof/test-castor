// CSRF contract for cookie-authenticated API calls (D-09: double-submit).
// Cookie-authenticated POST/PATCH/DELETE must carry `X-CSRF-Token` equal to the `csrf` cookie
// issued at login; otherwise 403 FORBIDDEN. Bearer-token requests and safe methods are exempt.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError } from './helpers/shape';
import { createProject, createTestCase, issueToken, tcPath, ifMatch, uid } from './helpers/fixtures';

describe('CSRF on cookie-authenticated mutating API requests', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  it('login issues a csrf cookie distinct from the session cookie', () => {
    expect(admin.cookie('csrf')).toBeTruthy();
    expect(admin.cookie('csrf')).not.toBe(admin.cookie('session'));
  });

  it('POST without X-CSRF-Token → 403 FORBIDDEN (nothing created)', async () => {
    const name = uid('csrf-missing-');
    const r = await admin.post('/api/v1/projects', { name }, { csrf: false });
    expectError(r, 403, 'FORBIDDEN', { retryable: false });
    const list = await admin.get('/api/v1/projects');
    expect(list.body.items.some((p: any) => p.name === name)).toBe(false);
  });

  it('POST with a mismatching X-CSRF-Token → 403 FORBIDDEN', async () => {
    const r = await admin.post('/api/v1/projects', { name: uid('csrf-bad-') }, { headers: { 'x-csrf-token': 'not-the-cookie-value' } });
    expectError(r, 403, 'FORBIDDEN');
  });

  it('header present but csrf cookie absent → 403 FORBIDDEN', async () => {
    const c = new Client();
    c.jar.set('session', admin.cookie('session')!);
    const r = await c.post('/api/v1/projects', { name: uid('csrf-nocookie-') }, { headers: { 'x-csrf-token': admin.cookie('csrf')! } });
    expectError(r, 403, 'FORBIDDEN');
  });

  it('POST with matching X-CSRF-Token succeeds', async () => {
    const r = await admin.post('/api/v1/projects', { name: uid('csrf-ok-') });
    expect(r.status).toBe(201);
  });

  it('PATCH and DELETE are protected too', async () => {
    const tc = await createTestCase(admin, pid);
    expectError(await admin.patch(tcPath(pid, tc.id), { title: 'x' }, { csrf: false, headers: ifMatch(1) }), 403, 'FORBIDDEN');
    expectError(await admin.del(tcPath(pid, tc.id), { csrf: false }), 403, 'FORBIDDEN');
    const still = await admin.get(tcPath(pid, tc.id));
    expect(still.body.status).toBe('draft');
    expect(still.body.title).toBe(tc.title);
  });

  it('safe methods (GET) need no CSRF token', async () => {
    const r = await admin.get('/api/v1/projects', { csrf: false });
    expect(r.status).toBe(200);
  });

  it('bearer-token (satellite) requests need no CSRF token', async () => {
    const t = await issueToken(admin, pid);
    const sat = new Client({ bearer: t.token });
    const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: `csrf-${uid()}`.toLowerCase() });
    expect(r.status).toBe(201);
  });

  it('an unauthenticated mutating request is 401 (authn is checked before CSRF)', async () => {
    expectError(await new Client().post('/api/v1/projects', { name: 'x' }), 401, 'UNAUTHORIZED');
  });
});
