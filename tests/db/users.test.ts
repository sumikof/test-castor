// src/server/users.ts on a real D1: duplicate emails, the atomic last-admin guard (also under
// concurrency), session invalidation rules and organization scoping.
import { sessions, users } from '@schema';
import { and, count, db, eq } from 'void/db';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyPassword } from '../../src/server/auth/password';
import { createUser, findUser, listUsers, resetUserPassword, toUserJson, updateUser } from '../../src/server/users';
import { insertOrganization } from './fixtures';

vi.mock('../../src/server/config', async (importOriginal) => {
  const { TEST_CONFIG } = await import('./test-config');
  return { ...(await importOriginal<typeof import('../../src/server/config')>()), getConfig: () => TEST_CONFIG };
});

let orgId: string;

beforeEach(async () => {
  orgId = await insertOrganization();
});

async function addUser(role: 'admin' | 'editor' | 'viewer', organizationId = orgId) {
  const created = await createUser(organizationId, {
    email: `${crypto.randomUUID()}@example.com`,
    password: 'initial-password',
    displayName: 'Someone',
    role,
  });
  if (created === 'email_taken') {
    throw new Error('unexpected duplicate');
  }
  return created;
}

async function addSession(userId: string) {
  await db.insert(sessions).values({ id: crypto.randomUUID(), userId, expiresAt: Date.now() + 60_000, createdAt: 1 });
}

async function sessionsOf(userId: string) {
  const [row] = await db.select({ n: count() }).from(sessions).where(eq(sessions.userId, userId));
  return row?.n ?? 0;
}

async function adminCount(organizationId = orgId) {
  const [row] = await db
    .select({ n: count() })
    .from(users)
    .where(and(eq(users.organizationId, organizationId), eq(users.role, 'admin')));
  return row?.n ?? 0;
}

describe('users', () => {
  it('createUser hashes the password, serializes without secrets, rejects a duplicate email (case-sensitive)', async () => {
    const created = await addUser('editor');
    expect(Object.keys(toUserJson(created)).sort()).toEqual(
      ['created_at', 'display_name', 'email', 'id', 'last_login_at', 'role', 'updated_at'].sort(),
    );
    expect((await verifyPassword('initial-password', created.passwordHash, 1000)).ok).toBe(true);
    const input = { email: created.email, password: 'another-password', displayName: 'Dup', role: 'viewer' } as const;
    expect(await createUser(orgId, input)).toBe('email_taken');
    expect(await createUser(orgId, { ...input, email: created.email.toUpperCase() })).not.toBe('email_taken');
    expect(await createUser(await insertOrganization(), input)).not.toBe('email_taken');
  });

  it('listUsers / findUser stay inside the organization', async () => {
    const mine = await addUser('viewer');
    const foreign = await addUser('viewer', await insertOrganization());
    expect((await listUsers(orgId)).map((u) => u.id)).toEqual([mine.id]);
    expect(await findUser(orgId, foreign.id)).toBeUndefined();
    expect((await updateUser(orgId, foreign.id, { displayName: 'x' })).kind).toBe('not_found');
    expect(await resetUserPassword(orgId, foreign.id, 'new-password-1')).toBe(false);
  });

  it('display-name change keeps sessions and moves updated_at; same-role patch keeps sessions', async () => {
    const user = await addUser('editor');
    await addSession(user.id);
    const renamed = await updateUser(orgId, user.id, { displayName: 'Renamed', role: 'editor' });
    expect(renamed).toMatchObject({ kind: 'updated', user: { displayName: 'Renamed', role: 'editor' } });
    expect(renamed.kind === 'updated' && renamed.user.updatedAt).toBeGreaterThan(user.updatedAt - 1);
    expect(await sessionsOf(user.id)).toBe(1);
  });

  it('role change applies role and display name together and ends every session of the user', async () => {
    const user = await addUser('viewer');
    await addSession(user.id);
    await addSession(user.id);
    expect(await updateUser(orgId, user.id, { role: 'editor', displayName: 'Promoted' })).toMatchObject({
      kind: 'updated',
      user: { role: 'editor', displayName: 'Promoted' },
    });
    expect(await sessionsOf(user.id)).toBe(0);
  });

  it('last-admin guard: the only admin cannot be demoted (nothing changes, sessions stay); with two admins one may go', async () => {
    const only = await addUser('admin');
    await addSession(only.id);
    expect(await updateUser(orgId, only.id, { role: 'viewer', displayName: 'Changed' })).toEqual({
      kind: 'last_admin',
    });
    expect(await findUser(orgId, only.id)).toMatchObject({ role: 'admin', displayName: 'Someone' });
    expect(await sessionsOf(only.id)).toBe(1);

    const second = await addUser('admin');
    expect((await updateUser(orgId, second.id, { role: 'editor' })).kind).toBe('updated');
    expect((await updateUser(orgId, only.id, { role: 'editor' })).kind).toBe('last_admin');
    expect(await adminCount()).toBe(1);
  });

  it('admins of another organization do not count towards this one', async () => {
    const only = await addUser('admin');
    const otherOrg = await insertOrganization();
    await addUser('admin', otherOrg);
    await addUser('admin', otherOrg);
    expect((await updateUser(orgId, only.id, { role: 'editor' })).kind).toBe('last_admin');
  });

  it('TOCTOU: two admins demoting each other concurrently leave at least one admin', async () => {
    for (let round = 0; round < 5; round++) {
      const organizationId = await insertOrganization();
      const a = await addUser('admin', organizationId);
      const b = await addUser('admin', organizationId);
      const results = await Promise.all([
        updateUser(organizationId, a.id, { role: 'editor' }),
        updateUser(organizationId, b.id, { role: 'viewer' }),
      ]);
      expect(results.map((r) => r.kind).sort()).toEqual(['last_admin', 'updated']);
      expect(await adminCount(organizationId)).toBe(1);
    }
  });

  it('resetUserPassword sets a new hash and ends all sessions of the user only', async () => {
    const user = await addUser('editor');
    const bystander = await addUser('editor');
    await addSession(user.id);
    await addSession(bystander.id);
    expect(await resetUserPassword(orgId, user.id, 'reset-password-1')).toBe(true);
    const after = await findUser(orgId, user.id);
    expect((await verifyPassword('reset-password-1', after!.passwordHash, 1000)).ok).toBe(true);
    expect(await sessionsOf(user.id)).toBe(0);
    expect(await sessionsOf(bystander.id)).toBe(1);
  });

  it('a foreign-organization reset does not touch the target’s sessions', async () => {
    const foreign = await addUser('viewer', await insertOrganization());
    await addSession(foreign.id);
    expect(await resetUserPassword(orgId, foreign.id, 'reset-password-1')).toBe(false);
    expect(await sessionsOf(foreign.id)).toBe(1);
  });
});
