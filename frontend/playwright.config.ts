import process from 'node:process'
import { defineConfig, devices } from '@playwright/test'

/**
 * Against a running stack without a worker (docker compose up db api web),
 * with the login password in E2E_PASSWORD. Load e2e/seed.sql before each
 * project: CI's web-smoke job shows how.
 */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  workers: 1,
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
    { name: 'screenshots', testMatch: 'screenshots.spec.ts', use: devices['Desktop Chrome'] },
    // Makes the server refuse logins for a minute: run it last, by itself.
    { name: 'proxy', testMatch: 'proxy.spec.ts' },
  ],
})
