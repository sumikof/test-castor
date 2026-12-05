// S-18/S-19 admin user management (create / edit / role change / password reset) and
// S-20 profile (password change) + logout. Profile and logout use a separately seeded user in a
// fresh browser context so the shared admin session (storageState) is never invalidated.
import { test, expect, type Page } from '@playwright/test';
import { ADMIN, uid } from './helpers/env';
import { seedUser } from './helpers/api';

test.describe.configure({ mode: 'serial' });

const settle = (page: Page) => page.waitForTimeout(150);
const EMPTY_STATE = { cookies: [], origins: [] };

async function apiLoginStatus(page: Page, email: string, password: string): Promise<number> {
  // fresh request (no cookies) with an explicit body
  const r = await page.request.post('/api/v1/auth/login', { data: { email, password }, headers: { cookie: '' } });
  return r.status();
}

async function uiLogin(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
}

let created = { id: '', email: '', name: '' };

test('user list: title, table, "you" marker on the current admin row', async ({ page }) => {
  await page.goto('/projects');
  await page.getByTestId('nav-admin-users').click();
  await expect(page).toHaveURL(/\/admin\/users$/);
  await expect(page.getByTestId('user-list-title')).toBeVisible();
  await expect(page.getByTestId('user-table')).toBeVisible();
  await expect(page.getByTestId('user-row-current')).toHaveCount(1);
  const me = page.locator('[data-testid^="user-row-"]', { has: page.getByTestId('user-row-current') });
  await expect(me).toContainText(ADMIN.email);
  await expect(me.locator('[data-testid^="user-role-"]')).toContainText('管理者');
});

test('create user: client validation, then success → toast and new row', async ({ page }) => {
  await page.goto('/admin/users');
  await page.getByTestId('user-add-button').click();
  await expect(page.getByTestId('user-create-dialog')).toBeVisible();
  await expect(page.getByTestId('user-role-select')).toHaveValue('editor'); // default role on create
  // cancel closes the dialog
  await page.getByTestId('user-dialog-cancel').click();
  await expect(page.getByTestId('user-create-dialog')).toHaveCount(0);

  await page.getByTestId('user-add-button').click();
  await expect(page.getByTestId('user-create-dialog')).toBeVisible();
  await page.getByTestId('user-email-input').fill('not-an-email');
  await page.getByTestId('user-email-input').blur();
  await expect(page.getByTestId('user-email-error')).not.toBeEmpty();

  created = { id: '', email: `${uid('ui-admin-made')}@example.com`, name: uid('Made By UI ') };
  await page.getByTestId('user-email-input').fill(created.email);
  await page.getByTestId('user-display-name-input').fill(created.name);
  await page.getByTestId('user-role-select').selectOption('editor');
  await page.getByTestId('user-password-input').fill('Ui-Created-Pass-1');
  await page.getByTestId('user-dialog-submit-create').click({ force: true });
  await expect(page).toHaveURL(/\/admin\/users/);
  await expect(page.getByTestId('toast')).toContainText(`ユーザー「${created.name}」を追加しました`);
  const row = page.locator('[data-testid^="user-row-"]', { hasText: created.email });
  await expect(row).toHaveCount(1);
  created.id = (await row.getAttribute('data-testid'))!.replace('user-row-', '');
  await expect(page.getByTestId(`user-role-${created.id}`)).toContainText('編集者');
  await expect(page.getByTestId(`user-last-login-${created.id}`)).toHaveText('—');
  expect(await apiLoginStatus(page, created.email, 'Ui-Created-Pass-1')).toBe(200);
});

test('create user with a duplicate email → server error in the dialog', async ({ page }) => {
  await page.goto('/admin/users');
  await page.getByTestId('user-add-button').click();
  await page.getByTestId('user-email-input').fill(created.email);
  await page.getByTestId('user-display-name-input').fill('Dup');
  await page.getByTestId('user-password-input').fill('Ui-Created-Pass-1');
  await page.getByTestId('user-dialog-submit-create').click({ force: true });
  await expect(page.getByTestId('user-create-dialog')).toBeVisible();
  await expect(page.getByTestId('user-email-error')).toContainText('既に使用されています');
});

test('edit user: email read-only, display name + role change (warning shown) → toast and new role', async ({ page }) => {
  await page.goto('/admin/users');
  await page.getByTestId(`user-display-name-${created.id}`).click();
  await expect(page.getByTestId('user-edit-dialog')).toBeVisible();
  await expect(page.getByTestId('user-email-readonly')).toHaveText(created.email);
  await expect(page.getByTestId('user-role-change-warning')).toBeHidden();
  await page.getByTestId('user-role-select').selectOption('viewer');
  await expect(page.getByTestId('user-role-change-warning')).toBeVisible();
  await page.getByTestId('user-role-select').selectOption('editor');
  await expect(page.getByTestId('user-role-change-warning')).toBeHidden();
  await page.getByTestId('user-role-select').selectOption('viewer');
  created.name = uid('Renamed ');
  await page.getByTestId('user-display-name-input').fill(created.name);
  await page.getByTestId('user-dialog-submit-edit').click({ force: true });
  await expect(page.getByTestId('toast')).toContainText(`${created.name} のロールを 閲覧者 に変更しました`);
  await expect(page.getByTestId(`user-role-${created.id}`)).toContainText('閲覧者');
  await expect(page.getByTestId(`user-display-name-${created.id}`)).toHaveText(created.name);
});

test('edit display name only → generic update toast', async ({ page }) => {
  await page.goto(`/admin/users`);
  await page.getByTestId(`user-display-name-${created.id}`).click();
  await expect(page.getByTestId('user-edit-dialog')).toBeVisible();
  created.name = uid('Renamed again ');
  await page.getByTestId('user-display-name-input').fill(created.name);
  await page.getByTestId('user-dialog-submit-edit').click({ force: true });
  await expect(page.getByTestId('toast')).toContainText('ユーザー情報を更新しました');
  await expect(page.getByTestId(`user-display-name-${created.id}`)).toHaveText(created.name);
});

test('own row: role select is disabled (cannot change own role)', async ({ page }) => {
  await page.goto('/admin/users');
  const me = page.locator('[data-testid^="user-row-"]', { has: page.getByTestId('user-row-current') });
  await me.locator('[data-testid^="user-display-name-"]').click();
  await expect(page.getByTestId('user-edit-dialog')).toBeVisible();
  await expect(page.getByTestId('user-role-select')).toBeDisabled();
  await page.getByTestId('user-dialog-cancel').click();
  await expect(page.getByTestId('user-edit-dialog')).toHaveCount(0);
});

test('password reset: inline form → toast; old password stops working, new one works', async ({ page }) => {
  await page.goto('/admin/users');
  await page.getByTestId(`user-display-name-${created.id}`).click();
  await expect(page.getByTestId('user-edit-dialog')).toBeVisible();
  await page.getByTestId('user-password-reset-button').click();
  await expect(page.getByTestId('user-reset-password-input')).toBeVisible();
  await page.getByTestId('user-reset-password-input').fill('Reset-By-Admin-1');
  await page.getByTestId('user-reset-password-submit').click({ force: true });
  await expect(page.getByTestId('toast')).toContainText(`${created.name} のパスワードをリセットしました`);
  expect(await apiLoginStatus(page, created.email, 'Ui-Created-Pass-1')).toBe(401);
  expect(await apiLoginStatus(page, created.email, 'Reset-By-Admin-1')).toBe(200);
});

test('profile: shows the user; wrong current password and mismatched confirmation show errors; success toast; logout; new password works', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await adminPage.goto('/projects');
  const u = await seedUser(adminCtx, 'editor');
  await adminCtx.close();

  const ctx = await browser.newContext({ storageState: EMPTY_STATE });
  const page = await ctx.newPage();
  await uiLogin(page, u.email, u.password);
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByTestId('nav-admin-users')).toHaveCount(0);

  await page.getByTestId('user-menu-toggle').click();
  await page.getByTestId('user-menu-profile').click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByTestId('profile-title')).toBeVisible();
  await expect(page.getByTestId('profile-email')).toHaveText(u.email);
  await expect(page.getByTestId('profile-display-name')).toHaveText(u.display_name);
  await expect(page.getByTestId('profile-role')).toHaveText('編集者');
  await expect(page.getByTestId('password-change-form')).toBeVisible();

  // mismatching confirmation is caught client-side
  await page.getByTestId('password-new-input').fill('Profile-New-Pass-1');
  await page.getByTestId('password-confirm-input').fill('Profile-New-Pass-2');
  await page.getByTestId('password-confirm-input').blur();
  await expect(page.getByTestId('password-confirm-error')).toContainText('パスワードが一致しません');

  // wrong current password → server error, password unchanged
  await page.getByTestId('password-current-input').fill('wrong-current-1');
  await page.getByTestId('password-confirm-input').fill('Profile-New-Pass-1');
  await page.getByTestId('password-confirm-input').blur();
  await expect(page.getByTestId('password-confirm-error')).toBeEmpty();
  await page.getByTestId('password-change-submit').click({ force: true });
  await expect(page.getByTestId('password-current-error')).toContainText('現在のパスワードが正しくありません');

  // success
  await page.getByTestId('password-current-input').fill(u.password);
  await page.getByTestId('password-new-input').fill('Profile-New-Pass-1');
  await page.getByTestId('password-confirm-input').fill('Profile-New-Pass-1');
  await page.getByTestId('password-confirm-input').blur();
  await page.getByTestId('password-change-submit').click({ force: true });
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByTestId('toast')).toContainText('パスワードを変更しました。他の端末では再ログインが必要です');
  // the current session survives the change
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/projects$/);

  // logout
  await page.getByTestId('user-menu-toggle').click();
  await page.getByTestId('user-menu-logout').click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/login/);

  // old password fails in the UI, new password works
  await uiLogin(page, u.email, u.password);
  await expect(page.getByTestId('login-error')).toBeVisible();
  await page.getByTestId('login-password').fill('Profile-New-Pass-1');
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(/\/projects$/);
  await ctx.close();
});

test('roles: editor has no admin/tokens navigation and gets 403 on /admin/users; viewer cannot create or bulk-select', async ({ browser }) => {
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await adminPage.goto('/projects');
  const editor = await seedUser(adminCtx, 'editor');
  const viewer = await seedUser(adminCtx, 'viewer');
  const { seedProject, seedTestCase } = await import('./helpers/api');
  const p = await seedProject(adminCtx, uid('Roles UI '));
  const tc = await seedTestCase(adminCtx, p.id);
  await adminCtx.close();

  const ectx = await browser.newContext({ storageState: EMPTY_STATE });
  const e = await ectx.newPage();
  await uiLogin(e, editor.email, editor.password);
  await expect(e).toHaveURL(/\/projects$/);
  await expect(e.getByTestId('nav-admin-users')).toHaveCount(0);
  await e.goto('/admin/users');
  await expect(e.getByTestId('page-403-title')).toBeVisible();
  await e.goto(`/projects/${p.id}/testcases`);
  await expect(e.getByTestId('nav-tokens')).toHaveCount(0);
  await expect(e.getByTestId('btn-create-testcase')).toBeVisible();
  await ectx.close();

  const vctx = await browser.newContext({ storageState: EMPTY_STATE });
  const v = await vctx.newPage();
  await uiLogin(v, viewer.email, viewer.password);
  await expect(v).toHaveURL(/\/projects$/);
  await v.goto(`/projects/${p.id}/testcases`);
  await expect(v.getByTestId(`testcase-row-${tc.id}`)).toBeVisible();
  await expect(v.getByTestId('btn-create-testcase')).toHaveCount(0);
  await expect(v.locator('input[type="checkbox"]')).toHaveCount(0);
  await v.goto(`/projects/${p.id}/testcases/${tc.id}`);
  await expect(v.getByTestId('testcase-title')).toHaveText(tc.title);
  await expect(v.getByTestId('btn-edit')).toHaveCount(0);
  // viewers see the status as a read-only badge, not a select
  await expect(v.getByTestId('select-status')).toHaveText('draft');
  await expect(v.locator('select[data-testid="select-status"]')).toHaveCount(0);
  await vctx.close();
});
