// S-01 setup + S-02 login through the browser on a FRESH instance. Saves the admin session for the
// other specs (storageState). Also covers the JS-disabled (progressive enhancement) setup form.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { ADMIN, ADMIN_STATE, SETUP_TOKEN } from './helpers/env';

test.describe.configure({ mode: 'serial' });

test('fresh instance: every page redirects to /setup', async ({ page }) => {
  for (const p of ['/', '/login', '/projects']) {
    await page.goto(p);
    await expect(page).toHaveURL(/\/setup$/);
  }
  await expect(page.getByTestId('setup-title')).toBeVisible();
  await expect(page.getByTestId('setup-form')).toBeVisible();
  for (const id of ['setup-token', 'setup-org-name', 'setup-admin-email', 'setup-admin-password', 'setup-admin-password-confirm', 'setup-admin-display-name', 'setup-submit']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
});

test('setup form without JavaScript: server-side validation re-renders with field errors', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto('/setup');
  await page.getByTestId('setup-org-name').fill(ADMIN.organizationName);
  await page.getByTestId('setup-admin-email').fill('not-an-email');
  await page.getByTestId('setup-admin-password').fill('short');
  await page.getByTestId('setup-admin-password-confirm').fill('different');
  // display name left empty
  await page.getByTestId('setup-submit').click();
  await expect(page).toHaveURL(/\/setup(\?setup)?$/);
  await expect(page.getByTestId('setup-admin-email-error')).not.toBeEmpty();
  await expect(page.getByTestId('setup-admin-password-error')).not.toBeEmpty();
  await expect(page.getByTestId('setup-admin-password-confirm-error')).not.toBeEmpty();
  await expect(page.getByTestId('setup-admin-display-name-error')).not.toBeEmpty();
  await expect(page.getByTestId('setup-org-name-error')).toBeEmpty();
  await expect(page.getByTestId('setup-token-error')).not.toBeEmpty(); // no token entered
  // entered (non-secret) values are kept
  await expect(page.getByTestId('setup-org-name')).toHaveValue(ADMIN.organizationName);
  await ctx.close();
});

// C3-01 / ADR-0012: a fully valid form with a wrong setup token must not set the instance up.
test('setup form without JavaScript: a wrong setup token is refused and nothing is created', async ({ browser }) => {
  test.skip(SETUP_TOKEN === '', 'TMS_SETUP_TOKEN is not set (target without the setup secret)');
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto('/setup');
  await page.getByTestId('setup-token').fill(`${SETUP_TOKEN}-wrong`);
  await page.getByTestId('setup-org-name').fill(ADMIN.organizationName);
  await page.getByTestId('setup-admin-email').fill(ADMIN.email);
  await page.getByTestId('setup-admin-password').fill(ADMIN.password);
  await page.getByTestId('setup-admin-password-confirm').fill(ADMIN.password);
  await page.getByTestId('setup-admin-display-name').fill(ADMIN.displayName);
  await page.getByTestId('setup-submit').click();
  await expect(page).toHaveURL(/\/setup(\?setup)?$/);
  await expect(page.getByTestId('setup-token-error')).toContainText('セットアップトークンが正しくありません');
  for (const id of ['setup-org-name-error', 'setup-admin-email-error', 'setup-admin-password-error', 'setup-admin-display-name-error']) {
    await expect(page.getByTestId(id)).toBeEmpty();
  }
  await expect(page.getByTestId('setup-token')).toHaveValue(''); // the secret is not echoed back
  // still not set up: / keeps redirecting to /setup
  await page.goto('/');
  await expect(page).toHaveURL(/\/setup$/);
  await ctx.close();
});

test('setup with JavaScript: client-side validation, then success → /login with success toast', async ({ page }) => {
  await page.goto('/setup');
  // client-side: mismatching confirmation shows an error after blur
  await page.getByTestId('setup-admin-password').fill(ADMIN.password);
  await page.getByTestId('setup-admin-password-confirm').fill(ADMIN.password + 'x');
  await page.getByTestId('setup-admin-password-confirm').blur();
  await expect(page.getByTestId('setup-admin-password-confirm-error')).not.toBeEmpty();

  await page.getByTestId('setup-token').fill(SETUP_TOKEN);
  await page.getByTestId('setup-org-name').fill(ADMIN.organizationName);
  await page.getByTestId('setup-admin-email').fill(ADMIN.email);
  await page.getByTestId('setup-admin-password-confirm').fill(ADMIN.password);
  await page.getByTestId('setup-admin-display-name').fill(ADMIN.displayName);
  await page.getByTestId('setup-admin-display-name').blur();
  await expect(page.getByTestId('setup-admin-password-confirm-error')).toBeEmpty();
  await expect(page.getByTestId('setup-submit')).toBeEnabled();
  await page.getByTestId('setup-submit').click();

  await expect(page).toHaveURL(/\/login(\?|$)/);
  await expect(page.getByTestId('login-form')).toBeVisible();
  await expect(page.getByTestId('toast')).toBeVisible();
  await expect(page.getByTestId('toast')).toContainText('セットアップが完了しました');
});

test('setup is one-shot: /setup now redirects to /login', async ({ page }) => {
  await page.goto('/setup');
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
});

test('login: wrong password shows login-error and keeps the email; correct → /projects', async ({ page }) => {
  await page.goto('/login');
  for (const id of ['login-logo', 'login-title', 'login-email', 'login-password', 'login-submit', 'login-forgot-password']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await page.getByTestId('login-email').fill(ADMIN.email);
  await page.getByTestId('login-password').fill('wrong-password-123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toBeVisible();
  await expect(page.getByTestId('login-email')).toHaveValue(ADMIN.email);

  await page.getByTestId('login-password').fill(ADMIN.password);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByTestId('global-header')).toBeVisible();
  await expect(page.getByTestId('user-menu-toggle')).toContainText(ADMIN.displayName);
  await expect(page.getByTestId('nav-admin-users')).toBeVisible();

  // logged-in users visiting /login or / are sent to /projects
  await page.goto('/login');
  await expect(page).toHaveURL(/\/projects$/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/projects$/);

  fs.mkdirSync(path.dirname(ADMIN_STATE), { recursive: true });
  await page.context().storageState({ path: ADMIN_STATE });
});
