/** How a screen is looked at: in both themes, on a phone and on a desk. */
import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect } from './support'

export const THEMES = ['light', 'dark'] as const
export const SIZES = [
  { width: 1360, height: 960 },
  { width: 390, height: 844 },
] as const
type Theme = (typeof THEMES)[number]

/** In both themes: nothing that axe calls serious, nothing wider than the
 * window, and a picture in screenshots/. */
export async function look(page: Page, name: string): Promise<void> {
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await check(page, name, theme)
  }
}

async function check(page: Page, name: string, theme: Theme): Promise<void> {
  const { width, scroll } = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }))
  expect.soft(scroll, `${name}: nothing is wider than the window`).toBeLessThanOrEqual(width)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations
    .filter(({ impact }) => impact === 'serious' || impact === 'critical')
    .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(' | ')}`)
  expect.soft(serious, `${name}, ${width} px, ${theme}`).toEqual([])
  await page.screenshot({ path: `screenshots/${name}-${width}-${theme}.png` })
}
