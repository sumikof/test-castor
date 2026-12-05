// Shared environment contract for the black-box suites.
export const BASE_URL = (() => {
  const v = process.env.TMS_BASE_URL;
  if (!v) throw new Error('TMS_BASE_URL must be set (e.g. http://127.0.0.1:8788). See tests/regression/README.md');
  return v.replace(/\/+$/, '');
})();

/** Bootstrap admin created by the global setup (POST /api/v1/setup) on a fresh instance. */
export const ADMIN = {
  email: process.env.TMS_ADMIN_EMAIL ?? 'regression-admin@example.com',
  password: process.env.TMS_ADMIN_PASSWORD ?? 'Regression-Pass-1',
  displayName: 'Regression Admin',
  organizationName: 'Regression Org',
};

/**
 * Initial-setup secret (SETUP_TOKEN on the server, ADR-0012), sent as `X-Setup-Token`. run.sh sets
 * it. Unset only for targets without the check (the legacy implementation): the refusal checks of
 * api/global-setup.ts are then skipped instead of setting the target up without a token.
 */
export const SETUP_TOKEN = process.env.TMS_SETUP_TOKEN || undefined;
