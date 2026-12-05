// Long unbroken text (URLs, identifiers, stack traces) must wrap inside the test case detail page
// instead of widening it (C1-06), on desktop and mobile; and a double click on a submit button sends
// one request (C1-10: pending state once JavaScript runs), and a stopped submission unlocks the form
// again after 15 s (C2-11).
import { test, expect } from '@playwright/test';
import { uid } from './helpers/env';
import { apiGet, seedProject, seedTestCase } from './helpers/api';

let pid = '';
let tcId = '';

const LONG_URL = `https://example.com/${'a'.repeat(400)}`;
const LONG_TRACE = `Stacktrace:${'x'.repeat(300)}`;

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext();
  pid = (await seedProject(ctx, uid('LongText '))).id;
  tcId = (
    await seedTestCase(ctx, pid, {
      title: `LongTitle${'T'.repeat(150)}`,
      target: `com.example.${'z'.repeat(300)}`,
      given: `${LONG_URL} ${LONG_TRACE}`,
      when: LONG_URL,
      then: LONG_TRACE,
      parameters: [{ name: `p${'q'.repeat(90)}`, inputs: { k: 'v'.repeat(500) }, expected: 'e'.repeat(500) }],
      metadata: { tags: [`tag${'g'.repeat(60)}`] },
    })
  ).id;
  await ctx.close();
});

for (const width of [1280, 390]) {
  test(`test case detail with long unbroken text has no horizontal overflow at ${width}px`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(`/projects/${pid}/testcases/${tcId}`);
    await expect(page.getByTestId('display-given')).toContainText(LONG_URL);
    await page.waitForLoadState('load');
    const o = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(o.scrollWidth, `scrollWidth ${o.scrollWidth} vs innerWidth ${o.innerWidth}`).toBeLessThanOrEqual(
      o.innerWidth + 1,
    );
    await ctx.close();
  });
}

test('a second click on 作成 while the first submit is in flight creates one test case', async ({ page, context }) => {
  const title = uid('double-submit ');
  // A slow server: the first POST reaches the app at once, its response is held back for a second.
  await page.route('**/*', async (route) => {
    if (route.request().method() !== 'POST') {
      return route.continue();
    }
    const response = await route.fetch({ maxRedirects: 0 });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return route.fulfill({ response }).catch(() => undefined); // a replaced navigation is aborted
  });
  await page.goto(`/projects/${pid}/testcases/new`);
  await expect(page.getByTestId('testcase-create-form')).toBeVisible();
  await page.waitForLoadState('networkidle'); // hydrated: the guard is installed by the layout
  await page.getByTestId('input-title').fill(title);
  await page.getByTestId('textarea-given').fill('g');
  await page.getByTestId('textarea-when').fill('w');
  await page.getByTestId('textarea-then').fill('t');
  // The second click comes from the page itself 200 ms later, while the first navigation is pending
  // (Playwright's own actions wait for that navigation to finish).
  await page.getByTestId('btn-create').evaluate((button: HTMLElement) => {
    button.click();
    setTimeout(() => button.click(), 200);
  });
  await expect(page).not.toHaveURL(/\/new$/, { timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  await page.unroute('**/*');
  const list = await apiGet(context, `/api/v1/projects/${pid}/testcases?limit=100`);
  expect(list.status).toBe(200);
  const items = (list.body as { items: Array<{ title: string }> }).items;
  expect(items.filter((tc) => tc.title === title)).toHaveLength(1);
});

test('a submission stopped before the page is replaced unlocks the form after 15 s (C2-11)', async ({ page }) => {
  await page.goto(`/projects/${pid}/testcases/new`);
  await expect(page.getByTestId('testcase-create-form')).toBeVisible();
  await page.waitForLoadState('networkidle'); // hydrated: the guard is installed by the layout
  await page.clock.install(); // after hydration: React schedules its effects with real timers
  await page.getByTestId('input-title').fill(uid('stopped-submit '));
  await page.getByTestId('textarea-given').fill('g');
  await page.getByTestId('textarea-when').fill('w');
  await page.getByTestId('textarea-then').fill('t');
  // The submission's navigation is cancelled (net::ERR_ABORTED, what the browser's Stop button does):
  // the page stays and no event tells it. (window.stop() would also close Vite's HMR socket, and the
  // dev client then reloads the page.)
  await page.route('**/*', (route) => (route.request().method() === 'POST' ? route.abort('aborted') : route.continue()));
  await page.getByTestId('btn-create').evaluate((button: HTMLElement) => button.click());
  // Read the DOM directly: locator assertions would wait for the stopped navigation to finish.
  const state = () =>
    page.evaluate(() => {
      const button = document.querySelector('[data-testid="btn-create"]');
      const form = document.querySelector('[data-testid="testcase-create-form"]');
      return {
        loading: button?.classList.contains('is-loading') ?? false,
        busy: button?.hasAttribute('aria-busy') ?? false,
        locked: form?.hasAttribute('data-submitting') ?? false,
      };
    });
  expect(await state()).toEqual({ loading: true, busy: true, locked: true });
  await page.clock.runFor(14_000);
  expect(await state()).toEqual({ loading: true, busy: true, locked: true });
  await page.clock.runFor(1_000);
  expect(await state()).toEqual({ loading: false, busy: false, locked: false });
  await expect(page).toHaveURL(/\/new$/);
});
