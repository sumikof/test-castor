import { defineScheduled } from 'void';
import { now } from '../src/server/clock';
import { getConfig } from '../src/server/config';
import { withRequestId } from '../src/server/log';
import { runMaintenance } from '../src/server/maintenance';

/** Hourly maintenance (operations §4.1). */
export const cron = '0 * * * *';

// A cron run has no request: a random id ties its log lines together.
export default defineScheduled(async () => {
  await withRequestId(crypto.randomUUID(), () =>
    runMaintenance({ at: now(), observationRetentionMs: getConfig().observationRetentionMs }),
  );
});
