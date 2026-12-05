// Sync sessions (sync-protocol: start, sliding expiry, lazy expiry). One active session per
// (project, origin), enforced by the partial unique index uq_active_session.
import { syncSessions } from '@schema';
import type { SyncSessionRow } from '@schema';
import { and, db, eq, lte } from 'void/db';
import { randomBase64Url } from '../auth/encoding';
import { batchChanges } from '../db-utils';
import { ApiError } from '../errors';

/** Every chunk/commit moves `expires_at` to now + 10 minutes. */
export const SYNC_SESSION_SLIDING_MS = 10 * 60_000;

export interface StartedSyncSession {
  token: string;
  expiresAt: number;
}

export type StartSyncResult = { kind: 'started'; session: StartedSyncSession } | { kind: 'duplicate' };

/** `syn_` + base64url of 32 random bytes. */
function newSyncToken(): string {
  return `syn_${randomBase64Url(32)}`;
}

function isUniqueViolation(error: unknown): boolean {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    if (current.message.includes('UNIQUE')) {
      return true;
    }
  }
  return false;
}

function lapsedSessions(projectId: string, origin: string, at: number) {
  return and(
    eq(syncSessions.projectId, projectId),
    eq(syncSessions.origin, origin),
    eq(syncSessions.status, 'active'),
    lte(syncSessions.expiresAt, at),
  );
}

/**
 * E28: opens a session. A lapsed active session of the same (project, origin) is expired in the same
 * transaction first; a live one makes this a duplicate (409).
 */
export async function startSyncSession(projectId: string, origin: string, at: number): Promise<StartSyncResult> {
  const session = { token: newSyncToken(), expiresAt: at + SYNC_SESSION_SLIDING_MS };
  try {
    await batchChanges([
      db
        .update(syncSessions)
        .set({ status: 'expired' })
        .where(lapsedSessions(projectId, origin, at)),
      db.insert(syncSessions).values({ ...session, projectId, origin, status: 'active', startedAt: at }),
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { kind: 'duplicate' };
    }
    throw error;
  }
  return { kind: 'started', session };
}

/** Why a chunk/commit cannot use the session (all 410 SESSION_EXPIRED). */
export type SessionGoneReason = 'not_found' | 'expired' | 'not_active';

export type LoadedSession =
  | { kind: 'gone'; reason: SessionGoneReason }
  | { kind: 'active'; session: SyncSessionRow }
  | { kind: 'committed'; session: SyncSessionRow };

/**
 * The session of `token` in the project. An active session past its expiry is expired on the spot
 * (with every other lapsed session of its origin) and reported as `expired`.
 */
export async function loadSyncSession(projectId: string, token: string, at: number): Promise<LoadedSession> {
  const [session] = await db
    .select()
    .from(syncSessions)
    .where(and(eq(syncSessions.token, token), eq(syncSessions.projectId, projectId)));
  if (!session) {
    return { kind: 'gone', reason: 'not_found' };
  }
  if (session.status === 'active' && session.expiresAt <= at) {
    await db
      .update(syncSessions)
      .set({ status: 'expired' })
      .where(lapsedSessions(projectId, session.origin, at));
    return { kind: 'gone', reason: 'expired' };
  }
  if (session.status === 'committed') {
    return { kind: 'committed', session };
  }
  if (session.status !== 'active') {
    return { kind: 'gone', reason: 'not_active' };
  }
  return { kind: 'active', session };
}

/** Sliding expiry: the statement that moves `expires_at` of the session to `at` + 10 minutes. */
export function touchSyncSession(token: string, at: number) {
  return db
    .update(syncSessions)
    .set({ expiresAt: at + SYNC_SESSION_SLIDING_MS })
    .where(eq(syncSessions.token, token));
}

const GONE_MESSAGES: Readonly<Record<SessionGoneReason, string>> = {
  not_found: 'sync session not found or expired',
  expired: 'sync session expired',
  not_active: 'sync session is not active',
};

/** 410 SESSION_EXPIRED for a session a chunk/commit cannot use. */
export function sessionGoneError(reason: SessionGoneReason): ApiError {
  return new ApiError('SESSION_EXPIRED', GONE_MESSAGES[reason]);
}
