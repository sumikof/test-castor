// Responsive check: one mobile viewport (390x844). Contract: no horizontal page overflow
// (documentElement.scrollWidth <= innerWidth) on the main pages. Pages where the legacy build
// overflows are recorded as clearly named `[known-gap]` tests that assert the ACTUAL state, so the
// gap is visible (and the test flips to failing once fixed, prompting promotion to a real assertion).
import { test, expect, type Page } from '@playwright/test';
import { uid } from './helpers/env';
import { apiPost, seedProject, seedTestCase, seedUser } from './helpers/api';

test.use({ viewport: { width: 390, height: 844 } });
// not serial: every page is measured independently (beforeAll re-seeds if a worker restarts)

let pid = '';
let tcId = '';

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto('/projects');
  pid = (await seedProject(ctx, uid('Responsive '))).id;
  tcId = (await seedTestCase(ctx, pid, {
    title: 'レスポンシブ確認用のテストケース',
    target: 'com.example.very.long.package.name.ResponsiveService#methodWithAVeryLongName',
    metadata: { tags: ['mobile', 'responsive'] },
  })).id;
  await seedUser(ctx, 'viewer');
  // realistic long-ish content so the result does not depend on what earlier specs created
  const long = await apiPost(ctx, '/api/v1/projects', {
    name: uid('Responsive project with a fairly long descriptive name '),
    repo_url: 'https://github.example.com/example-organization/example-repository-with-long-name',
  });
  expect(long.status).toBe(201);
  expect((await apiPost(ctx, `/api/v1/projects/${pid}/tokens`, { name: uid('responsive-ci-token-') })).status).toBe(201);
  await ctx.close();
});

async function overflow(page: Page): Promise<{ scrollWidth: number; innerWidth: number }> {
  await page.waitForLoadState('load');
  return page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
}

const PAGES: Array<{ name: string; path: () => string; anon?: boolean }> = [
  { name: 'login', path: () => '/login', anon: true },
  { name: 'project list', path: () => '/projects' },
  { name: 'test case list', path: () => `/projects/${pid}/testcases` },
  { name: 'test case detail', path: () => `/projects/${pid}/testcases/${tcId}` },
  { name: 'test case create', path: () => `/projects/${pid}/testcases/new` },
  { name: 'API tokens', path: () => `/projects/${pid}/tokens` },
  { name: 'admin users', path: () => '/admin/users' },
  { name: 'profile', path: () => '/profile' },
];

// Measured on the legacy build (2026-12, scrollWidth at 390px: project list ~450, test case list ~1076,
// test case detail ~702, admin users ~540). See README "Known gaps". Remove an entry once fixed.
const KNOWN_GAPS = new Set<string>(['project list', 'test case list', 'test case detail', 'admin users']);

for (const p of PAGES) {
  if (KNOWN_GAPS.has(p.name)) {
    test(`[known-gap] ${p.name} overflows horizontally at 390px`, async ({ browser }) => {
      const ctx = await browser.newContext(p.anon ? { storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } } : { viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await page.goto(p.path());
      const o = await overflow(page);
      expect(o.scrollWidth, `${p.name}: scrollWidth ${o.scrollWidth} vs innerWidth ${o.innerWidth}`).toBeGreaterThan(o.innerWidth + 1);
      await ctx.close();
    });
  } else {
    test(`${p.name} has no horizontal overflow at 390px`, async ({ browser }) => {
      const ctx = await browser.newContext(p.anon ? { storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } } : { viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await page.goto(p.path());
      expect(new URL(page.url()).pathname).toBe(p.path()); // really on the page (no auth redirect)
      const o = await overflow(page);
      expect(o.scrollWidth, `${p.name}: scrollWidth ${o.scrollWidth} vs innerWidth ${o.innerWidth}`).toBeLessThanOrEqual(o.innerWidth + 1);
      await ctx.close();
    });
  }
}
