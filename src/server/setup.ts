import { organizations, users } from '@schema';
import type { OrganizationRow, UserRow } from '@schema';
import { db, sql } from 'void/db';
import { constantTimeEqual } from './auth/encoding';
import { hashPassword } from './auth/password';
import { now } from './clock';
import { getConfig, getSetupToken } from './config';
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

/** Result of checking the setup secret presented by a request. */
export type SetupTokenCheck = 'ok' | 'not_configured' | 'mismatch';

async function sha256(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/**
 * Checks the presented setup secret against SETUP_TOKEN (C3-01, ADR-0012). Fail-closed: without a
 * configured token nothing is accepted. Both values are hashed first, so the comparison is
 * constant-time and independent of the presented length. Surrounding whitespace is ignored (copy-paste).
 */
export async function verifySetupToken(presented: string | null | undefined): Promise<SetupTokenCheck> {
  const expected = getSetupToken();
  if (expected === null) {
    return 'not_configured';
  }
  // A missing value hashes like '' and can never match: the expected token is at least 32 bytes.
  const [a, b] = await Promise.all([sha256((presented ?? '').trim()), sha256(expected)]);
  return constantTimeEqual(a, b) ? 'ok' : 'mismatch';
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
