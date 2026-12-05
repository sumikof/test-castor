// Black-box UI regression suite (real Chromium). Target given by TMS_BASE_URL (fresh instance:
// the "setup" project performs the one-shot initial setup THROUGH THE BROWSER).
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const baseURL = process.env.TMS_BASE_URL;
if (!baseURL) throw new Error('TMS_BASE_URL must be set (see tests/regression/README.md)');

export default defineConfig({
  testDir: path.join(HERE, 'ui'),
  outputDir: path.join(HERE, 'test-results'),
  fullyParallel: false,
  workers: 1, // one shared server + one bootstrap admin; journeys build on each other
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    locale: 'ja-JP',
    timezoneId: 'UTC',
    ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
  },
  projects: [
    { name: 'setup', testMatch: /00-setup\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      testIgnore: /00-setup\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: path.join(HERE, '.tmp/admin-state.json') },
    },
  ],
});
