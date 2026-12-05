// Sessions, login, own password change, the session middleware and the API/page guards on a real D1.
// The rate-limiter Durable Object runs as its real class over an in-memory DurableObjectState.
import { apiTokens, sessions, users } from '@schema';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { CloudContext } from 'void';
import { db, eq } from 'void/db';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import apiErrors from '../../middleware/02.api-errors';
import sessionMiddleware from '../../middleware/04.session';
import { requireApiActor, requirePageProject, requirePageUser, resolveProject } from '../../src/server/auth/guards';
import { changeOwnPassword, login, pseudonymizeEmail } from '../../src/server/auth/login';
import { hashPassword, parsePhc } from '../../src/server/auth/password';
import { createSession, resolveSession } from '../../src/server/auth/sessions';
import { resetClock, setClock } from '../../src/server/clock';
import { issueToken } from '../../src/server/tokens';
import { insertOrganization, insertProject } from './fixtures';

vi.mock('void/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('void/db')>();
  const { currentTestDatabase: current } = await import('./current');
  return {
    ...actual,
    // Request-scoped D1 sessions only exist inside Void; the primary/replica choice is not testable here.
    setSession: () => undefined,
    get db() {
      return current().db;
    },
  };
});

vi.mock('../../src/server/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/server/config')>();
  const { TEST_CONFIG } = await import('./test-config');
  return {
    ...actual,
    getConfig: () => TEST_CONFIG,
    getSigningKeys: () =>
      actual.parseSigningKeys(signing.missing ? undefined : '{"k1":"test-signing-secret-0123456789abcdef"}', undefined),
  };
});

const limiter = vi.hoisted(() => ({ unavailable: false }));
const signing = vi.hoisted(() => ({ missing: false }));

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    constructor(ctx: unknown) {
      this.ctx = ctx;
    }
  },
}));
vi.mock('void/durable', () => ({ defineDurableObject: (definition: unknown) => definition }));
vi.mock('../../durable-objects/rate-limiter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../durable-objects/rate-limiter')>();
  const objects = new Map<string, InstanceType<typeof actual.RateLimiterObject>>();
  const memoryState = () => {
    const data = new Map<string, unknown>();
    return {
      storage: {
        get: async (key: string) => structuredClone(data.get(key)),
        put: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
        setAlarm: async () => undefined,
        deleteAll: async () => data.clear(),
        deleteAlarm: async () => undefined,
      },
    };
  };
  // A Durable Object runs one call at a time (its input gate holds other calls while it awaits its own
  // storage). Chaining every call on a per-object promise reproduces that for the in-memory stand-in.
  const serialized = (object: InstanceType<typeof actual.RateLimiterObject>) => {
    let queue: Promise<unknown> = Promise.resolve();
    return new Proxy(object, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') {
          return value;
        }
        return (...args: Array<unknown>) => {
          const result = queue.then(() => (value as (...a: Array<unknown>) => unknown).apply(target, args));
          queue = result.catch(() => undefined);
          return result;
        };
      },
    });
  };
  return {
    ...actual,
    default: {
      get(key: string) {
        if (limiter.unavailable) {
          throw new Error('Durable Object unreachable');
        }
        let object = objects.get(key);
        if (!object) {
          object = serialized(new actual.RateLimiterObject(memoryState() as never, {} as never));
          objects.set(key, object);
        }
        return object;
      },
    },
  };
});

const PASSWORD = 'correct-password-1';
let orgId: string;
let passwordHash: string;

beforeAll(async () => {
  orgId = await insertOrganization();
  passwordHash = await hashPassword(PASSWORD, 1000);
});

afterEach(() => {
  resetClock();
  limiter.unavailable = false;
  signing.missing = false;
  vi.restoreAllMocks();
});

async function insertUser(role: 'admin' | 'editor' | 'viewer' = 'viewer', hash: string | null = passwordHash) {
  const id = crypto.randomUUID();
  const email = `${id}@example.com`;
  await db.insert(users).values({
    id,
    organizationId: orgId,
    email,
    passwordHash: hash,
    displayName: `User ${id}`,
    role,
    createdAt: 1,
    updatedAt: 1,
  });
  return { id, email };
}

async function sessionCount(userId: string) {
  return (await db.select().from(sessions).where(eq(sessions.userId, userId))).length;
}

function sessionIdOf(cookieValue: string) {
  return cookieValue.split('.')[1]!;
}

describe('sessions', () => {
  it('createSession stores the raw id with expiry now+TTL and returns k1.<id>.<sig>', async () => {
    setClock(() => 1000);
    const { id } = await insertUser();
    const cookie = await createSession(id);
    expect(cookie).toMatch(/^k1\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/);
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, sessionIdOf(cookie)));
    expect(row).toMatchObject({ userId: id, createdAt: 1000, expiresAt: 61_000 });
  });

  it('resolveSession: valid → user without secrets; expired → deleted; forged/unknown → invalid', async () => {
    const { id, email } = await insertUser('editor');
    setClock(() => 1000);
    const cookie = await createSession(id);
    const resolved = await resolveSession(cookie);
    expect(resolved).toEqual({
      status: 'authenticated',
      user: {
        id,
        organizationId: orgId,
        email,
        displayName: `User ${id}`,
        role: 'editor',
        sessionId: sessionIdOf(cookie),
      },
    });
    // Forge by changing the first signature character: it always changes the decoded HMAC bytes
    // (the last characters carry base64 padding bits, and may already be the replacement value).
    const sigStart = cookie.lastIndexOf('.') + 1;
    const forged = `${cookie.slice(0, sigStart)}${cookie[sigStart] === 'A' ? 'B' : 'A'}${cookie.slice(sigStart + 1)}`;
    expect(forged).not.toBe(cookie);
    expect(await resolveSession(forged)).toEqual({ status: 'invalid' });
    expect(await resolveSession('k1.unknown-session.sig')).toEqual({ status: 'invalid' });
    setClock(() => 61_000);
    expect(await resolveSession(cookie)).toEqual({ status: 'expired' });
    expect(await sessionCount(id)).toBe(0);
    expect(await resolveSession(cookie)).toEqual({ status: 'invalid' });
  });
});

describe('login', () => {
  it('success: new session per login, last_login_at set, user fields returned', async () => {
    setClock(() => 5000);
    const { id, email } = await insertUser('admin');
    const first = await login({ email, password: PASSWORD, ip: '10.0.0.1' });
    const second = await login({ email, password: PASSWORD, ip: '10.0.0.1' });
    if (!first.ok || !second.ok) {
      throw new Error('expected both logins to succeed');
    }
    expect(first.user).toEqual({ id, organizationId: orgId, email, displayName: `User ${id}`, role: 'admin' });
    expect(first.cookieValue).not.toBe(second.cookieValue);
    expect(await sessionCount(id)).toBe(2);
    const [row] = await db.select().from(users).where(eq(users.id, id));
    expect(row?.lastLoginAt).toBe(5000);
    expect(row?.updatedAt).toBe(1);
  });

  it('rehashes an outdated hash with the configured iterations, never downwards', async () => {
    const weak = await insertUser('viewer', await hashPassword(PASSWORD, 500));
    expect((await login({ email: weak.email, password: PASSWORD, ip: 'a' })).ok).toBe(true);
    const [rehashed] = await db.select().from(users).where(eq(users.id, weak.id));
    expect(parsePhc(rehashed!.passwordHash!)?.iterations).toBe(1000);

    const strongHash = await hashPassword(PASSWORD, 1500);
    const strong = await insertUser('viewer', strongHash);
    expect((await login({ email: strong.email, password: PASSWORD, ip: 'a' })).ok).toBe(true);
    const [kept] = await db.select().from(users).where(eq(users.id, strong.id));
    expect(kept?.passwordHash).toBe(strongHash);
  });

  it('a hash above the Workers PBKDF2 ceiling is an ordinary failure, logged for a password reset (ADR-0013)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // A well-formed legacy hash with 600,000 iterations (the old default): only the count matters.
    const legacyHash = (await hashPassword(PASSWORD, 1000)).replace('$i=1000$', '$i=600000$');
    const legacy = await insertUser('admin', legacyHash);
    expect(await login({ email: legacy.email, password: PASSWORD, ip: 'c' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await sessionCount(legacy.id)).toBe(0);
    expect(JSON.parse(String(warn.mock.calls.at(-1)?.[0]))).toMatchObject({
      msg: 'auth_failure',
      user_id: legacy.id,
      password_hash_unsupported: true,
    });
  });

  it('wrong password, unknown email and users without a password are the same failure, logged as auth_failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { email } = await insertUser();
    const noPassword = await insertUser('viewer', null);
    expect(await login({ email, password: 'wrong', ip: 'b' })).toEqual({ ok: false, reason: 'invalid' });
    expect(await login({ email: 'nobody@example.com', password: PASSWORD, ip: 'b' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await login({ email: noPassword.email, password: PASSWORD, ip: 'b' })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(warn).toHaveBeenCalledTimes(3);
    expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toMatchObject({
      level: 'warn',
      msg: 'auth_failure',
      email_hash: await pseudonymizeEmail(email),
      ip_prefix: 'invalid', // 'b' is not an address
    });
  });

  it('pseudonymizeEmail matches the investigation snippet in docs/operations.md §7.1 (same key, same email)', async () => {
    // node crypto: HMAC(HMAC(secret, 'tms:log-email-pseudonym:v1') as hex, email) → first 16 hex.
    expect(await pseudonymizeEmail('alice@example.com')).toBe('f9c7b5d48cebb0bc');
    expect(await pseudonymizeEmail(' Alice@Example.COM ')).toBe('f9c7b5d48cebb0bc');
  });

  // C3-04: no raw email (or a password typed into the email field) and no full address in the log.
  it('auth_failure carries a stable email pseudonym and a coarsened address, never the raw values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { email } = await insertUser();
    await login({ email, password: 'wrong-1', ip: '203.0.113.77' });
    await login({ email: ` ${email.toUpperCase()} `, password: 'wrong-2', ip: '2001:db8:abcd:12::1' });
    await login({ email: 'MyS3cretPassw0rd', password: 'x', ip: '198.51.100.9' });
    const lines = warn.mock.calls.map((call) => String(call[0]));
    const [first, second, third] = lines.map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(first).toMatchObject({ msg: 'auth_failure', ip_prefix: '203.0.113.0/24' });
    expect(second).toMatchObject({ msg: 'auth_failure', ip_prefix: '2001:db8:abcd::/48' });
    expect(third).toMatchObject({ msg: 'auth_failure', ip_prefix: '198.51.100.0/24' });
    expect(first?.email_hash).toMatch(/^[0-9a-f]{16}$/);
    expect(second?.email_hash).toBe(first?.email_hash); // same account, correlatable
    expect(third?.email_hash).not.toBe(first?.email_hash);
    for (const line of lines) {
      expect(line).not.toContain(email);
      expect(line).not.toContain(email.split('@')[0]);
      expect(line).not.toContain('MyS3cretPassw0rd');
      expect(line).not.toContain('203.0.113.77');
      expect(line).not.toContain('2001:db8:abcd:12::1');
      expect(line).not.toMatch(/"(email|ip)":/);
    }
  });

  it('5 failures per (email, ip) block the 6th attempt, even with the right password; successes do not count', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { email } = await insertUser();
    for (let i = 0; i < 3; i++) {
      expect((await login({ email, password: PASSWORD, ip: 'c' })).ok).toBe(true);
    }
    for (let i = 0; i < 5; i++) {
      expect(await login({ email, password: 'wrong', ip: 'c' })).toEqual({ ok: false, reason: 'invalid' });
    }
    const blocked = await login({ email, password: PASSWORD, ip: 'c' });
    expect(blocked).toEqual({ ok: false, reason: 'rate_limited', retryAfterSec: 900 });
    expect((await login({ email, password: PASSWORD, ip: 'other-ip' })).ok).toBe(true);
  });

  it('a parallel burst cannot exceed the limit: at most 5 of 40 passwords are evaluated (SEC-02)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { email } = await insertUser();
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => login({ email, password: `wrong-${i}`, ip: 'burst' })),
    );
    expect(results.filter((r) => !r.ok && r.reason === 'invalid')).toHaveLength(5);
    expect(results.filter((r) => !r.ok && r.reason === 'rate_limited')).toHaveLength(35);
    expect(warn).toHaveBeenCalledTimes(5);
    expect(await login({ email, password: PASSWORD, ip: 'burst' })).toMatchObject({ reason: 'rate_limited' });
  });

  it('a parallel burst of correct passwords is not limited (each success gives its slot back)', async () => {
    const { email } = await insertUser();
    const results = await Promise.all(
      Array.from({ length: 4 }, () => login({ email, password: PASSWORD, ip: 'good-burst' })),
    );
    expect(results.every((r) => r.ok)).toBe(true);
    for (let i = 0; i < 10; i++) {
      expect((await login({ email, password: PASSWORD, ip: 'good-burst' })).ok).toBe(true);
    }
  });

  it('a per-account ceiling of 20 failures per window applies across IP addresses (SEC-04)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { email } = await insertUser();
    const bystander = await insertUser();
    for (let ip = 0; ip < 5; ip++) {
      for (let i = 0; i < 4; i++) {
        expect(await login({ email, password: 'wrong', ip: `rot-${ip}` })).toEqual({ ok: false, reason: 'invalid' });
      }
      // Successes in between neither count nor reset (legacy: only failures count); after the 20th
      // failure even the right password is refused.
      expect((await login({ email, password: PASSWORD, ip: `rot-${ip}` })).ok).toBe(ip < 4);
    }
    expect(await login({ email, password: 'wrong', ip: 'fresh-ip' })).toEqual({
      ok: false,
      reason: 'rate_limited',
      retryAfterSec: 900,
    });
    expect(await login({ email, password: PASSWORD, ip: 'fresh-ip' })).toMatchObject({ reason: 'rate_limited' });
    expect((await login({ email: bystander.email, password: PASSWORD, ip: 'fresh-ip' })).ok).toBe(true);
  });

  it('a request refused by one limiter is not counted by the other', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { email } = await insertUser();
    for (let i = 0; i < 5; i++) {
      await login({ email, password: 'wrong', ip: 'single' });
    }
    // 30 refusals from the blocked (email, ip) pair must not use up the account ceiling.
    for (let i = 0; i < 30; i++) {
      expect(await login({ email, password: 'wrong', ip: 'single' })).toMatchObject({ reason: 'rate_limited' });
    }
    expect((await login({ email, password: PASSWORD, ip: 'other' })).ok).toBe(true);
  });

  it('fails open (and logs) when the rate limiter is unreachable', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    limiter.unavailable = true;
    const { email } = await insertUser();
    expect(await login({ email, password: 'wrong', ip: 'd' })).toEqual({ ok: false, reason: 'invalid' });
    expect((await login({ email, password: PASSWORD, ip: 'd' })).ok).toBe(true);
    const logged = error.mock.calls.map((call): unknown => JSON.parse(String(call[0])));
    expect(logged[0]).toMatchObject({
      level: 'error',
      msg: 'rate_limiter_unavailable',
      limit: 'login',
      operation: 'hit',
    });
    expect(JSON.stringify(logged)).not.toContain(email);
  });
});

describe('changeOwnPassword', () => {
  it('stores the new hash and ends the other sessions only', async () => {
    const { id, email } = await insertUser();
    const current = await createSession(id);
    await createSession(id);
    const resolved = await resolveSession(current);
    if (resolved.status !== 'authenticated') {
      throw new Error('expected a session');
    }
    expect(await changeOwnPassword(resolved.user, PASSWORD, 'new-password-1')).toBe('changed');
    const remaining = await db.select().from(sessions).where(eq(sessions.userId, id));
    expect(remaining.map((s) => s.id)).toEqual([resolved.user.sessionId]);
    expect((await login({ email, password: 'new-password-1', ip: 'e' })).ok).toBe(true);
  });

  it('5 wrong current passwords block the 6th attempt per user (B-20); the password stays', async () => {
    const { id, email } = await insertUser();
    const resolved = await resolveSession(await createSession(id));
    if (resolved.status !== 'authenticated') {
      throw new Error('expected a session');
    }
    for (let i = 0; i < 5; i++) {
      expect(await changeOwnPassword(resolved.user, 'wrong', 'new-password-1')).toBe('invalid_current_password');
    }
    expect(await changeOwnPassword(resolved.user, PASSWORD, 'new-password-1')).toEqual({ rateLimitedFor: 900 });
    expect((await login({ email, password: PASSWORD, ip: 'f' })).ok).toBe(true);
  });

  it('a parallel burst of wrong current passwords evaluates at most 5 (SEC-02)', async () => {
    const { id } = await insertUser();
    const resolved = await resolveSession(await createSession(id));
    if (resolved.status !== 'authenticated') {
      throw new Error('expected a session');
    }
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => changeOwnPassword(resolved.user, `wrong-${i}`, 'new-password-1')),
    );
    expect(results.filter((r) => r === 'invalid_current_password')).toHaveLength(5);
    expect(results.filter((r) => typeof r === 'object')).toHaveLength(35);
  });

  it('successful changes give their slot back', async () => {
    const { id } = await insertUser();
    const resolved = await resolveSession(await createSession(id));
    if (resolved.status !== 'authenticated') {
      throw new Error('expected a session');
    }
    for (let i = 0; i < 4; i++) {
      expect(await changeOwnPassword(resolved.user, 'wrong', 'x-password-1')).toBe('invalid_current_password');
    }
    let current = PASSWORD;
    for (let i = 0; i < 3; i++) {
      const next = `changed-password-${i}`;
      expect(await changeOwnPassword(resolved.user, current, next)).toBe('changed');
      current = next;
    }
  });
});

/** Void hands route handlers a CloudContext: a Hono Context with Void's typed variables. */
function cloud(c: Context): CloudContext {
  return c as unknown as CloudContext;
}

function guardedApp() {
  const app = new Hono();
  app.use(apiErrors, sessionMiddleware);
  app.get('/api/v1/session-only', async (c) => {
    const { user } = await requireApiActor(cloud(c), { auth: ['session'], role: 'editor' });
    return c.json({ id: user.id, shared: cloud(c).get('shared') });
  });
  app.get('/api/v1/projects/:pid/either', async (c) => {
    const actor = await requireApiActor(cloud(c), { auth: ['session', 'token'], role: 'viewer' });
    const project = await resolveProject(actor, c.req.param('pid'));
    return c.json({ kind: actor.kind, project: project.id });
  });
  app.get('/api/v1/health', (c) => c.json({ status: 'ok' }));
  app.all('/admin', async (c) => {
    const user = requirePageUser(cloud(c), 'user.manage');
    return c.text(user.id);
  });
  app.get('/projects/:pid', async (c) => {
    const project = await requirePageProject(requirePageUser(cloud(c)), c.req.param('pid'));
    return c.text(project.id);
  });
  app.onError((error) => {
    if (error instanceof HTTPException) {
      return error.getResponse();
    }
    throw error;
  });
  return app;
}

async function call(
  path: string,
  init: { cookie?: string; bearer?: string; authorization?: string; method?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (init.authorization !== undefined) {
    headers.authorization = init.authorization;
  }
  if (init.cookie !== undefined) {
    headers.cookie = `session=${init.cookie}`;
  }
  if (init.bearer !== undefined) {
    headers.authorization = `bearer ${init.bearer}`;
  }
  const res = await guardedApp().request(`http://tms.test${path}`, { method: init.method ?? 'GET', headers });
  const text = await res.text();
  return {
    status: res.status,
    location: res.headers.get('location'),
    body: text.startsWith('{') ? JSON.parse(text) : text,
  };
}

describe('04.session + guards', () => {
  it('session API guard: 401 without/with a bad cookie, "session expired" for an expired row, 403 for a low role', async () => {
    const viewer = await insertUser('viewer');
    expect((await call('/api/v1/session-only')).body.error).toMatchObject({
      code: 'UNAUTHORIZED',
      message: 'authentication required',
    });
    expect((await call('/api/v1/session-only', { cookie: 'garbage' })).status).toBe(401);
    setClock(() => 1000);
    const expiring = await createSession(viewer.id);
    setClock(() => 70_000);
    expect((await call('/api/v1/session-only', { cookie: expiring })).body.error.message).toBe('session expired');
    resetClock();
    const forbidden = await call('/api/v1/session-only', { cookie: await createSession(viewer.id) });
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error).toMatchObject({ code: 'FORBIDDEN', message: 'insufficient role' });
  });

  it('shares only whitelisted user fields with pages', async () => {
    const editor = await insertUser('editor');
    const res = await call('/api/v1/session-only', { cookie: await createSession(editor.id) });
    expect(res.status).toBe(200);
    expect(res.body.shared).toEqual({
      currentUser: {
        id: editor.id,
        displayName: `User ${editor.id}`,
        email: editor.email,
        role: 'editor',
        organizationId: orgId,
      },
    });
  });

  it('bearer tokens: own project only (403 CROSS_TENANT otherwise), revoked → 401, session-only route → 403, cookies ignored', async () => {
    const pid = await insertProject(orgId);
    const otherPid = await insertProject(orgId);
    const { row, plaintext } = await issueToken(pid, 'ci');
    expect((await call(`/api/v1/projects/${pid}/either`, { bearer: plaintext })).body).toEqual({
      kind: 'token',
      project: pid,
    });
    expect((await call(`/api/v1/projects/${otherPid}/either`, { bearer: plaintext })).body.error.code).toBe(
      'CROSS_TENANT',
    );
    expect((await call('/api/v1/session-only', { bearer: plaintext })).body.error.code).toBe('FORBIDDEN');
    const admin = await insertUser('admin');
    const withCookie = await call('/api/v1/session-only', {
      bearer: 'tms_not-a-token',
      cookie: await createSession(admin.id),
    });
    expect(withCookie.body.error).toMatchObject({ code: 'UNAUTHORIZED', message: 'invalid token' });
    await db.update(apiTokens).set({ revokedAt: 1 }).where(eq(apiTokens.id, row.id));
    expect((await call(`/api/v1/projects/${pid}/either`, { bearer: plaintext })).status).toBe(401);
  });

  it('a malformed bearer header never falls back to the session cookie (SEC-01)', async () => {
    const admin = await insertUser('admin');
    const cookie = await createSession(admin.id);
    for (const authorization of ['Bearer\tbogus', 'Bearer', 'Bearer ', 'bearer\t\ttms_x']) {
      const res = await call('/api/v1/session-only', { authorization, cookie });
      expect(res.status, JSON.stringify(authorization)).toBe(401);
      expect(res.body.error).toMatchObject({ code: 'UNAUTHORIZED', message: 'invalid token' });
      // Pages see no signed-in user either.
      expect((await call('/admin', { authorization, cookie })).status).toBe(302);
    }
    // Other schemes are not bearer credentials: the cookie still authenticates (legacy).
    expect((await call('/api/v1/session-only', { authorization: 'Basic YTpi', cookie })).status).toBe(200);
  });

  it('users: another organization’s project is 404 NOT_FOUND', async () => {
    const viewer = await insertUser('viewer');
    const foreignPid = await insertProject(await insertOrganization());
    const res = await call(`/api/v1/projects/${foreignPid}/either`, { cookie: await createSession(viewer.id) });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('pages: anonymous → 302 /login?flash=session_expired; low role → 403 on GET, 303 back on POST; foreign project → 404', async () => {
    expect(await call('/admin')).toMatchObject({ status: 302, location: '/login?flash=session_expired' });
    expect(await call('/admin', { method: 'POST' })).toMatchObject({
      status: 302,
      location: '/login?flash=session_expired',
    });
    const editorCookie = await createSession((await insertUser('editor')).id);
    expect((await call('/admin', { cookie: editorCookie })).status).toBe(403);
    expect(await call('/admin', { cookie: editorCookie, method: 'POST' })).toMatchObject({
      status: 303,
      location: '/admin',
    });
    const admin = await insertUser('admin');
    expect(await call('/admin', { cookie: await createSession(admin.id) })).toMatchObject({
      status: 200,
      body: admin.id,
    });
    const foreignPid = await insertProject(await insertOrganization());
    expect((await call(`/projects/${foreignPid}`, { cookie: editorCookie })).status).toBe(404);
  });

  it('without signing keys: cookie requests fail closed (500), health, anonymous and bearer requests still work', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pid = await insertProject(orgId);
    const { plaintext } = await issueToken(pid, 'ci');
    const viewerCookie = await createSession((await insertUser('viewer')).id);
    signing.missing = true;
    const failed = await call('/api/v1/session-only', { cookie: viewerCookie });
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: { code: 'INTERNAL', message: 'internal error', retryable: true } });
    expect(await call('/api/v1/health', { cookie: viewerCookie })).toMatchObject({
      status: 200,
      body: { status: 'ok' },
    });
    expect((await call('/api/v1/session-only')).status).toBe(401);
    expect((await call(`/api/v1/projects/${pid}/either`, { bearer: plaintext })).status).toBe(200);
  });
});
