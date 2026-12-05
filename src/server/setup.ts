import { organizations, users } from '@schema';
import type { OrganizationRow, UserRow } from '@schema';
import { db, sql } from 'void/db';
import { hashPassword } from './auth/password';
import { now } from './clock';
import { getConfig } from './config';
import { batchChanges, PREVIOUS_STATEMENT_CHANGED } from './db-utils';

export interface SetupInput {
  organizationName: string;
  adminEmail: string;
  adminPassword: string;
  adminDisplayName: string;
}

export interface SetupResult {
  organization: OrganizationRow;
  user: UserRow;
}

export function toOrganizationJson(row: OrganizationRow) {
  return { id: row.id, name: row.name, created_at: row.createdAt };
}

export async function isSetupComplete(): Promise<boolean> {
  const [row] = await db.select({ id: organizations.id }).from(organizations).limit(1);
  return row !== undefined;
}

/**
 * One-time initial setup (feature-inventory §3.11): creates the organization and its first admin.
 * `'already_complete'` once any organization exists. The organization insert only happens while the
 * table is empty and the admin insert only if that insert happened, in one transaction, so concurrent
 * setups create exactly one organization (B-02 fix). No session is opened.
 */
export async function setupOrganization(input: SetupInput): Promise<SetupResult | 'already_complete'> {
  // Cheap early answer; the conditional insert below is what actually guarantees "once".
  if (await isSetupComplete()) {
    return 'already_complete';
  }
  const createdAt = now();
  const organization: OrganizationRow = {
    id: crypto.randomUUID(),
    name: input.organizationName,
    createdAt,
    updatedAt: createdAt,
  };
  const user: UserRow = {
    id: crypto.randomUUID(),
    organizationId: organization.id,
    email: input.adminEmail,
    passwordHash: await hashPassword(input.adminPassword, getConfig().pbkdf2Iterations),
    displayName: input.adminDisplayName,
    role: 'admin',
    lastLoginAt: null,
    createdAt,
    updatedAt: createdAt,
  };
  const [organizationsCreated] = await batchChanges([
    db.insert(organizations).select(
      sql`SELECT ${organization.id}, ${organization.name}, ${createdAt}, ${createdAt}
            WHERE NOT EXISTS (SELECT 1 FROM ${organizations})`,
    ),
    db.insert(users).select(
      sql`SELECT ${user.id}, ${user.organizationId}, ${user.email}, ${user.passwordHash}, ${user.displayName},
                   ${user.role}, NULL, ${createdAt}, ${createdAt}
            WHERE ${PREVIOUS_STATEMENT_CHANGED}`,
    ),
  ]);
  return organizationsCreated === 1 ? { organization, user } : 'already_complete';
}
