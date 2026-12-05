// History entries of a human edit (feature-inventory §3.7).
import type { Status } from '../schemas/enums';
import type { FieldChange } from './testcase-rules';

export interface HistoryEntry {
  action: 'updated' | 'status_changed';
  delta: Record<string, FieldChange>;
}

/**
 * Entries to append for one edit, in this order: `updated` (every changed field except status), then
 * `status_changed` (`{status:{before,after}}`). Each entry only when it has something to record.
 */
export function buildHistoryEntries(
  changes: Partial<Record<string, FieldChange>>,
  statusChange: { from: Status; to: Status } | null,
): Array<HistoryEntry> {
  const entries: Array<HistoryEntry> = [];
  const fieldDelta: Record<string, FieldChange> = {};
  for (const [field, change] of Object.entries(changes)) {
    if (field !== 'status' && change !== undefined) {
      fieldDelta[field] = change;
    }
  }
  if (Object.keys(fieldDelta).length > 0) {
    entries.push({ action: 'updated', delta: fieldDelta });
  }
  if (statusChange) {
    entries.push({
      action: 'status_changed',
      delta: { status: { before: statusChange.from, after: statusChange.to } },
    });
  }
  return entries;
}
