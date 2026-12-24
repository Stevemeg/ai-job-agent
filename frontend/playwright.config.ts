import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'

/**
 * Against a running stack, with the login password in E2E_PASSWORD. Load
 * e2e/seed.py before each project: CI's web-smoke job shows how.
 *
 * chromium, firefox, webkit and proxy want no worker (docker compose up db api
 * web); the others want one, with the fake language model.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  // For the screens. The other projects are one file each, which runs in order.
  workers: 2,
  forbidOnly: !!process.env.CI,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: {
    baseURL: process.env.WEB_URL ?? 'https://localhost',
    // Caddy's own certificate authority.
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', testMatch: 'app.spec.ts', use: devices['Desktop Chrome'] },
    { name: 'firefox', testMatch: 'app.spec.ts', use: devices['Desktop Firefox'] },
    { name: 'webkit', testMatch: 'app.spec.ts', use: devices['Desktop Safari'] },
    { name: 'work-chromium', testMatch: 'work.spec.ts', use: devices['Desktop Chrome'] },
    { name: 'work-firefox', testMatch: 'work.spec.ts', use: devices['Desktop Firefox'] },
    { name: 'work-webkit', testMatch: 'work.spec.ts', use: devices['Desktop Safari'] },
    {
      name: 'screens',
      testMatch: 'screens.spec.ts',
      use: devices['Desktop Chrome'],
      fullyParallel: true,
    },
    { name: 'keep', testMatch: 'keep.spec.ts', use: devices['Desktop Chrome'] },
    { name: 'upload', testMatch: 'upload.spec.ts', use: devices['Desktop Chrome'] },
    // Makes the server refuse logins for a minute: run it last, by itself.
    { name: 'proxy', testMatch: 'proxy.spec.ts' },
  ],
})
