// Login brute-force protection (D-14): 5 failures / 15 min per (email, client IP).
// Uses a DEDICATED user so no other test can trip (or be tripped by) the limiter.
import { describe, it, expect } from 'vitest';
import { Client, adminClient } from './helpers/http';
import { expectError } from './helpers/shape';
import { createUser, loggedIn } from './helpers/fixtures';

describe('login rate limit', () => {
  it('after 5 failed attempts the 6th attempt is 429 RATE_LIMITED (even with the right password), other accounts unaffected', async () => {
    const admin = await adminClient();
    const victim = await createUser(admin, 'viewer');
    const bystander = await createUser(admin, 'viewer');

    for (let i = 0; i < 5; i++) {
      const r = await new Client().post('/api/v1/auth/login', { email: victim.email, password: `wrong-password-${i}` });
      expectError(r, 401, 'UNAUTHORIZED');
    }
    const blocked = await new Client().post('/api/v1/auth/login', { email: victim.email, password: 'wrong-password-x' });
    expectError(blocked, 429, 'RATE_LIMITED', { retryable: true });
    const retryAfter = Number(blocked.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);

    const correct = await new Client().post('/api/v1/auth/login', { email: victim.email, password: victim.password });
    expectError(correct, 429, 'RATE_LIMITED');
    expect(correct.headers.getSetCookie().some((c) => c.startsWith('session='))).toBe(false);

    // limiter is per account: another user logs in fine
    expect((await new Client().post('/api/v1/auth/login', { email: bystander.email, password: bystander.password })).status).toBe(200);
  });

  it('successful logins do not count towards the limit', async () => {
    const admin = await adminClient();
    const u = await createUser(admin, 'viewer');
    for (let i = 0; i < 4; i++) {
      expectError(await new Client().post('/api/v1/auth/login', { email: u.email, password: 'nope-nope-1' }), 401, 'UNAUTHORIZED');
    }
    for (let i = 0; i < 3; i++) {
      expect((await new Client().post('/api/v1/auth/login', { email: u.email, password: u.password })).status).toBe(200);
    }
  });
});

// Current-password verification on password change: 5 failures / 15 min per user (B-20, SC-07, AC-182).
describe('password change rate limit', () => {
  it('after 5 wrong current passwords the 6th attempt is 429 (even with the right one); the password is unchanged', async () => {
    const admin = await adminClient();
    const u = await createUser(admin, 'viewer');
    const c = await loggedIn(u.email, u.password);
    for (let i = 0; i < 5; i++) {
      const r = await c.patch('/api/v1/auth/password', { current_password: `wrong-current-${i}`, new_password: 'Never-Applied-1' });
      expectError(r, 401, 'UNAUTHORIZED');
    }
    const blocked = await c.patch('/api/v1/auth/password', { current_password: u.password, new_password: 'Never-Applied-1' });
    expectError(blocked, 429, 'RATE_LIMITED', { retryable: true });
    const retryAfter = Number(blocked.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    expect((await new Client().post('/api/v1/auth/login', { email: u.email, password: u.password })).status).toBe(200);
  });

  it('successful password changes do not count towards the limit', async () => {
    const admin = await adminClient();
    const u = await createUser(admin, 'viewer');
    const c = await loggedIn(u.email, u.password);
    for (let i = 0; i < 4; i++) {
      expectError(await c.patch('/api/v1/auth/password', { current_password: 'nope-nope-1', new_password: 'Never-Applied-1' }), 401, 'UNAUTHORIZED');
    }
    let current = u.password;
    for (let i = 0; i < 2; i++) {
      const next = `Changed-Pass-${i}x`;
      expect((await c.patch('/api/v1/auth/password', { current_password: current, new_password: next })).status).toBe(200);
      current = next;
    }
  });
});
