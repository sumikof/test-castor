// Main admin/editor journey through the browser (JS enabled):
// project list → create project → create test case (steps/params/tags) → list + filters →
// detail tabs → edit (incl. OCC conflict) → status change confirm → bulk → tokens issue/revoke.
import { test, expect, type Page } from '@playwright/test';
import { uid } from './helpers/env';
import { apiGet, apiPatch, seedTestCase } from './helpers/api';

test.describe.configure({ mode: 'serial' });

const projectName = uid('Journey Project ');
let pid = '';
let tcId = '';

/**
 * Human-speed pause after an in-page list update: interacting within the same few milliseconds
 * as a partial page swap is not a realistic user action (legacy HTMX attaches handlers on settle).
 */
async function settle(page: Page) {
  await page.waitForTimeout(150);
}

async function toast(page: Page) {
  const t = page.getByTestId('toast');
  await expect(t).toBeVisible();
  return t;
}

test('project list shows the project table / empty state and the create button for admins', async ({ page }) => {
  await page.goto('/projects');
  await expect(page.getByTestId('page-title')).toBeVisible();
  await expect(page.getByTestId('global-nav')).toBeVisible();
  await expect(page.getByTestId('nav-projects')).toBeVisible();
  await expect(page.getByTestId('project-create-button')).toBeVisible();
  const table = page.getByTestId('project-table');
  const empty = page.getByTestId('project-empty-state');
  await expect(table.or(empty)).toBeVisible();
});

test('create project dialog: validation, cancel, then create → toast + new row', async ({ page }) => {
  await page.goto('/projects');
  await page.getByTestId('project-create-button').click();
  const dialog = page.getByTestId('project-create-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('project-create-dialog-title')).toBeVisible();

  // cancel closes the dialog
  await page.getByTestId('project-create-cancel').click();
  await expect(page.getByTestId('project-create-dialog')).toHaveCount(0);

  await page.getByTestId('project-create-button').click();
  await expect(page.getByTestId('project-create-dialog')).toBeVisible();
  // invalid URL is rejected (client- or server-side), dialog stays open with an error
  await page.getByTestId('project-name-input').fill(projectName);
  await page.getByTestId('project-repo-input').fill('not a url');
  await page.getByTestId('project-repo-input').blur();
  await page.getByTestId('project-create-submit').click({ force: true });
  await expect(page.getByTestId('project-repo-error')).not.toBeEmpty();
  await expect(page.getByTestId('project-create-dialog')).toBeVisible();

  await page.getByTestId('project-repo-input').fill('https://github.com/example/journey');
  await page.getByTestId('project-repo-input').blur();
  await page.getByTestId('project-create-submit').click();
  await expect(page).toHaveURL(/\/projects(\?|$)/);
  await expect(await toast(page)).toContainText('プロジェクトを作成しました');
  const link = page.locator('[data-testid^="project-name-"]', { hasText: projectName });
  await expect(link).toBeVisible();
  pid = (await link.getAttribute('data-testid'))!.replace('project-name-', '');
  await expect(page.getByTestId(`project-repo-${pid}`)).toContainText('https://github.com/example/journey');
  await expect(page.getByTestId(`project-testcase-count-${pid}`)).toHaveText('0');
});

test('project → empty test case list → create test case with params and tags', async ({ page }) => {
  await page.goto('/projects');
  await page.getByTestId(`project-name-${pid}`).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases$`));
  await expect(page.getByTestId('project-name')).toHaveText(projectName);
  await expect(page.getByTestId('project-context-header')).toBeVisible();
  await expect(page.getByTestId('empty-state')).toBeVisible();
  await expect(page.getByTestId('testcase-count')).toHaveText('0');

  await page.getByTestId('btn-create-testcase').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/new$`));
  await expect(page.getByTestId('testcase-create-form')).toBeVisible();

  await page.getByTestId('input-title').fill('有効期限切れカードで決済を試みる');
  await page.getByTestId('input-target').fill('com.example.PaymentService#charge');
  await page.getByTestId('select-category').selectOption('boundary');
  await page.getByTestId('textarea-given').fill('有効期限切れのカードが登録済み');
  await page.getByTestId('textarea-when').fill('charge(1000) を呼び出す');
  await page.getByTestId('textarea-then').fill('CardExpired エラーが返る');

  // parameters: first an invalid JSON row → server-side error, values kept
  await page.getByTestId('btn-param-add').click();
  await page.getByTestId('param-name-0').fill('expired');
  await page.getByTestId('param-inputs-0').fill('{not json');
  await page.getByTestId('param-expected-0').fill('error');
  // tags via Enter and via the add button
  await page.getByTestId('input-tags').fill('smoke');
  await page.getByTestId('input-tags').press('Enter');
  await page.getByTestId('input-tags').fill('payment');
  await page.getByTestId('btn-tag-add').click();
  await expect(page.getByTestId('tag-smoke')).toBeVisible();
  await expect(page.getByTestId('tag-payment')).toBeVisible();

  await page.getByTestId('btn-create').click();
  await expect(page.getByTestId('error-param-inputs-0')).not.toBeEmpty();
  await expect(page.getByTestId('input-title')).toHaveValue('有効期限切れカードで決済を試みる');
  await expect(page.getByTestId('tag-smoke')).toBeVisible();

  await page.getByTestId('param-inputs-0').fill('{"month": 1, "year": 2020}');
  await page.getByTestId('btn-param-add').click();
  await page.getByTestId('param-inputs-1').fill('{"month": 12, "year": 2019}');
  await page.getByTestId('param-expected-1').fill('error');
  await page.getByTestId('btn-create').click();

  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/[0-9a-f-]{36}`));
  tcId = page.url().match(/testcases\/([0-9a-f-]{36})/)![1]!;
  await expect(await toast(page)).toContainText('テストケースを作成しました');
  await expect(page.getByTestId('testcase-title')).toHaveText('有効期限切れカードで決済を試みる');
  await expect(page.getByTestId('display-target')).toHaveText('com.example.PaymentService#charge');
  await expect(page.getByTestId('display-category')).toHaveText('境界値');
  await expect(page.getByTestId('display-given')).toHaveText('有効期限切れのカードが登録済み');
  await expect(page.getByTestId('display-when')).toHaveText('charge(1000) を呼び出す');
  await expect(page.getByTestId('display-then')).toHaveText('CardExpired エラーが返る');
  await expect(page.getByTestId('param-display-row-0')).toContainText('expired');
  await expect(page.getByTestId('param-display-row-1')).toBeVisible();
  await expect(page.getByTestId('display-tag-smoke')).toBeVisible();
  await expect(page.getByTestId('display-tag-payment')).toBeVisible();
  await expect(page.getByTestId('display-version')).toContainText('1');
  await expect(page.getByTestId('display-ownership')).toContainText('human');
  await expect(page.getByTestId('display-origin')).toHaveText('manual');
  await expect(page.getByTestId('select-status')).toHaveValue('draft');

  // persisted as structured data
  const api = await apiGet(page.context(), `/api/v1/projects/${pid}/testcases/${tcId}`);
  expect(api.status, JSON.stringify(api.body)).toBe(200);
  expect(api.body.parameters).toEqual([
    { name: 'expired', inputs: { month: 1, year: 2020 }, expected: 'error' },
    { inputs: { month: 12, year: 2019 }, expected: 'error' },
  ]);
  expect(api.body.metadata).toEqual({ tags: ['smoke', 'payment'] });
  expect(api.body.category).toBe('boundary');
});

test('client-side validation on create: required title/GWT block submission', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases/new`);
  await page.getByTestId('input-title').fill('');
  await page.getByTestId('btn-create').click({ force: true });
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/new$`));
  await expect(page.getByTestId('btn-cancel')).toBeVisible();
  await page.getByTestId('btn-cancel').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases$`));
});

test('list: rows, columns, filters (status/category/target), clear, empty-filtered', async ({ page }) => {
  const ctx = page.context();
  await page.goto('/projects'); // establish csrf cookie in this context
  const approved = await seedTestCase(ctx, pid, { title: 'Approved one', status: 'approved', category: 'normal', target: 'com.example.Other#x' });
  const abnormal = await seedTestCase(ctx, pid, { title: 'Abnormal one', category: 'abnormal' });

  await page.goto(`/projects/${pid}/testcases`);
  await expect(page.getByTestId('testcase-table')).toBeVisible();
  for (const th of ['th-title', 'th-target', 'th-category', 'th-status', 'th-updated']) await expect(page.getByTestId(th)).toBeVisible();
  await expect(page.getByTestId('testcase-count')).toHaveText('3');
  await expect(page.getByTestId(`testcase-row-${tcId}`)).toBeVisible();
  await expect(page.getByTestId(`cell-title-${tcId}`)).toHaveText('有効期限切れカードで決済を試みる');
  await expect(page.getByTestId(`cell-target-${tcId}`)).toHaveText('com.example.PaymentService#charge');
  await expect(page.getByTestId(`cell-status-${approved.id}`)).toHaveText('approved');
  await expect(page.getByTestId(`cell-ownership-${tcId}`)).toBeVisible();
  await expect(page.getByTestId(`badge-drift-${tcId}`)).toHaveCount(0);

  await page.getByTestId('filter-status').selectOption('approved');
  await expect(page).toHaveURL(/status=approved/);
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
  await expect(page.getByTestId(`testcase-row-${approved.id}`)).toBeVisible();
  await expect(page.getByTestId(`testcase-row-${tcId}`)).toHaveCount(0);

  await page.getByTestId('btn-clear-filters').click();
  await expect(page.getByTestId('testcase-count')).toHaveText('3');
  await expect(page.getByTestId('filter-status')).toHaveValue('all');
  await settle(page);

  await page.getByTestId('filter-category').selectOption('abnormal');
  await expect(page).toHaveURL(/category=abnormal/);
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
  await expect(page.getByTestId(`testcase-row-${abnormal.id}`)).toBeVisible();
  await page.getByTestId('btn-clear-filters').click();
  await expect(page.getByTestId('testcase-count')).toHaveText('3');
  await settle(page);

  await page.getByTestId('filter-target').fill('PaymentService');
  await page.getByTestId('filter-target').press('Enter');
  await expect(page).toHaveURL(/target=PaymentService/);
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
  await expect(page.getByTestId(`testcase-row-${tcId}`)).toBeVisible();

  await page.getByTestId('btn-clear-filters').click();
  await expect(page.getByTestId('testcase-count')).toHaveText('3');
  await settle(page);
  await page.getByTestId('filter-ownership').selectOption('machine');
  await expect(page.getByTestId('empty-state-filtered')).toBeVisible();
  await expect(page.getByTestId('testcase-count')).toHaveText('0');

  // filters are reflected in (and restored from) the URL
  await page.goto(`/projects/${pid}/testcases?status=approved`);
  await expect(page.getByTestId('filter-status')).toHaveValue('approved');
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
});

test('pagination: next page and back-to-top', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases?limit=2`);
  await expect(page.getByTestId('pagination')).toBeVisible();
  await expect(page.locator('[data-testid^="testcase-row-"]')).toHaveCount(2);
  await expect(page.getByTestId('link-back-to-top')).toHaveCount(0);
  await page.getByTestId('btn-next-page').click();
  await expect(page).toHaveURL(/cursor=/);
  await expect(page.locator('[data-testid^="testcase-row-"]')).toHaveCount(1);
  await expect(page.getByTestId('link-back-to-top')).toBeVisible();
  await page.getByTestId('link-back-to-top').click();
  await expect(page.locator('[data-testid^="testcase-row-"]')).toHaveCount(2);
});

test('detail tabs: basic info, gherkin, history, diff (no drift), identities', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases`);
  await page.getByTestId(`cell-title-${tcId}`).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/testcases/${tcId}$`));
  await expect(page.getByTestId('tab-bar')).toBeVisible();
  await expect(page.getByTestId('breadcrumb')).toBeVisible();
  await expect(page.getByTestId('testcase-basic-info')).toBeVisible();

  await page.getByTestId('tab-gherkin').click();
  await expect(page.getByTestId('gherkin-tab-content')).toBeVisible();
  await expect(page.getByTestId('gherkin-feature')).toContainText('Feature: com.example.PaymentService#charge');
  await expect(page.getByTestId('gherkin-scenario-outline')).toContainText('有効期限切れカードで決済を試みる');
  await expect(page.getByTestId('gherkin-given')).toContainText('Given 有効期限切れのカードが登録済み');
  await expect(page.getByTestId('gherkin-when')).toContainText('When charge(1000) を呼び出す');
  await expect(page.getByTestId('gherkin-then')).toContainText('Then CardExpired エラーが返る');
  await expect(page.getByTestId('gherkin-examples')).toBeVisible();
  await expect(page.getByTestId('btn-copy-gherkin')).toBeVisible();
  await expect(page).toHaveURL(/tab=gherkin/);

  await page.getByTestId('tab-history').click();
  await expect(page.getByTestId('history-tab-content')).toBeVisible();
  await expect(page.getByTestId('history-entry')).toHaveCount(1);
  await expect(page.getByTestId('history-action')).toHaveText('作成');
  await expect(page.getByTestId('history-actor')).toBeVisible();
  await expect(page.getByTestId('history-datetime')).toBeVisible();

  await page.getByTestId('tab-diff').click();
  await expect(page.getByTestId('diff-tab-content')).toBeVisible();
  await expect(page.getByTestId('diff-no-drift')).toBeVisible();
  await expect(page.getByTestId('canonical-given')).toHaveText('有効期限切れのカードが登録済み');
  await expect(page.getByTestId('btn-accept-fingerprint')).toHaveCount(0);

  await page.getByTestId('tab-identities').click();
  await expect(page.getByTestId('identity-tab-content')).toBeVisible();
  await expect(page.getByTestId('identity-empty')).toBeVisible();

  // deep links work without client-side navigation
  await page.goto(`/projects/${pid}/testcases/${tcId}?tab=history`);
  await expect(page.getByTestId('history-tab-content')).toBeVisible();
  await page.goto(`/projects/${pid}/testcases/${tcId}?tab=gherkin`);
  await expect(page.getByTestId('gherkin-tab-content')).toBeVisible();
});

test('edit: save → version 2 and history; OCC conflict banner when someone else saved first', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases/${tcId}`);
  await page.getByTestId('btn-edit').click();
  await expect(page.getByTestId('testcase-edit-form')).toBeVisible();
  await expect(page.getByTestId('edit-display-version')).toContainText('1');
  await expect(page.getByTestId('edit-input-title')).toHaveValue('有効期限切れカードで決済を試みる');
  await expect(page.getByTestId('edit-tag-smoke')).toBeVisible();
  await page.getByTestId('edit-input-title').fill('有効期限切れカードで決済を試みる(編集済)');
  await page.getByTestId('edit-btn-save').click();
  await expect(await toast(page)).toContainText('テストケースを更新しました');
  await expect(page.getByTestId('testcase-title')).toHaveText('有効期限切れカードで決済を試みる(編集済)');
  await expect(page.getByTestId('display-version')).toContainText('2');
  // the edit kept params/tags
  await expect(page.getByTestId('display-tag-payment')).toBeVisible();
  await expect(page.getByTestId('param-display-row-1')).toBeVisible();

  // OCC: open the editor, someone else updates via API, then save → conflict banner
  await page.getByTestId('btn-edit').click();
  await expect(page.getByTestId('edit-display-version')).toContainText('2');
  await page.getByTestId('edit-textarea-then').fill('my concurrent change');
  const other = await apiPatch(page.context(), `/api/v1/projects/${pid}/testcases/${tcId}`, { given: 'changed by someone else' }, { 'if-match': '"2"' });
  expect(other.status).toBe(200);
  await page.getByTestId('edit-btn-save').click();
  await expect(page.getByTestId('occ-conflict-banner')).toBeVisible();
  await expect(page.getByTestId('testcase-edit-form')).toBeVisible();
  await page.getByTestId('btn-reload-latest').click();
  await expect(page.getByTestId('edit-display-version')).toContainText('3');
  await expect(page.getByTestId('edit-textarea-given')).toHaveValue('changed by someone else');
  await page.getByTestId('edit-textarea-then').fill('my change after reload');
  await page.getByTestId('edit-btn-save').click();
  await expect(await toast(page)).toBeVisible();
  await expect(page.getByTestId('display-then')).toHaveText('my change after reload');
  await expect(page.getByTestId('display-version')).toContainText('4');

  await page.getByTestId('tab-history').click();
  await expect(page.getByTestId('history-entry')).toHaveCount(4);
  await expect(page.getByTestId('history-delta-field').first()).toBeVisible();
});

test('edit cancel leaves the test case unchanged', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases/${tcId}`);
  await page.getByTestId('btn-edit').click();
  await page.getByTestId('edit-input-title').fill('should not be saved');
  await page.getByTestId('edit-btn-cancel').click();
  await expect(page.getByTestId('testcase-title')).toHaveText('有効期限切れカードで決済を試みる(編集済)');
});

test('status change with confirmation: approve → revert → archive → restore', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases/${tcId}`);
  await page.getByTestId('select-status').selectOption('approved');
  await expect(page.getByTestId('dialog-confirm-approve')).toBeVisible();
  // cancel keeps draft
  await page.getByTestId('btn-dialog-cancel').click();
  await expect(page.getByTestId('dialog-confirm-approve')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('select-status')).toHaveValue('draft');

  await page.getByTestId('select-status').selectOption('approved');
  await expect(page.getByTestId('dialog-confirm-approve')).toBeVisible();
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(await toast(page)).toContainText('テストケースを承認しました');
  await expect(page.getByTestId('select-status')).toHaveValue('approved');

  await page.getByTestId('select-status').selectOption('draft');
  await expect(page.getByTestId('dialog-confirm-revert')).toBeVisible();
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(await toast(page)).toContainText('下書きに戻しました');
  await expect(page.getByTestId('select-status')).toHaveValue('draft');

  await page.getByTestId('btn-archive').click();
  await expect(page.getByTestId('dialog-confirm-archive')).toBeVisible();
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(await toast(page)).toContainText('アーカイブしました');
  await expect(page.getByTestId('select-status')).toHaveValue('archived');
  await expect(page.getByTestId('btn-edit')).toHaveCount(0);
  await expect(page.getByTestId('btn-restore')).toBeVisible();
  // archived → approved is not offered
  await expect(page.getByTestId('select-status').locator('option[value="approved"]')).toHaveCount(0);

  await page.getByTestId('btn-restore').click();
  await expect(page.getByTestId('dialog-confirm-restore')).toBeVisible();
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(await toast(page)).toContainText('復帰しました');
  await expect(page.getByTestId('select-status')).toHaveValue('draft');
});

test('status change with a stale version shows the OCC conflict toast', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases/${tcId}`);
  await page.getByTestId('select-status').selectOption('approved');
  await expect(page.getByTestId('dialog-confirm-approve')).toBeVisible();
  const cur = await apiGet(page.context(), `/api/v1/projects/${pid}/testcases/${tcId}`);
  const bump = await apiPatch(page.context(), `/api/v1/projects/${pid}/testcases/${tcId}`, { when: 'bumped' }, { 'if-match': `"${cur.body.version}"` });
  expect(bump.status).toBe(200);
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(await toast(page)).toContainText('更新が競合しました');
  await expect(page.getByTestId('select-status')).toHaveValue('draft');
});

test('bulk operation: select rows → approve via confirm dialog → toast and statuses updated', async ({ page }) => {
  const ctx = page.context();
  await page.goto(`/projects/${pid}/testcases`);
  const a = await seedTestCase(ctx, pid, { title: 'Bulk A' });
  const b = await seedTestCase(ctx, pid, { title: 'Bulk B' });
  await page.reload();

  await expect(page.getByTestId('bulk-bar')).toBeVisible();
  await expect(page.getByTestId('btn-bulk-action')).toBeDisabled();
  await page.getByTestId(`checkbox-row-${a.id}`).check();
  await page.getByTestId(`checkbox-row-${b.id}`).check();
  await expect(page.getByTestId('selected-count')).toContainText('2');
  await expect(page.getByTestId('btn-bulk-action')).toBeEnabled();
  await page.getByTestId('btn-bulk-action').click();
  await page.getByTestId('bulk-action-approve').click();
  await expect(page.getByTestId('bulk-confirm-dialog')).toBeVisible();
  await expect(page.getByTestId('bulk-confirm-title')).toBeVisible();
  await expect(page.getByTestId('bulk-confirm-count')).toContainText('2');
  await expect(page.getByTestId('bulk-confirm-warning-ownership')).toBeVisible();
  await page.getByTestId('bulk-confirm-execute').click();
  await expect(await toast(page)).toContainText('2件');
  await expect(page.getByTestId(`cell-status-${a.id}`)).toHaveText('approved');
  await expect(page.getByTestId(`cell-status-${b.id}`)).toHaveText('approved');

  // select-all + archive, then cancel leaves everything as is
  await page.getByTestId('checkbox-select-all').check();
  const rows = await page.locator('[data-testid^="checkbox-row-"]').count();
  await expect(page.getByTestId('selected-count')).toContainText(String(rows));
  await page.getByTestId('btn-bulk-action').click();
  await page.getByTestId('bulk-action-archive').click();
  await expect(page.getByTestId('bulk-confirm-warning-archive')).toBeVisible();
  await page.getByTestId('bulk-confirm-cancel').click();
  await expect(page.getByTestId('bulk-confirm-dialog')).toHaveCount(0);
  await expect(page.getByTestId(`cell-status-${a.id}`)).toHaveText('approved');

  // archive just A, then restore it
  await page.reload();
  await page.getByTestId(`checkbox-row-${a.id}`).check();
  await page.getByTestId('btn-bulk-action').click();
  await page.getByTestId('bulk-action-archive').click();
  await page.getByTestId('bulk-confirm-execute').click();
  await expect(page.getByTestId(`cell-status-${a.id}`)).toHaveText('archived');
  await page.getByTestId(`checkbox-row-${a.id}`).check();
  await page.getByTestId('btn-bulk-action').click();
  await page.getByTestId('bulk-action-restore').click();
  await expect(page.getByTestId('bulk-confirm-warning-restore')).toBeVisible();
  await page.getByTestId('bulk-confirm-execute').click();
  await expect(page.getByTestId(`cell-status-${a.id}`)).toHaveText('draft');
});

test('project list shows the live test case count', async ({ page }) => {
  await page.goto('/projects');
  await expect(page.getByTestId(`project-testcase-count-${pid}`)).toHaveText('5');
});

test('API tokens: issue (plaintext shown once) → usable → revoke → unusable', async ({ page, playwright, baseURL }) => {
  await page.goto(`/projects/${pid}/testcases`);
  await page.getByTestId('nav-tokens').click();
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}/tokens$`));
  await expect(page.getByTestId('token-list-title')).toBeVisible();
  await expect(page.getByTestId('token-list-note')).toBeVisible();
  await expect(page.getByTestId('token-list-empty')).toBeVisible();

  await page.getByTestId('token-issue-button').click();
  await expect(page.getByTestId('token-issue-dialog')).toBeVisible();
  await page.getByTestId('token-issue-name-input').fill('');
  await page.getByTestId('token-issue-name-input').blur();
  await page.getByTestId('token-issue-submit').click({ force: true });
  await expect(page.getByTestId('token-issue-dialog')).toBeVisible();

  await page.getByTestId('token-issue-name-input').fill('journey-ci');
  await page.getByTestId('token-issue-submit').click();
  await expect(page.getByTestId('token-result-dialog')).toBeVisible();
  await expect(page.getByTestId('token-result-warning')).toBeVisible();
  await expect(page.getByTestId('token-result-name')).toHaveText('journey-ci');
  await expect(page.getByTestId('token-result-project')).toHaveText(projectName);
  await expect(page.getByTestId('token-result-copy')).toBeVisible();
  const plaintext = (await page.getByTestId('token-result-plaintext').textContent())!.trim();
  expect(plaintext.length).toBeGreaterThanOrEqual(20);

  const sat = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { authorization: `Bearer ${plaintext}` } });
  expect((await sat.get(`/api/v1/projects/${pid}/testcases`)).status()).toBe(200);

  await page.getByTestId('token-result-close').click();
  await expect(await toast(page)).toContainText('トークンを発行しました');
  await expect(page.getByTestId('token-result-dialog')).toHaveCount(0);
  // plaintext is not shown again
  expect(await page.content()).not.toContain(plaintext);
  const nameCell = page.locator('[data-testid^="token-name-"]', { hasText: 'journey-ci' });
  await expect(nameCell).toBeVisible();
  const tokenId = (await nameCell.getAttribute('data-testid'))!.replace('token-name-', '');
  await expect(page.getByTestId(`token-status-${tokenId}`)).toContainText('有効');
  await expect(page.getByTestId(`token-created-at-${tokenId}`)).toBeVisible();
  await expect(page.getByTestId(`token-last-used-${tokenId}`)).toBeVisible();

  await page.getByTestId(`token-revoke-button-${tokenId}`).click();
  await expect(page.getByTestId('token-revoke-confirm-dialog')).toBeVisible();
  await expect(page.getByTestId('token-revoke-confirm-message')).toContainText('journey-ci');
  await page.getByTestId('token-revoke-confirm-cancel').click();
  await expect(page.getByTestId('token-revoke-confirm-dialog')).toHaveCount(0);
  await page.getByTestId(`token-revoke-button-${tokenId}`).click();
  await page.getByTestId('token-revoke-confirm-execute').click();
  await expect(await toast(page)).toContainText('失効しました');
  await expect(page.getByTestId(`token-status-${tokenId}`)).toContainText('失効済み');
  await expect(page.getByTestId(`token-revoke-button-${tokenId}`)).toHaveCount(0);

  expect((await sat.get(`/api/v1/projects/${pid}/testcases`)).status()).toBe(401);
  await sat.dispose();
});
