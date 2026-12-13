import { defineConfig } from '@playwright/test';

// Real-browser end-to-end tests.
//
// `npm run e2e` builds the web bundle first (the playbook scripts served
// `dist/web` statically), then Playwright boots `dist/server/index.js` on port
// 8791 against an isolated data dir and drives it in a real Chromium browser.
// The `msedge` channel is used by default so the suite runs on a machine with
// Edge installed but no downloaded Playwright browsers; set
// `YFY_E2E_CHANNEL=chromium` (after `npx playwright install chromium`) or point
// `YFY_E2E_URL` at an already-running instance to skip the managed server.
const baseURL = process.env.YFY_E2E_URL ?? 'http://127.0.0.1:8791';

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL,
    channel: process.env.YFY_E2E_CHANNEL ?? 'msedge',
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.YFY_E2E_URL
    ? undefined
    : {
        command: 'node dist/server/index.js --port=8791 --data=tmp/e2e-data',
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      },
});
