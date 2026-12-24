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

const FOCUSABLE =
  'a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, summary, [tabindex="0"]'

/** With the Tab key alone: everything that can be used is reached, and one
 * sees where one is. */
export async function walk(page: Page, name: string): Promise<void> {
  const names = await page.evaluate((focusable) => {
    const open = document.querySelector('dialog[open]')
    const found = Array.from((open ?? document).querySelectorAll<HTMLElement>(focusable)).filter(
      (element) => element.checkVisibility() && element.tabIndex >= 0,
    )
    return found.map((element, i) => {
      element.dataset.walk = String(i)
      return element.outerHTML.slice(0, 160)
    })
  }, FOCUSABLE)
  const missed = new Map(names.map((html, i) => [String(i), html]))
  // From wherever the page has put the focus, around once.
  for (let presses = names.length + 5; missed.size > 0 && presses > 0; presses--) {
    await page.keyboard.press('Tab')
    const { at, visible } = await page.evaluate(() => {
      const element = document.activeElement
      if (!(element instanceof HTMLElement)) return { at: '', visible: true }
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element)
      return {
        at: element.dataset.walk ?? '',
        visible: (outlineStyle !== 'none' && outlineWidth !== '0px') || boxShadow !== 'none',
      }
    })
    if (at) expect.soft(visible, `${name}: the focus is seen on ${names[Number(at)]}`).toBe(true)
    missed.delete(at)
  }
  expect.soft([...missed.values()], `${name}: out of the Tab key's reach`).toEqual([])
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
