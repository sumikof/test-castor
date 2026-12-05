// Progressive enhancement: core forms must work with JavaScript DISABLED (plain HTML form posts,
// full-page dialogs, server-side validation). Uses its own browser context (fresh login of the
// admin, which creates an additional session and does not affect the shared one).
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { ADMIN, uid } from './helpers/env';

test.describe.configure({ mode: 'serial' });

let ctx: BrowserContext;
let page: Page;
let pid = '';
let tcId = '';

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({ javaScriptEnabled: false, storageState: { cookies: [], origins: [] } });
  page = await ctx.newPage();
});
test.afterAll(async () => { await ctx?.close(); });

test('[no-js] login: wrong password re-renders with an error, correct password → /projects', async () => {
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/login/);
  await page.getByTestId('login-email').fill(ADMIN.email);
  await page.getByTestId('login-password').fill('wrong-password-nojs');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toBeVisible();
  await expect(page.getByTestId('login-email')).toHaveValue(ADMIN.email);
  await page.getByTestId('login-password').fill(ADMIN.password);
  await page.getByTestId('login-submit').click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByTestId('global-header')).toBeVisible();
});

test('[no-js] create project: full-page dialog at /projects/new, server validation, then create → toast + row', async () => {
  await page.goto('/projects');
  await page.getByTestId('project-create-button').click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await expect(page.getByTestId('project-create-dialog')).toBeVisible();
  // empty name → server-side error
  await page.getByTestId('project-create-submit').click();
  await expect(page.getByTestId('project-create-dialog')).toBeVisible();
  await expect(page.getByTestId('project-name-error')).not.toBeEmpty();

  const name = uid('NoJS Project ');
  await page.getByTestId('project-name-input').fill(name);
  await page.getByTestId('project-create-submit').click();
  await expect(page).toHaveURL(/\/projects(\?|$)/);
  await expect(page.getByTestId('toast')).toContainText('プロジェクトを作成しました');
  const link = page.locator('[data-testid^="project-name-"]', { hasText: name });
  await expect(link).toHaveCount(1);
  pid = (await link.getAttribute('data-testid'))!.replace('project-name-', '');
});

test('[no-js] create test case: server validation for empty title, then success → detail page', async () => {
  await page.goto(`/projects/${pid}/testcases`);
  await page.getByTestId('btn-create-testcase').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/new$`));
  await expect(page.getByTestId('testcase-create-form')).toBeVisible();
  await page.getByTestId('input-target').fill('com.example.NoJs#run');
  await page.getByTestId('select-category').selectOption('abnormal');
  await page.getByTestId('textarea-given').fill('JS が無効');
  await page.getByTestId('textarea-when').fill('フォームを送信する');
  await page.getByTestId('textarea-then').fill('サーバーで検証される');
  await page.getByTestId('btn-create').click();
  await expect(page.getByTestId('testcase-create-form')).toBeVisible();
  await expect(page.getByTestId('error-title')).not.toBeEmpty();
  // entered values are kept on re-render
  await expect(page.getByTestId('input-target')).toHaveValue('com.example.NoJs#run');
  await expect(page.getByTestId('textarea-then')).toHaveValue('サーバーで検証される');

  await page.getByTestId('input-title').fill('JS 無効でも作成できる');
  await page.getByTestId('btn-create').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/[0-9a-f-]{36}`));
  tcId = page.url().match(/testcases\/([0-9a-f-]{36})/)![1]!;
  await expect(page.getByTestId('toast')).toContainText('テストケースを作成しました');
  await expect(page.getByTestId('testcase-title')).toHaveText('JS 無効でも作成できる');
  await expect(page.getByTestId('display-category')).toHaveText('異常系');
  await expect(page.getByTestId('display-version')).toContainText('1');
});

test('[no-js] status change: select + submit → confirmation page → confirm → approved', async () => {
  await page.goto(`/projects/${pid}/testcases/${tcId}`);
  await page.getByTestId('select-status').selectOption('approved');
  await page.getByTestId('status-select-form').locator('button[type="submit"]').click();
  await expect(page.getByTestId('btn-dialog-confirm')).toBeVisible();
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/${tcId}`));
  await expect(page.getByTestId('toast')).toContainText('テストケースを承認しました');
  await expect(page.getByTestId('select-status')).toHaveValue('approved');
});

test('[no-js] list filters work as a plain GET form', async () => {
  await page.goto(`/projects/${pid}/testcases`);
  await expect(page.getByTestId(`testcase-row-${tcId}`)).toBeVisible();
  await page.getByTestId('filter-status').selectOption('draft');
  await page.getByTestId('btn-apply-filters').click();
  await expect(page).toHaveURL(/status=draft/);
  await expect(page.getByTestId('testcase-count')).toHaveText('0');
  await page.getByTestId('filter-status').selectOption('approved');
  await page.getByTestId('btn-apply-filters').click();
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
});

test('[no-js] profile password change: mismatched confirmation is rejected by the server (SC-26)', async () => {
  await page.goto('/profile');
  await page.getByTestId('password-current-input').fill(ADMIN.password);
  await page.getByTestId('password-new-input').fill('NoJs-Mismatch-Pass-1');
  await page.getByTestId('password-confirm-input').fill('NoJs-Mismatch-Pass-2');
  await page.getByTestId('password-change-submit').click();
  await expect(page).toHaveURL(/\/profile/);
  await expect(page.getByTestId('password-confirm-error')).toContainText('パスワードが一致しません');
  await expect(page.getByTestId('toast')).toHaveCount(0);
  // the password did not change: the session still works and nothing was logged out
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/projects$/);
});
