import { apiTokens, projects } from '@schema';
import type { ApiTokenRow } from '@schema';
import { and, db, eq, isNull, lte, or } from 'void/db';
import { hashApiToken, newApiToken } from './auth/api-token';
import { now } from './clock';
import { errorFields, log } from './log';

/** An authenticated API token: bound to one project (and through it to one organization). */
export interface TokenPrincipal {
  tokenId: string;
  projectId: string;
  organizationId: string;
}

/** `last_used_at` is written at most once per minute per token (legacy throttle). */
const LAST_USED_THROTTLE_MS = 60_000;

export interface IssuedToken {
  row: ApiTokenRow;
  /** The only time the plaintext exists; it is never stored. */
  plaintext: string;
}

/** Issues a token for a project the caller has already resolved within its organization. */
export async function issueToken(projectId: string, name: string): Promise<IssuedToken> {
  const plaintext = newApiToken();
  const row: ApiTokenRow = {
    id: crypto.randomUUID(),
    projectId,
    tokenHash: await hashApiToken(plaintext),
    name,
    lastUsedAt: null,
    createdAt: now(),
    revokedAt: null,
  };
  await db.insert(apiTokens).values(row);
  return { row, plaintext };
}

/** All tokens of a project, revoked ones included, oldest first. */
export function listTokens(projectId: string): Promise<Array<ApiTokenRow>> {
  return db.select().from(apiTokens).where(eq(apiTokens.projectId, projectId)).orderBy(apiTokens.createdAt);
}

/**
 * Idempotent soft revoke: the first call sets `revoked_at`, later calls return the same row
 * unchanged. Undefined when the token does not belong to the project.
 */
export async function revokeToken(projectId: string, tokenId: string): Promise<ApiTokenRow | undefined> {
  const scope = and(eq(apiTokens.id, tokenId), eq(apiTokens.projectId, projectId));
  await db
    .update(apiTokens)
    .set({ revokedAt: now() })
    .where(and(scope, isNull(apiTokens.revokedAt)));
  const [row] = await db.select().from(apiTokens).where(scope);
  return row;
}

/** The principal of a valid (unrevoked) bearer token, or undefined. */
export async function authenticateToken(plaintext: string): Promise<TokenPrincipal | undefined> {
  const [row] = await db
    .select({ tokenId: apiTokens.id, projectId: apiTokens.projectId, organizationId: projects.organizationId })
    .from(apiTokens)
    .innerJoin(projects, eq(projects.id, apiTokens.projectId))
    .where(and(eq(apiTokens.tokenHash, await hashApiToken(plaintext)), isNull(apiTokens.revokedAt)));
  return row;
}

/**
 * When this isolate last sent the `last_used_at` UPDATE of a token (C1-13). Inside the throttle window
 * the UPDATE is not sent at all; the `WHERE` guard stays for the other isolates. Bounded: cleared when
 * it outgrows MEMO_MAX_TOKENS (a token then costs one more guarded UPDATE).
 */
const lastTouchSent = new Map<string, number>();
const MEMO_MAX_TOKENS = 1000;

/**
 * Best-effort `last_used_at` update, at most once a minute per token: skipped without a query while
 * this isolate sent one less than a minute ago, and guarded in SQL against the value being less than a
 * minute old (another isolate wrote it). Failures are logged and ignored: a usage timestamp must never
 * fail the authenticated request.
 */
export async function touchTokenLastUsed(tokenId: string): Promise<void> {
  const at = now();
  const sent = lastTouchSent.get(tokenId);
  if (sent !== undefined && at - sent < LAST_USED_THROTTLE_MS) {
    return;
  }
  try {
    await db
      .update(apiTokens)
      .set({ lastUsedAt: at })
      .where(
        and(
          eq(apiTokens.id, tokenId),
          or(isNull(apiTokens.lastUsedAt), lte(apiTokens.lastUsedAt, at - LAST_USED_THROTTLE_MS)),
        ),
      );
    if (lastTouchSent.size >= MEMO_MAX_TOKENS) {
      lastTouchSent.clear();
    }
    lastTouchSent.set(tokenId, at);
  } catch (error) {
    log('warn', 'token_last_used_update_failed', { error: errorFields(error) });
  }
}

/** API shape of a token in lists: never the plaintext or its hash. */
export function toTokenJson(row: ApiTokenRow) {
  return {
    id: row.id,
    name: row.name,
    created_at: row.createdAt,
    revoked_at: row.revokedAt,
    last_used_at: row.lastUsedAt,
  };
}
