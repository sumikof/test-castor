// Initial setup (docs/apis/setup.md). The first, successful call is made by api/global-setup.ts.
import { describe, it, expect, inject } from 'vitest';
import { Client } from './helpers/http';
import { ADMIN } from './helpers/env';
import { expectError, expectShape, UUID_RE } from './helpers/shape';

describe('POST /api/v1/setup', () => {
  it('first setup returned 201 with organization + admin user (no secrets)', (ctx) => {
    const res = inject('setupResponse');
    if (res.status === 409) {
      ctx.skip(); // target was not fresh; nothing to assert about the first call
      return;
    }
    expect(res.status).toBe(201);
    const body = res.body as any;
    expect(Object.keys(body).sort()).toEqual(['organization', 'user']);
    expectShape(body.organization, { id: 'string', name: 'string', created_at: 'integer' }, 'organization');
    expectShape(body.user, { id: 'string', email: 'string', display_name: 'string', role: 'string', created_at: 'integer' }, 'user');
    expect(body.organization.id).toMatch(UUID_RE);
    expect(body.user.id).toMatch(UUID_RE);
    expect(body.organization.name).toBe(ADMIN.organizationName);
    expect(body.user.email).toBe(ADMIN.email);
    expect(body.user.display_name).toBe(ADMIN.displayName);
    expect(body.user.role).toBe('admin');
  });

  it('second setup is rejected with 409 SETUP_ALREADY_COMPLETE (one-shot)', async () => {
    const c = new Client();
    const r = await c.post('/api/v1/setup', {
      organization_name: 'Another Org',
      admin_email: 'another-admin@example.com',
      admin_password: 'another-password-1',
      admin_display_name: 'Another',
    });
    expectError(r, 409, 'SETUP_ALREADY_COMPLETE', { retryable: false });
  });

  it('the rejected second setup did not create the other admin', async () => {
    const c = new Client();
    const r = await c.post('/api/v1/auth/login', { email: 'another-admin@example.com', password: 'another-password-1' });
    expectError(r, 401, 'UNAUTHORIZED');
  });

  it('bootstrap admin can log in', async () => {
    const c = new Client();
    const r = await c.post('/api/v1/auth/login', { email: ADMIN.email, password: ADMIN.password });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('admin');
  });
});
