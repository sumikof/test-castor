// Initial setup (docs/apis/setup.md). The first, successful call is made by api/global-setup.ts.
import { describe, it, expect, inject } from 'vitest';
import { Client } from './helpers/http';
import type { Res } from './helpers/http';
import type { RawResponse } from './global-setup';
import { ADMIN, SETUP_TOKEN } from './helpers/env';
import { expectError, expectShape, UUID_RE } from './helpers/shape';

function asRes(raw: RawResponse): Res {
  return { status: raw.status, headers: new Headers({ 'content-type': raw.contentType }), text: raw.text, body: raw.body };
}

describe('POST /api/v1/setup', () => {
  // C3-01 / ADR-0012: sent by api/global-setup.ts on the fresh instance, before the successful setup.
  it('before setup, a request without X-Setup-Token is refused with 403 FORBIDDEN', (ctx) => {
    const refusals = inject('setupRefusals');
    // Skip only for a target without the secret, or one that was set up before the run (then even the
    // first, token-less request is answered 409). A 201 here means setup was taken over: fail.
    if (refusals === null || refusals.missing.status === 409) {
      ctx.skip();
      return;
    }
    expectError(asRes(refusals.missing), 403, 'FORBIDDEN', { retryable: false, details: false });
  });

  it('before setup, a request with a wrong X-Setup-Token is refused with 403 FORBIDDEN', (ctx) => {
    const refusals = inject('setupRefusals');
    if (refusals === null || refusals.missing.status === 409) {
      ctx.skip();
      return;
    }
    expectError(asRes(refusals.wrong), 403, 'FORBIDDEN', { retryable: false, details: false });
  });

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

  it('after setup, the right X-Setup-Token does not reopen it (409 SETUP_ALREADY_COMPLETE)', async (ctx) => {
    if (SETUP_TOKEN === undefined) {
      ctx.skip();
      return;
    }
    const c = new Client();
    const r = await c.post(
      '/api/v1/setup',
      {
        organization_name: 'Token Org',
        admin_email: 'token-admin@example.com',
        admin_password: 'token-password-1',
        admin_display_name: 'Token',
      },
      { headers: { 'x-setup-token': SETUP_TOKEN } },
    );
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
