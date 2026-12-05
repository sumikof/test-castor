import { defineScheduled } from 'void';
import { now } from '../src/server/clock';
import { runMaintenance } from '../src/server/maintenance';

/** Hourly maintenance (operations §4.1). */
export const cron = '0 * * * *';

export default defineScheduled(async () => {
  await runMaintenance(now());
});
