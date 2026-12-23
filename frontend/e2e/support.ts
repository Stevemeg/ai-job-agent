import process from 'node:process'
import type { components } from '../src/api/schema'
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test'

const { E2E_PASSWORD } = process.env
if (!E2E_PASSWORD) throw new Error('E2E_PASSWORD is not set')
export const PASSWORD: string = E2E_PASSWORD
export type SessionInfo = components['schemas']['SessionInfo']

/**
 * A browser writes every failed request to the console. One is expected: the
 * app asks for the session, and a 401 is how the API says there is none.
 */
const isExpected = (text: string, url: string) =>
  url.endsWith('/api/v1/auth/session') && /\b401\b/.test(text)

/** Every test fails on a console error or a CSP violation, in any of its tabs. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ context }, use) => {
      const problems: string[] = []
      await context.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          console.error(`CSP: ${event.effectiveDirective} blocked ${event.blockedURI}`)
        })
      })
      context.on('weberror', (error) => problems.push(`uncaught: ${error.error().message}`))
      context.on('console', (message) => {
        const { url } = message.location()
        if (message.type() === 'error' && !isExpected(message.text(), url)) {
          problems.push(`${message.text()} (${url})`)
        }
      })
      await use(problems)
      expect(problems, 'console errors and CSP violations').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

export async function logIn(page: Page): Promise<void> {
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
}

/** As another program with this login would do it, not through the page. */
export async function requestScan(request: APIRequestContext): Promise<void> {
  const session = (await (await request.get('/api/v1/auth/session')).json()) as SessionInfo
  const response = await request.post('/api/v1/scans', {
    headers: { 'X-CSRF-Token': session.csrf_token },
  })
  expect(response.ok(), await response.text()).toBe(true)
}
