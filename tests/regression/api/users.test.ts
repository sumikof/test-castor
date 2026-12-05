// Users API (docs/apis/users.md). All endpoints are admin-only, session-only.
// NOTE: this is the ONLY file allowed to create additional admin users (last-admin guard).
import { describe, it, expect, beforeAll } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { ADMIN } from './helpers/env';
import { expectError, expectShape, expectValidation, USER_SHAPE, UUID_RE } from './helpers/shape';
import { createUser, createProject, issueToken, loggedIn, uid, PASSWORD } from './helpers/fixtures';

describe('users API', () => {
  let admin: Client;
  let adminId: string;
  beforeAll(async () => {
    admin = await adminClient();
    adminId = (await admin.get('/api/v1/auth/me')).body.id;
  });

  it('GET /users → {items:[user]} with full user shape (incl. last_login_at)', async () => {
    const r = await admin.get('/api/v1/users');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(['items']);
    expect(r.body.items.length).toBeGreaterThanOrEqual(1);
    for (const u of r.body.items) expectShape(u, USER_SHAPE, 'user');
    const me = r.body.items.find((u: any) => u.email === ADMIN.email);
    expect(me.role).toBe('admin');
    expect(typeof me.last_login_at).toBe('number');
  });

  it('POST /users → 201 user (last_login_at null, no password fields)', async () => {
    const email = `${uid('new')}@example.com`;
    const r = await admin.post('/api/v1/users', { email, password: PASSWORD, display_name: 'New Person', role: 'editor' });
    expect(r.status).toBe(201);
    expectShape(r.body, USER_SHAPE);
    expect(r.body.id).toMatch(UUID_RE);
    expect(r.body.email).toBe(email);
    expect(r.body.display_name).toBe('New Person');
    expect(r.body.role).toBe('editor');
    expect(r.body.last_login_at).toBeNull();
    // the created user can log in with that password
    expect((await new Client().post('/api/v1/auth/login', { email, password: PASSWORD })).status).toBe(200);
  });

  it('POST /users with each role', async () => {
    for (const role of ['viewer', 'editor'] as const) {
      const u = await createUser(admin, role);
      expect(u.role).toBe(role);
      const me = await (await loggedIn(u.email, u.password)).get('/api/v1/auth/me');
      expect(me.body.role).toBe(role);
    }
  });

  it('POST /users duplicate email → 422 VALIDATION_FAILED (details path email)', async () => {
    const u = await createUser(admin, 'viewer');
    const r = await admin.post('/api/v1/users', { email: u.email, password: PASSWORD, display_name: 'dup', role: 'viewer' });
    expectValidation(r, ['email']);
  });

  it('POST /users validation: role, email, password length (8..128), display_name (1..100)', async () => {
    const base = () => ({ email: `${uid('v')}@example.com`, password: PASSWORD, display_name: 'x', role: 'viewer' });
    expectValidation(await admin.post('/api/v1/users', { ...base(), role: 'superuser' }), ['role']);
    expectValidation(await admin.post('/api/v1/users', { ...base(), email: 'nope' }), ['email']);
    expectValidation(await admin.post('/api/v1/users', { ...base(), password: '1234567' }), ['password']);
    expectValidation(await admin.post('/api/v1/users', { ...base(), password: 'p'.repeat(129) }), ['password']);
    expectValidation(await admin.post('/api/v1/users', { ...base(), display_name: '' }), ['display_name']);
    expectValidation(await admin.post('/api/v1/users', { ...base(), display_name: 'd'.repeat(101) }), ['display_name']);
    expectValidation(await admin.post('/api/v1/users', {}), ['email', 'password', 'display_name', 'role']);
    // boundaries accepted
    const okPw = await admin.post('/api/v1/users', { ...base(), password: 'p'.repeat(128), display_name: 'd'.repeat(100) });
    expect(okPw.status).toBe(201);
    const okMin = await admin.post('/api/v1/users', { ...base(), password: '12345678' });
    expect(okMin.status).toBe(201);
  });

  it('unknown fields are ignored (strip), not rejected', async () => {
    const r = await admin.post('/api/v1/users', { email: `${uid('s')}@example.com`, password: PASSWORD, display_name: 'S', role: 'viewer', is_god: true });
    expect(r.status).toBe(201);
    expectShape(r.body, USER_SHAPE);
  });

  it('GET /users/:id → 200; unknown id → 404 NOT_FOUND', async () => {
    const u = await createUser(admin, 'viewer');
    const r = await admin.get(`/api/v1/users/${u.id}`);
    expect(r.status).toBe(200);
    expectShape(r.body, USER_SHAPE);
    expect(r.body.email).toBe(u.email);
    expectError(await admin.get('/api/v1/users/00000000-0000-0000-0000-000000000000'), 404, 'NOT_FOUND');
  });

  it('PATCH display_name only → 200, target sessions survive', async () => {
    const u = await createUser(admin, 'editor');
    const uc = await loggedIn(u.email, u.password);
    const r = await admin.patch(`/api/v1/users/${u.id}`, { display_name: 'Renamed' });
    expect(r.status).toBe(200);
    expectShape(r.body, USER_SHAPE);
    expect(r.body.display_name).toBe('Renamed');
    expect(r.body.role).toBe('editor');
    expect((await uc.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('PATCH role change → 200 and ALL sessions of the target are invalidated; new role applies on next login', async () => {
    const u = await createUser(admin, 'viewer');
    const uc = await loggedIn(u.email, u.password);
    const r = await admin.patch(`/api/v1/users/${u.id}`, { role: 'editor', display_name: 'Promoted' });
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('editor');
    expect(r.body.display_name).toBe('Promoted');
    expectError(await uc.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
    const again = await loggedIn(u.email, u.password);
    expect((await again.get('/api/v1/auth/me')).body.role).toBe('editor');
  });

  it('PATCH with the same role does not invalidate sessions', async () => {
    const u = await createUser(admin, 'viewer');
    const uc = await loggedIn(u.email, u.password);
    expect((await admin.patch(`/api/v1/users/${u.id}`, { role: 'viewer' })).status).toBe(200);
    expect((await uc.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('PATCH validation + 404', async () => {
    const u = await createUser(admin, 'viewer');
    expectValidation(await admin.patch(`/api/v1/users/${u.id}`, { role: 'root' }), ['role']);
    expectValidation(await admin.patch(`/api/v1/users/${u.id}`, { display_name: '' }), ['display_name']);
    expectError(await admin.patch('/api/v1/users/00000000-0000-0000-0000-000000000000', { display_name: 'x' }), 404, 'NOT_FOUND');
  });

  it('last-admin guard: demoting the only admin → 422 VALIDATION_FAILED (self or other)', async () => {
    // create a second admin, then demote it again: allowed while 2 admins exist
    const second = await createUser(admin, 'admin');
    const demote = await admin.patch(`/api/v1/users/${second.id}`, { role: 'editor' });
    expect(demote.status).toBe(200);
    expect(demote.body.role).toBe('editor');

    // now the bootstrap admin is the only admin → cannot demote itself
    const self = await admin.patch(`/api/v1/users/${adminId}`, { role: 'editor' });
    expectError(self, 422, 'VALIDATION_FAILED', { retryable: false });
    expect((await admin.get('/api/v1/auth/me')).body.role).toBe('admin');

    // re-promote the second user; with 2 admins a SELF-demotion is allowed …
    expect((await admin.patch(`/api/v1/users/${second.id}`, { role: 'admin' })).status).toBe(200);
    const second2 = await loggedIn(second.email, second.password);
    const selfDemote = await second2.patch(`/api/v1/users/${second.id}`, { role: 'viewer' });
    expect(selfDemote.status).toBe(200);
    const blocked = await admin.patch(`/api/v1/users/${adminId}`, { role: 'viewer' });
    expectError(blocked, 422, 'VALIDATION_FAILED');
  });

  it('POST /users/:id/reset-password → 200 {message:"password_reset"}; target sessions invalidated', async () => {
    const u = await createUser(admin, 'editor');
    const uc = await loggedIn(u.email, u.password);
    const r = await admin.post(`/api/v1/users/${u.id}/reset-password`, { new_password: 'Reset-Pass-777' });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ message: 'password_reset' });
    expectError(await uc.get('/api/v1/auth/me'), 401, 'UNAUTHORIZED');
    expectError(await new Client().post('/api/v1/auth/login', { email: u.email, password: u.password }), 401, 'UNAUTHORIZED');
    expect((await new Client().post('/api/v1/auth/login', { email: u.email, password: 'Reset-Pass-777' })).status).toBe(200);
  });

  it('reset-password validation (8..128) and 404', async () => {
    const u = await createUser(admin, 'viewer');
    expectValidation(await admin.post(`/api/v1/users/${u.id}/reset-password`, { new_password: 'short' }), ['new_password']);
    expectValidation(await admin.post(`/api/v1/users/${u.id}/reset-password`, { new_password: 'z'.repeat(129) }), ['new_password']);
    expectValidation(await admin.post(`/api/v1/users/${u.id}/reset-password`, {}), ['new_password']);
    expectError(
      await admin.post('/api/v1/users/00000000-0000-0000-0000-000000000000/reset-password', { new_password: 'Valid-Pass-1' }),
      404, 'NOT_FOUND',
    );
  });

  it('non-admin roles get 403 FORBIDDEN on every users endpoint', async () => {
    for (const role of ['editor', 'viewer'] as const) {
      const u = await createUser(admin, role);
      const c = await loggedIn(u.email, u.password);
      expectError(await c.get('/api/v1/users'), 403, 'FORBIDDEN');
      expectError(await c.get(`/api/v1/users/${u.id}`), 403, 'FORBIDDEN');
      expectError(await c.post('/api/v1/users', { email: `${uid()}@example.com`, password: PASSWORD, display_name: 'x', role: 'admin' }), 403, 'FORBIDDEN');
      expectError(await c.patch(`/api/v1/users/${u.id}`, { role: 'admin' }), 403, 'FORBIDDEN');
      expectError(await c.post(`/api/v1/users/${u.id}/reset-password`, { new_password: 'Whatever-1' }), 403, 'FORBIDDEN');
    }
  });

  it('unauthenticated → 401; API token → 403', async () => {
    expectError(await new Client().get('/api/v1/users'), 401, 'UNAUTHORIZED');
    const p = await createProject(admin);
    const t = await issueToken(admin, p.id);
    expectError(await new Client({ bearer: t.token }).get('/api/v1/users'), 403, 'FORBIDDEN');
  });
});
