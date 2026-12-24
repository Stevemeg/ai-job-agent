import process from 'node:process'
import type { components } from '../src/api/schema'
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test'

const { E2E_PASSWORD } = process.env
if (!E2E_PASSWORD) throw new Error('E2E_PASSWORD is not set')
export const PASSWORD: string = E2E_PASSWORD
type Schemas = components['schemas']
export type SessionInfo = Schemas['SessionInfo']

interface Refusal {
  status: number
  /** The end of the address. */
  path: RegExp
}

interface Fixtures {
  problems: string[]
  /** What the server refuses in this test because the test asks for it. */
  refusals: Refusal[]
}

/** Every test fails on a console error or a CSP violation, in any of its tabs. */
export const test = base.extend<Fixtures>({
  // A browser writes every failed request to the console. One is always
  // expected: the app asks for the session, and a 401 is how the API says that
  // there is none.
  // eslint-disable-next-line no-empty-pattern -- Playwright wants a pattern here
  refusals: async ({}, use) => {
    await use([{ status: 401, path: /\/api\/v1\/auth\/session$/ }])
  },
  problems: [
    async ({ context, refusals }, use) => {
      const isExpected = (text: string, url: string) =>
        refusals.some(({ status, path }) => path.test(url) && text.includes(String(status)))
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

/** Fails if the page was loaded again since. */
export async function markDocument(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    document.body.dataset.sameDocument = 'yes'
  })
  return () => expect(page.locator('body')).toHaveAttribute('data-same-document', 'yes')
}

/** What belongs to the person, whatever their profile says. The seed leaves
 * one reminder that is due, and the worker marks it a moment later: before
 * that, two answers can differ although nothing was lost. */
export async function historyOf(request: APIRequestContext): Promise<unknown> {
  await expect
    .poll(async () => {
      const jobs = (await (await request.get('/api/v1/tracker')).json()) as Schemas['TrackedJob'][]
      return jobs.some((job) => job.follow_up_due)
    }, 'the reminder in the seed is due')
    .toBe(true)
  const answers = await Promise.all(
    ['tracker', 'memories', 'applications'].map((list) => request.get(`/api/v1/${list}`)),
  )
  const lists = await Promise.all(answers.map((answer) => answer.json() as Promise<unknown[]>))
  for (const list of lists) expect(list.length).toBeGreaterThan(3)
  return lists
}

/** As another program with this login would do it, not through the page. */
export async function requestScan(request: APIRequestContext): Promise<void> {
  const session = (await (await request.get('/api/v1/auth/session')).json()) as SessionInfo
  const response = await request.post('/api/v1/scans', {
    headers: { 'X-CSRF-Token': session.csrf_token },
  })
  expect(response.ok(), await response.text()).toBe(true)
}
