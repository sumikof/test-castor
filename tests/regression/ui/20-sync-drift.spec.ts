// Satellite-produced data in the UI: sync summary panel, machine-owned warning on edit, drift badge,
// structured diff + accept-fingerprint, stale badge, identity tab. Data is seeded through the public
// sync API (bearer token); everything asserted is user-visible.
import { test, expect, type APIRequestContext } from '@playwright/test';
import { uid } from './helpers/env';
import { apiGet, apiPatch, seedProject, satellite, observation, runSync } from './helpers/api';

test.describe.configure({ mode: 'serial' });

let pid = '';
let sat: APIRequestContext;
const ids: Record<string, string> = {};
const ORIGIN = 'discovery-ui';

test.beforeAll(async ({ browser, baseURL }) => {
  // storageState of the project applies to browser.newContext() as well
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/projects');
  pid = (await seedProject(ctx, uid('Sync UI '))).id;
  sat = await satellite(ctx, baseURL!, pid);
  const commit = await runSync(sat, pid, ORIGIN, [
    observation('ui.Pay#ok', 'fp-1', { title: 'Machine pays OK' }),
    observation('ui.Pay#ng', 'fp-1', { title: 'Machine pays NG' }),
    observation('ui.Pay#gone', 'fp-1', { title: 'Machine goes stale' }),
  ]);
  for (const m of commit.mappings) ids[m.external_ref] = m.test_case_id;
  await ctx.close();
});

test.afterAll(async () => { await sat?.dispose(); });

test('list shows the sync summary panel and machine-owned rows', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases`);
  await expect(page.getByTestId('sync-summary')).toBeVisible();
  await expect(page.locator('[data-testid^="sync-last-time"]')).toHaveCount(1);
  await expect(page.getByTestId('sync-new-count')).toContainText('3');
  await expect(page.getByTestId('sync-drift-count')).toContainText('0');
  await expect(page.getByTestId('sync-stale-count')).toContainText('0');
  await expect(page.getByTestId(`cell-ownership-${ids['ui.Pay#ok']}`)).toContainText('👻');
  // clicking "new" applies the draft+machine filter
  await page.getByTestId('sync-new-count').click();
  await expect(page).toHaveURL(/status=draft/);
  await expect(page).toHaveURL(/ownership=machine/);
  await expect(page.getByTestId('testcase-count')).toHaveText('3');
});

test('editing a machine-owned test case asks for confirmation first, then transitions ownership to human', async ({ page }) => {
  const id = ids['ui.Pay#ok']!;
  await page.goto(`/projects/${pid}/testcases/${id}`);
  await expect(page.getByTestId('display-ownership')).toContainText('machine');
  await page.getByTestId('btn-edit').click();
  await expect(page.getByTestId('dialog-machine-warning')).toBeVisible();
  await expect(page.getByTestId('machine-warning-text')).toBeVisible();
  await page.getByTestId('machine-warning-btn-cancel').click();
  await expect(page.getByTestId('dialog-machine-warning')).toHaveCount(0);
  await expect(page.getByTestId('testcase-edit-form')).toHaveCount(0);

  await page.getByTestId('btn-edit').click();
  await page.getByTestId('machine-warning-btn-continue').click();
  await expect(page.getByTestId('testcase-edit-form')).toBeVisible();
  await page.getByTestId('edit-input-title').fill('Human-curated pays OK');
  await page.getByTestId('edit-btn-save').click();
  await expect(page.getByTestId('toast')).toContainText('human');
  await expect(page.getByTestId('display-ownership')).toContainText('human');
  await expect(page.getByTestId('testcase-title')).toHaveText('Human-curated pays OK');
});

test('second sync: drift badge on the human-owned case, stale badge on the missing one', async ({ page }) => {
  await runSync(sat, pid, ORIGIN, [
    observation('ui.Pay#ok', 'fp-2', { given: 'given changed by code' }),
    observation('ui.Pay#ng', 'fp-1', { title: 'Machine pays NG' }),
  ]);
  await page.goto(`/projects/${pid}/testcases`);
  await expect(page.getByTestId('sync-drift-count')).toContainText('1');
  await expect(page.getByTestId('sync-stale-count')).toContainText('1');
  await expect(page.getByTestId(`badge-drift-${ids['ui.Pay#ok']}`)).toBeVisible();
  await expect(page.getByTestId(`badge-stale-${ids['ui.Pay#gone']}`)).toBeVisible();
  await expect(page.getByTestId(`badge-drift-${ids['ui.Pay#ng']}`)).toHaveCount(0);

  await page.getByTestId('sync-drift-count').click();
  await expect(page).toHaveURL(/drift=true/);
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
  await page.goto(`/projects/${pid}/testcases`);
  await page.getByTestId('sync-stale-count').click();
  await expect(page).toHaveURL(/is_stale=true/);
  await expect(page.getByTestId('testcase-count')).toHaveText('1');
});

test('diff tab shows the structured diff; accept-fingerprint resolves the drift', async ({ page }) => {
  const id = ids['ui.Pay#ok']!;
  await page.goto(`/projects/${pid}/testcases/${id}`);
  await expect(page.getByTestId('badge-drift')).toBeVisible();
  await page.getByTestId('tab-diff').click();
  await expect(page.getByTestId('diff-tab-content')).toBeVisible();
  await expect(page.getByTestId('diff-header')).toBeVisible();
  await expect(page.getByTestId('diff-origin')).toHaveText(ORIGIN);
  await expect(page.getByTestId('diff-observed-at')).toBeVisible();
  const given = page.getByTestId('diff-section-given');
  await expect(given.getByTestId('diff-line-removed')).toContainText('given fp-1');
  await expect(given.getByTestId('diff-line-added')).toContainText('given changed by code');
  await expect(page.getByTestId('diff-section-when').getByTestId('diff-no-change')).toBeVisible();

  await page.getByTestId('btn-accept-fingerprint').click();
  await expect(page.getByTestId('dialog-confirm-accept-fp')).toBeVisible();
  await page.getByTestId('btn-dialog-cancel').click();
  await expect(page.getByTestId('dialog-confirm-accept-fp')).toHaveCount(0);

  await page.getByTestId('btn-accept-fingerprint').click();
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(page.getByTestId('toast')).toContainText('drift を解消しました');
  await expect(page.getByTestId('badge-drift')).toHaveCount(0);
  await expect(page.getByTestId('diff-no-drift')).toBeVisible();
  const api = await apiGet(page.context(), `/api/v1/projects/${pid}/testcases/${id}`);
  expect(api.body.drift).toBe(false);
  expect(api.body.fingerprint).toBe('fp-2');
});

test('accept-fingerprint with a stale version shows the OCC conflict toast', async ({ page }) => {
  const id = ids['ui.Pay#ok']!;
  await runSync(sat, pid, ORIGIN, [observation('ui.Pay#ok', 'fp-3', { given: 'third' }), observation('ui.Pay#ng', 'fp-1')]);
  await page.goto(`/projects/${pid}/testcases/${id}?tab=diff`);
  await page.getByTestId('btn-accept-fingerprint').click();
  await expect(page.getByTestId('dialog-confirm-accept-fp')).toBeVisible();
  const cur = await apiGet(page.context(), `/api/v1/projects/${pid}/testcases/${id}`);
  expect((await apiPatch(page.context(), `/api/v1/projects/${pid}/testcases/${id}`, { then: 'bump' }, { 'if-match': `"${cur.body.version}"` })).status).toBe(200);
  await page.getByTestId('btn-dialog-confirm').click();
  await expect(page.getByTestId('toast')).toContainText('更新が競合しました');
  await expect(page.getByTestId('badge-drift')).toBeVisible();
});

test('identities tab lists origin / external_ref / stale state; history shows the import by a token', async ({ page }) => {
  const id = ids['ui.Pay#gone']!;
  await page.goto(`/projects/${pid}/testcases/${id}`);
  await expect(page.getByTestId('badge-stale')).toBeVisible();
  await page.getByTestId('tab-identities').click();
  await expect(page.getByTestId('identity-table')).toBeVisible();
  const row = page.locator('[data-testid^="identity-row-"]');
  await expect(row).toHaveCount(1);
  await expect(page.locator('[data-testid^="identity-origin-"]')).toHaveText(ORIGIN);
  await expect(page.locator('[data-testid^="identity-ref-"]')).toHaveText('ui.Pay#gone');
  await expect(page.locator('[data-testid^="identity-stale-"]')).toContainText('stale');

  await page.getByTestId('tab-history').click();
  await expect(page.getByTestId('history-entry')).toHaveCount(1);
  await expect(page.getByTestId('history-initial-import')).toBeVisible();
  await expect(page.getByTestId('history-actor-icon')).toHaveText('🤖');
});
