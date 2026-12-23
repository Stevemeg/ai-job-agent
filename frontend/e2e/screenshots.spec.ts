import { devices } from '@playwright/test'
import { expect, logIn, test } from './support'

for (const theme of ['light', 'dark'] as const) {
  test(`login and status, ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 800 })
    await page.emulateMedia({ colorScheme: theme })
    await page.goto('/login')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await page.screenshot({ path: `screenshots/login-${theme}.png` })
    await logIn(page)
    await expect(page.getByText('Live', { exact: true })).toBeVisible()
    await page.screenshot({ path: `screenshots/status-${theme}.png`, fullPage: true })
  })
}

test('login and status, phone', async ({ page }) => {
  await page.setViewportSize(devices['iPhone 15'].viewport)
  await page.goto('/login')
  await page.screenshot({ path: 'screenshots/login-phone.png' })
  await logIn(page)
  await expect(page.getByText('Live', { exact: true })).toBeVisible()
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }))
  expect(scroll, 'nothing is wider than the phone').toBeLessThanOrEqual(client)
  await page.screenshot({ path: 'screenshots/status-phone.png', fullPage: true })
})
