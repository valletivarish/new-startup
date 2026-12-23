import { defineConfig } from '@playwright/test';

const baseURL = process.env.UI_WEB_URL ?? 'http://localhost:3022';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.ts/,
  // One account, one worker: the files build on each other in name order (setup first).
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  outputDir: './.output',
  use: {
    baseURL,
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { width: 1360, height: 900 },
    launchOptions: {
      executablePath: process.env.UI_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
    },
    permissions: ['microphone'],
  },
  projects: [
    // Every spec but the phone one, at desktop width.
    { name: 'desktop', testIgnore: /12-phone/ },
    // The main paths at 390 wide, as a phone: one spec with its own account.
    { name: 'phone', testMatch: /12-phone/, use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
});
