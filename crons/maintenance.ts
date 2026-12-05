import { defineScheduled } from 'void';
import { now } from '../src/server/clock';
import { getConfig } from '../src/server/config';
import { runMaintenance } from '../src/server/maintenance';

/** Hourly maintenance (operations §4.1). */
export const cron = '0 * * * *';

export default defineScheduled(async () => {
  await runMaintenance({ at: now(), observationRetentionMs: getConfig().observationRetentionMs });
});
