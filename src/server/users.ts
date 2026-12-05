import { users } from '@schema';
import type { UserRow } from '@schema';
import { and, db, eq, sql } from 'void/db';
import type { Role } from '../schemas/enums';
import { hashPassword } from './auth/password';
import { deleteUserSessionsStatement } from './auth/sessions';
import { now } from './clock';
import { getConfig } from './config';
import { batchChanges, PREVIOUS_STATEMENT_CHANGED } from './db-utils';

/** API shape of a user (`toUserJson`): never includes the password hash. */
export function toUserJson(row: UserRow) {
  return {
    id: row.id,
    email: row.email,
    display_name: row.displayName,
    role: row.role,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    last_login_at: row.lastLoginAt,
  };
}

/** Users of an organization, oldest first. */
export function listUsers(organizationId: string): Promise<Array<UserRow>> {
  return db.select().from(users).where(eq(users.organizationId, organizationId)).orderBy(users.createdAt);
}

/** The user inside the organization, or undefined (another organization's user is not revealed). */
export async function findUser(organizationId: string, userId: string): Promise<UserRow | undefined> {
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.organizationId, organizationId)));
  return row;
}

const UNIQUE_VIOLATION_RE = /UNIQUE constraint failed/;

function isUniqueViolation(error: unknown): boolean {
  for (let current = error; current instanceof Error; current = current.cause) {
    if (UNIQUE_VIOLATION_RE.test(current.message)) {
      return true;
    }
  }
  return false;
}

export interface NewUser {
  email: string;
  password: string;
  displayName: string;
  role: Role;
}

/** Creates a user; `'email_taken'` when the email already exists in the organization (case-sensitive). */
export async function createUser(organizationId: string, input: NewUser): Promise<UserRow | 'email_taken'> {
  const createdAt = now();
  const row: UserRow = {
    id: crypto.randomUUID(),
    organizationId,
    email: input.email,
    passwordHash: await hashPassword(input.password, getConfig().pbkdf2Iterations),
    displayName: input.displayName,
    role: input.role,
    lastLoginAt: null,
    createdAt,
    updatedAt: createdAt,
  };
  try {
    await db.insert(users).values(row);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return 'email_taken';
    }
    throw error;
  }
  return row;
}

export type UpdateUserResult = { kind: 'updated'; user: UserRow } | { kind: 'not_found' } | { kind: 'last_admin' };

/**
 * Updates display name and/or role; `updated_at` always moves. A role change is one guarded UPDATE
 * that refuses to demote the organization's last admin (the admin count is evaluated inside the
 * statement, so concurrent demotions cannot both pass), and in the same transaction deletes every
 * session of the user — only if the guarded UPDATE changed the row.
 */
export async function updateUser(
  organizationId: string,
  userId: string,
  patch: { role?: Role; displayName?: string },
): Promise<UpdateUserResult> {
  const current = await findUser(organizationId, userId);
  if (!current) {
    return { kind: 'not_found' };
  }
  const scope = and(eq(users.id, userId), eq(users.organizationId, organizationId));
  if (patch.role === undefined || patch.role === current.role) {
    const [user] = await db
      .update(users)
      .set({ displayName: patch.displayName, updatedAt: now() })
      .where(scope)
      .returning();
    return user ? { kind: 'updated', user } : { kind: 'not_found' };
  }
  const newRole = patch.role;
  const lastAdminGuard = sql`(${newRole} = 'admin' OR ${users.role} != 'admin' OR (
    SELECT count(*) FROM users AS admins WHERE admins.organization_id = ${organizationId} AND admins.role = 'admin'
  ) > 1)`;
  const [changed] = await batchChanges([
    db
      .update(users)
      .set({ role: newRole, displayName: patch.displayName, updatedAt: now() })
      .where(and(scope, lastAdminGuard)),
    deleteUserSessionsStatement(userId, { onlyIf: PREVIOUS_STATEMENT_CHANGED }),
  ]);
  const user = await findUser(organizationId, userId);
  if (!user) {
    return { kind: 'not_found' };
  }
  return changed === 0 ? { kind: 'last_admin' } : { kind: 'updated', user };
}

/**
 * Admin password reset: new hash, and every session of the user ends (B-18 KEEP: also one's own).
 * False when the user is not in the organization (nothing changes).
 */
export async function resetUserPassword(organizationId: string, userId: string, newPassword: string): Promise<boolean> {
  const passwordHash = await hashPassword(newPassword, getConfig().pbkdf2Iterations);
  const [changed] = await batchChanges([
    db
      .update(users)
      .set({ passwordHash, updatedAt: now() })
      .where(and(eq(users.id, userId), eq(users.organizationId, organizationId))),
    deleteUserSessionsStatement(userId, { onlyIf: PREVIOUS_STATEMENT_CHANGED }),
  ]);
  return changed === 1;
}
