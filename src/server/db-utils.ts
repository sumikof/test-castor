import { getTableColumns } from 'drizzle-orm';
import type { Table } from 'drizzle-orm';
import { db, sql } from 'void/db';
import type { BatchItem } from 'void/db';

/** D1 rejects a statement with more than 100 bound parameters ("too many SQL variables"). */
export const D1_MAX_BOUND_PARAMETERS = 100;

/** Splits `items` into consecutive slices of at most `size` elements. */
export function chunk<T>(items: ReadonlyArray<T>, size: number): Array<Array<T>> {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError(`chunk size must be a positive integer, got ${size}`);
  }
  const slices: Array<Array<T>> = [];
  for (let i = 0; i < items.length; i += size) {
    slices.push(items.slice(i, i + size));
  }
  return slices;
}

/**
 * How many rows (or IN-list values) fit in one statement: `paramsPerRow` bound parameters per row
 * plus `fixedParams` parameters the statement binds anyway (e.g. a `project_id = ?` predicate).
 */
export function maxRowsPerStatement(paramsPerRow: number, fixedParams = 0): number {
  const rows = Math.floor((D1_MAX_BOUND_PARAMETERS - fixedParams) / paramsPerRow);
  if (rows < 1) {
    throw new RangeError('a single row does not fit into the D1 bound-parameter limit');
  }
  return rows;
}

/**
 * Rows per multi-row INSERT into `table`. Counts every column of the table, because Drizzle binds
 * schema defaults (e.g. `status`, `version`) even when the row object leaves them out.
 */
export function maxRowsPerInsert(table: Table): number {
  return maxRowsPerStatement(Object.keys(getTableColumns(table)).length);
}

/** Rows changed by one write statement result (`run()` or a write inside `db.batch`). */
export function changesOf(result: unknown): number {
  if (typeof result === 'object' && result !== null && 'meta' in result) {
    const { meta } = result;
    if (typeof meta === 'object' && meta !== null && 'changes' in meta && typeof meta.changes === 'number') {
      return meta.changes;
    }
  }
  throw new TypeError('changesOf: not a D1 write result (selects and .returning() have no change count)');
}

/**
 * Runs write statements atomically (D1 executes a batch as one transaction: any failure rolls back
 * every statement) and returns the number of rows each statement changed, in order.
 *
 * Only query builders can be batched: `db.run(sql...)` executes immediately and fails inside a batch.
 * Embed raw SQL with `sql` fragments inside builders instead (see PREVIOUS_STATEMENT_CHANGED).
 */
export async function batchChanges(
  statements: readonly [BatchItem<'sqlite'>, ...Array<BatchItem<'sqlite'>>],
): Promise<Array<number>> {
  const results: ReadonlyArray<unknown> = await db.batch(statements);
  return results.map(changesOf);
}

/**
 * True when the previous write in the same batch changed at least one row (SQLite `changes()`).
 * Guards follow-up inserts of an optimistic-concurrency update so a lost race writes nothing:
 *
 *   db.insert(testCaseHistory).select(sql`SELECT ${id}, ... WHERE ${PREVIOUS_STATEMENT_CHANGED}`)
 *
 * A guarded insert that inserts nothing keeps `changes()` at 0, so several guards can be chained.
 */
export const PREVIOUS_STATEMENT_CHANGED = sql`(SELECT changes()) > 0`;
