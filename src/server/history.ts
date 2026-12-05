// test_case_history writes (feature-inventory §3.7). Actors are `user:<id>` / `token:<id>`
// (guards.ts `historyActor`). Reads live in testcases.ts (`listHistory`).
import { testCaseHistory } from '@schema';
import { db, sql } from 'void/db';
import type { HistoryAction } from '../schemas/enums';
import { PREVIOUS_STATEMENT_CHANGED } from './db-utils';

export interface NewHistoryEntry {
  testCaseId: string;
  actor: string;
  action: HistoryAction;
  delta: object;
}

/** Unconditional INSERT of one history row. */
export function historyInsert(entry: NewHistoryEntry, now: number) {
  return db.insert(testCaseHistory).values({
    id: crypto.randomUUID(),
    testCaseId: entry.testCaseId,
    actor: entry.actor,
    action: entry.action,
    delta: JSON.stringify(entry.delta),
    createdAt: now,
  });
}

/**
 * INSERT of one history row that only happens when the previous write of the same batch changed a
 * row (`changes() > 0`): an optimistic-concurrency UPDATE that lost its race leaves no phantom entry.
 * Guards can be chained: a guard that inserts a row keeps `changes()` at 1, one that does not at 0.
 */
export function guardedHistoryInsert(entry: NewHistoryEntry, now: number) {
  return db
    .insert(testCaseHistory)
    .select(
      sql`SELECT ${crypto.randomUUID()}, ${entry.testCaseId}, ${entry.actor}, ${entry.action}, ${JSON.stringify(entry.delta)}, ${now} WHERE ${PREVIOUS_STATEMENT_CHANGED}`,
    );
}
