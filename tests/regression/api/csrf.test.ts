// CSRF contract for cookie-authenticated API calls: Origin check (ADR-0006, feature-mapping SC-02).
// Cookie-authenticated (and unauthenticated) POST/PATCH/PUT/DELETE are refused with 403 FORBIDDEN when
// the browser marks them cross-site: `Origin` of another origin (or "null"), or `Sec-Fetch-Site` other
// than same-origin/none. Requests with neither header (curl, Node fetch) pass; `X-CSRF-Token` is ignored.
// Bearer-token requests and safe methods are exempt.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { BASE_URL } from './helpers/env';
import { expectError } from './helpers/shape';
import { createProject, createTestCase, issueToken, tcPath, ifMatch, uid } from './helpers/fixtures';

const EVIL = 'https://evil.example';

describe('Origin check on cookie-authenticated mutating API requests', () => {
  let admin: Client;
  let pid: string;
  beforeAll(async () => {
    admin = await adminClient();
    pid = (await createProject(admin)).id;
  });

  async function projectNamed(name: string) {
    const list = await admin.get('/api/v1/projects');
    return list.body.items.some((p: any) => p.name === name);
  }

  it('login does not issue a csrf cookie', () => {
    expect(admin.cookie('session')).toBeTruthy();
    expect(admin.cookie('csrf')).toBeUndefined();
  });

  it('POST without X-CSRF-Token and without Origin → 201; with a cross-site Origin → 403 FORBIDDEN (nothing created)', async () => {
    const ok = await admin.post('/api/v1/projects', { name: uid('csrf-noheader-') }, { csrf: false });
    expect(ok.status).toBe(201);
    const name = uid('csrf-evil-');
    const r = await admin.post('/api/v1/projects', { name }, { headers: { origin: EVIL } });
    expectError(r, 403, 'FORBIDDEN', { retryable: false });
    expect(await projectNamed(name)).toBe(false);
  });

  it('a mismatching X-CSRF-Token header is ignored → 201', async () => {
    const r = await admin.post('/api/v1/projects', { name: uid('csrf-bad-') }, { headers: { 'x-csrf-token': 'not-the-cookie-value' } });
    expect(r.status).toBe(201);
  });

  it('X-CSRF-Token header without a csrf cookie is ignored → 201', async () => {
    const c = new Client();
    c.jar.set('session', admin.cookie('session')!);
    const r = await c.post('/api/v1/projects', { name: uid('csrf-nocookie-') }, { headers: { 'x-csrf-token': 'anything' } });
    expect(r.status).toBe(201);
  });

  it('POST without any CSRF header succeeds', async () => {
    const r = await admin.post('/api/v1/projects', { name: uid('csrf-ok-') });
    expect(r.status).toBe(201);
  });

  it('same-origin Origin → 201; Origin: null, Sec-Fetch-Site: cross-site / same-site → 403 FORBIDDEN', async () => {
    const same = await admin.post('/api/v1/projects', { name: uid('csrf-same-') }, { headers: { origin: new URL(BASE_URL).origin } });
    expect(same.status).toBe(201);
    for (const headers of [{ origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) {
      const name = uid('csrf-x-');
      expectError(await admin.post('/api/v1/projects', { name }, { headers }), 403, 'FORBIDDEN', { retryable: false });
      expect(await projectNamed(name)).toBe(false);
    }
  });

  it('PATCH and DELETE are protected too', async () => {
    const tc = await createTestCase(admin, pid);
    expectError(await admin.patch(tcPath(pid, tc.id), { title: 'x' }, { headers: { ...ifMatch(1), origin: EVIL } }), 403, 'FORBIDDEN');
    expectError(await admin.del(tcPath(pid, tc.id), { headers: { 'sec-fetch-site': 'cross-site' } }), 403, 'FORBIDDEN');
    const still = await admin.get(tcPath(pid, tc.id));
    expect(still.body.status).toBe('draft');
    expect(still.body.title).toBe(tc.title);
  });

  it('safe methods (GET) need no CSRF token, whatever the Origin', async () => {
    expect((await admin.get('/api/v1/projects', { csrf: false })).status).toBe(200);
    expect((await admin.get('/api/v1/projects', { headers: { origin: EVIL } })).status).toBe(200);
  });

  it('bearer-token (satellite) requests are exempt, even with a cross-site Origin', async () => {
    const t = await issueToken(admin, pid);
    const sat = new Client({ bearer: t.token });
    const r = await sat.post(`/api/v1/projects/${pid}/sync/start`, { origin: `csrf-${uid()}`.toLowerCase() }, { headers: { origin: EVIL } });
    expect(r.status).toBe(201);
  });

  it('an unauthenticated mutating request without Origin is 401', async () => {
    expectError(await new Client().post('/api/v1/projects', { name: 'x' }), 401, 'UNAUTHORIZED');
  });

  it('cross-site unauthenticated requests are 403, not 401: projects, login (no cookie issued) and setup', async () => {
    expectError(await new Client().post('/api/v1/projects', { name: 'x' }, { headers: { origin: EVIL } }), 403, 'FORBIDDEN');
    const login = await new Client().post(
      '/api/v1/auth/login',
      { email: 'regression-admin@example.com', password: 'whatever-1' },
      { headers: { origin: EVIL } },
    );
    expectError(login, 403, 'FORBIDDEN');
    expect(login.headers.getSetCookie()).toEqual([]);
    const setup = await new Client().post(
      '/api/v1/setup',
      { organization_name: 'x', admin_email: 'x@example.com', admin_password: 'xxxxxxxx', admin_display_name: 'x' },
      { headers: { origin: EVIL } },
    );
    expectError(setup, 403, 'FORBIDDEN');
  });
});
