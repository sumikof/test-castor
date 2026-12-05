// Authentication API (docs/apis/auth.md, docs/auth-security.md): login / logout / me / password.
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { ADMIN } from './helpers/env';
import { expectError, expectShape, expectValidation, UUID_RE } from './helpers/shape';
import { createUser, createProject, issueToken, loggedIn, uid } from './helpers/fixtures';

function setCookieFor(headers: Headers, name: string): string | undefined {
  return headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
}

describe('POST /api/v1/auth/login', () => {
  let admin: Client;
  beforeAll(async () => { admin = await adminClient(); });

  it('200 with {user:{id,email,display_name,role}} and a session cookie (no csrf cookie)', async () => {
    const c = new Client();
    const r = await c.post('/api/v1/auth/login', { email: ADMIN.email, password: ADMIN.password });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(['user']);
    expectShape(r.body.user, { id: 'string', email: 'string', display_name: 'string', role: 'string' }, 'user');
    expect(r.body.user.id).toMatch(UUID_RE);
    expect(r.body.user.email).toBe(ADMIN.email);
    expect(r.body.user.role).toBe('admin');

    const session = setCookieFor(r.headers, 'session');
    expect(session, 'session cookie').toBeTruthy();
    expect(setCookieFor(r.headers, 'csrf'), 'csrf cookie (removed by ADR-0006)').toBeFalsy();
    // Cookie attributes are a security contract (auth-security.md "Cookie 属性(必須)").
    const lower = session!.toLowerCase();
    expect(lower).toContain('httponly');
    expect(lower).toContain('secure');
    expect(lower).toContain('samesite=lax');
    expect(lower).toContain('path=/');
  });

  it('issues a NEW session id on every login (session fixation defence)', async () => {
    const a = new Client();
    const b = new Client();
    await a.login(ADMIN.email, ADMIN.password);
    await b.login(ADMIN.email, ADMIN.password);
    expect(a.cookie('session')).toBeTruthy();
    expect(a.cookie('session')).not.toBe(b.cookie('session'));
    // pre-set (attacker-chosen) cookie is replaced on login
    const c = new Client();
    c.jar.set('session', 'attacker-chosen');
    await c.login(ADMIN.email, ADMIN.password);
    expect(c.cookie('session')).not.toBe('attacker-chosen');
    expect((await c.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('wrong password and unknown email both give 401 UNAUTHORIZED with the same message (no enumeration)', async () => {
    const u = await createUser(admin, 'viewer');
    const wrong = await new Client().post('/api/v1/auth/login', { email: u.email, password: 'definitely-wrong-1' });
    const unknown = await new Client().post('/api/v1/auth/login', { email: `${uid('nobody')}@example.com`, password: 'definitely-wrong-1' });
    const e1 = expectError(wrong, 401, 'UNAUTHORIZED', { retryable: false });
    const e2 = expectError(unknown, 401, 'UNAUTHORIZED', { retryable: false });
    expect(e1.message).toBe(e2.message);
    expect(wrong.headers.getSetCookie().some((c) => c.startsWith('session='))).toBe(false);
  });

  it('422 VALIDATION_FAILED for missing fields / malformed email / password > 128 chars', async () => {
    expectValidation(await new Client().post('/api/v1/auth/login', {}), ['email', 'password']);
    expectValidation(await new Client().post('/api/v1/auth/login', { email: 'not-an-email', password: 'x' }), ['email']);
    expectValidation(await new Client().post('/api/v1/auth/login', { email: ADMIN.email, password: '' }), ['password']);
    expectValidation(
      await new Client().post('/api/v1/auth/login', { email: `${uid('long')}@example.com`, password: 'a'.repeat(129) }),
      ['password'],
    );
  });

  it('updates last_login_at of the user', async () => {
    const u = await createUser(admin, 'viewer');
    const before = await admin.get(`/api/v1/users/${u.id}`);
    expect(before.body.last_login_at).toBeNull();
    await loggedIn(u.email, u.password);
    const after = await admin.get(`/api/v1/users/${u.id}`);
    expect(typeof after.body.last_login_at).toBe('number');
  });
});

describe('GET /api/v1/auth/me', () => {
  it('200 with {id,email,display_name,role,organization_id}', async () => {
    const c = await adminClient();
    const r = await c.get('/api/v1/auth/me');
    expect(r.status).toBe(200);
    expectShape(r.body, { id: 'string', email: 'string', display_name: 'string', role: 'string', organization_id: 'string' });
    expect(r.body.email).toBe(ADMIN.email);
    expect(r.body.organization_id).toMatch(UUID_RE);
  });

  it('401 without cookie, with a forged cookie, and with a garbage cookie', async () => {
    expectError(await new Client().get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
    const c = await adminClient();
    const real = c.cookie('session')!;
    const forged = new Client();
    // flip a character in the middle of the signature part (the last base64url char may only carry padding bits)
    const pos = real.length - 10;
    const flipped = real[pos] === 'A' ? 'B' : 'A';
    forged.jar.set('session', real.slice(0, pos) + flipped + real.slice(pos + 1));
    expectError(await forged.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
    const garbage = new Client();
    garbage.jar.set('session', 'garbage');
    expectError(await garbage.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
  });

  it('a valid API token is authenticated but forbidden here (403 FORBIDDEN, not 401)', async () => {
    const admin = await adminClient();
    const p = await createProject(admin);
    const t = await issueToken(admin, p.id);
    const r = await new Client({ bearer: t.token }).get('/api/v1/auth/me');
    expectError(r, 403, 'FORBIDDEN');
  });

  it('an invalid bearer token is 401 UNAUTHORIZED', async () => {
    expectError(await new Client({ bearer: 'not-a-real-token' }).get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('204, clears cookies, and the old session cookie no longer works', async () => {
    const c = await adminClient();
    const oldSession = c.cookie('session')!;
    const r = await c.post('/api/v1/auth/logout');
    expect(r.status).toBe(204);
    expect(r.text).toBe('');
    expect(c.cookie('session')).toBeUndefined();
    expectError(await c.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
    const replay = new Client();
    replay.jar.set('session', oldSession);
    expectError(await replay.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
  });

  it('logout only ends that session; other sessions of the same user survive', async () => {
    const a = await adminClient();
    const b = await adminClient();
    expect((await a.post('/api/v1/auth/logout')).status).toBe(204);
    expect((await b.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('401 when not logged in', async () => {
    expectError(await new Client().post('/api/v1/auth/logout'), 401, 'UNAUTHORIZED');
  });

  it('a cross-site logout (Origin of another site, Origin: null, Sec-Fetch-Site: cross-site) is 403 and the session survives', async () => {
    const c = await adminClient();
    for (const headers of [{ origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
      expectError(await c.post('/api/v1/auth/logout', undefined, { headers }), 403, 'FORBIDDEN');
    }
    expect((await c.get('/api/v1/auth/me')).status).toBe(200);
  });
});

describe('PATCH /api/v1/auth/password', () => {
  let admin: Client;
  beforeAll(async () => { admin = await adminClient(); });

  it('changes the password, keeps the current session, invalidates the other sessions', async () => {
    const u = await createUser(admin, 'editor');
    const current = await loggedIn(u.email, u.password);
    const other = await loggedIn(u.email, u.password);
    const r = await current.patch('/api/v1/auth/password', { current_password: u.password, new_password: 'Brand-New-Pass-9' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: 'password_changed' });
    expect((await current.get('/api/v1/auth/me')).status).toBe(200);
    expectError(await other.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
    // old password no longer works, new one does
    expectError(await new Client().post('/api/v1/auth/login', { email: u.email, password: u.password }), 401, 'UNAUTHORIZED');
    expect((await new Client().post('/api/v1/auth/login', { email: u.email, password: 'Brand-New-Pass-9' })).status).toBe(200);
  });

  it('401 UNAUTHORIZED when current_password is wrong (password unchanged)', async () => {
    const u = await createUser(admin, 'viewer');
    const c = await loggedIn(u.email, u.password);
    const r = await c.patch('/api/v1/auth/password', { current_password: 'wrong-wrong-1', new_password: 'Another-Pass-9' });
    expectError(r, 401, 'UNAUTHORIZED');
    expect((await new Client().post('/api/v1/auth/login', { email: u.email, password: u.password })).status).toBe(200);
    // the caller's session is still valid after a failed attempt
    expect((await c.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('422 when new_password violates policy (8..128 chars)', async () => {
    const u = await createUser(admin, 'viewer');
    const c = await loggedIn(u.email, u.password);
    expectValidation(await c.patch('/api/v1/auth/password', { current_password: u.password, new_password: 'short7!' }), ['new_password']);
    expectValidation(await c.patch('/api/v1/auth/password', { current_password: u.password, new_password: 'x'.repeat(129) }), ['new_password']);
    const ok = await c.patch('/api/v1/auth/password', { current_password: u.password, new_password: 'y'.repeat(128) });
    expect(ok.status).toBe(200);
  });

  it('401 without a session; without Origin it succeeds, a cross-site Origin is 403 FORBIDDEN', async () => {
    expectError(await new Client().patch('/api/v1/auth/password', { current_password: 'a', new_password: 'bbbbbbbb' }), 401, 'UNAUTHORIZED');
    const u = await createUser(admin, 'viewer');
    const c = await loggedIn(u.email, u.password);
    const rejected = await c.patch(
      '/api/v1/auth/password',
      { current_password: u.password, new_password: 'Rejected-Pass-1' },
      { headers: { origin: 'https://evil.example' } },
    );
    expectError(rejected, 403, 'FORBIDDEN');
    expectError(await new Client().post('/api/v1/auth/login', { email: u.email, password: 'Rejected-Pass-1' }), 401, 'UNAUTHORIZED');
    const r = await c.patch('/api/v1/auth/password', { current_password: u.password, new_password: 'Changed-Pass-1' }, { csrf: false });
    expect(r.status).toBe(200);
  });
});

describe('POST /api/v1/auth/password-reset-request', () => {
  it('is not implemented (404 NOT_FOUND) — documented as [※未実装]', async () => {
    const r = await new Client().post('/api/v1/auth/password-reset-request', { email: ADMIN.email });
    expectError(r, 404, 'NOT_FOUND');
  });
});
