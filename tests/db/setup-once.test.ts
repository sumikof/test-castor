// src/server/setup.ts on a fresh D1: one-shot setup, also under concurrency (B-02 / AC-188).
import { organizations, users } from '@schema';
import { db } from 'void/db';
import { describe, expect, it, vi } from 'vitest';
import { verifyPassword } from '../../src/server/auth/password';
import { isSetupComplete, setupOrganization, toOrganizationJson } from '../../src/server/setup';

vi.mock('../../src/server/config', async (importOriginal) => {
  const { TEST_CONFIG } = await import('./test-config');
  return { ...(await importOriginal<typeof import('../../src/server/config')>()), getConfig: () => TEST_CONFIG };
});

function input(n: number) {
  return {
    organizationName: `Org ${n}`,
    adminEmail: `admin${n}@example.com`,
    adminPassword: `admin-password-${n}`,
    adminDisplayName: `Admin ${n}`,
  };
}

describe('setupOrganization', () => {
  it('concurrent setups on an empty database create exactly one organization and one admin', async () => {
    expect(await isSetupComplete()).toBe(false);
    const results = await Promise.all([1, 2, 3, 4].map((n) => setupOrganization(input(n))));
    const created = results.filter((r) => r !== 'already_complete');
    expect(created).toHaveLength(1);
    expect(results.filter((r) => r === 'already_complete')).toHaveLength(3);
    const orgRows = await db.select().from(organizations);
    const userRows = await db.select().from(users);
    expect(orgRows).toHaveLength(1);
    expect(userRows).toHaveLength(1);

    const [winner] = created;
    if (winner === undefined) {
      throw new Error('expected one successful setup');
    }
    expect(orgRows[0]).toEqual(winner.organization);
    expect(userRows[0]).toEqual(winner.user);
    expect(winner.user).toMatchObject({ role: 'admin', organizationId: winner.organization.id, lastLoginAt: null });
    expect(toOrganizationJson(winner.organization)).toEqual({
      id: winner.organization.id,
      name: winner.organization.name,
      created_at: winner.organization.createdAt,
    });
    const n = winner.organization.name.slice('Org '.length);
    expect((await verifyPassword(`admin-password-${n}`, winner.user.passwordHash, 1000)).ok).toBe(true);
  });

  it('once set up, further setups are refused and change nothing', async () => {
    expect(await isSetupComplete()).toBe(true);
    expect(await setupOrganization(input(9))).toBe('already_complete');
    expect(await db.select().from(organizations)).toHaveLength(1);
    expect(await db.select().from(users)).toHaveLength(1);
  });
});
