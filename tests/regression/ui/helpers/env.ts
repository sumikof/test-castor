import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ADMIN = {
  email: process.env.TMS_ADMIN_EMAIL ?? 'regression-admin@example.com',
  password: process.env.TMS_ADMIN_PASSWORD ?? 'Regression-Pass-1',
  displayName: 'Regression Admin',
  organizationName: 'Regression Org',
};
/** Initial-setup secret typed into /setup (SETUP_TOKEN on the server, ADR-0012); run.sh sets it. */
export const SETUP_TOKEN = process.env.TMS_SETUP_TOKEN ?? '';
export const ADMIN_STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.tmp', 'admin-state.json');

let n = 0;
export function uid(prefix = 'ui'): string {
  n += 1;
  return `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}${n}`;
}
