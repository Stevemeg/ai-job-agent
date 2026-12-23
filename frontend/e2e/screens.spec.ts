/** Every screen, with the made-up data of e2e/seed.py. Nothing here is saved, so
 * the sizes run side by side. */
import type { APIRequestContext, Page } from '@playwright/test'
import type { components } from '../src/api/schema'
import { look, SIZES } from './look'
import { expect, logIn, test } from './support'

type Schemas = components['schemas']
type Application = Schemas['ApplicationDetail']

interface Screen {
  name: string
  path: string
  /** Is there once the screen is. */
  ready: (page: Page) => ReturnType<Page['getByRole']>
  /** For a state that the seed can't hold still: what the browser is told. */
  told?: (page: Page) => Promise<void>
  /** What leads to it from the path. */
  open?: (page: Page) => Promise<void>
}

/** The API's answers about one application, changed on their way. */
async function tell(page: Page, id: number, change: () => Partial<Application>): Promise<void> {
  const changed = <T extends { id: number }>(application: T) =>
    application.id === id ? { ...application, ...change() } : application
  await page.route(/\/api\/v1\/applications(\/\d+)?(\?.*)?$/, async (route) => {
    const response = await route.fetch()
    const answer = (await response.json()) as Application | Application[]
    await route.fulfill({ response, json: Array.isArray(answer) ? answer.map(changed) : changed(answer) })
  })
}

const approval = (state: Schemas['LastDecision']['state']): Schemas['LastDecision'] => ({
  decision: 'approve',
  version: 1,
  state,
  source: 'user',
  decided_at: new Date().toISOString(),
})

const heading = (name: string | RegExp) => (page: Page) => page.getByRole('heading', { name }).first()
const button = (name: string | RegExp) => (page: Page) => page.getByRole('button', { name })

async function screensOf(request: APIRequestContext): Promise<Screen[]> {
  const { items } = (await (await request.get('/api/v1/jobs?limit=200')).json()) as Schemas['JobPage']
  const at = (company: string) => {
    const job = items.find(({ company_display }) => company_display === company)
    if (!job) throw new Error(`${company} is not in the seed`)
    return job
  }
  const idOf = (company: string) => at(company).application_id ?? 0
  const application = (company: string, tab = '') => `/inbox/${idOf(company)}${tab}`
  return [
    { name: 'inbox', path: '/inbox', ready: (page) => page.getByRole('link', { name: /^AI Engineer/ }) },
    { name: 'letter', path: application('Kaveri Health'), ready: button(/^Approve/) },
    { name: 'letter-checked', path: application('Northlane Robotics'), ready: button('Approve') },
    { name: 'resume', path: application('Kaveri Health', '/resume'), ready: button(/^Approve/) },
    { name: 'match', path: application('Kaveri Health', '/match'), ready: heading(/^Why it scored/) },
    {
      name: 'edit',
      path: application('Kaveri Health'),
      ready: button('Save changes'),
      open: (page) => page.getByRole('button', { name: 'Edit' }).click(),
    },
    {
      name: 'edit-refused',
      path: application('Halden Cloud'),
      ready: (page) => page.getByRole('checkbox', { name: /^Keep it anyway/ }),
      open: async (page) => {
        await page.getByRole('button', { name: 'Edit' }).click()
        await page.getByLabel('Paragraph 3').fill('I also run Kafka clusters, and I like your team.')
        await page.getByRole('button', { name: 'Save changes' }).click()
      },
    },
    {
      name: 'decline',
      path: application('Tessera Labs'),
      ready: (page) => page.getByLabel('Why not this one?'),
      open: (page) => page.getByRole('button', { name: 'Decline' }).click(),
    },
    { name: 'ready', path: application('Rivulet'), ready: button('I have applied') },
    { name: 'drafting', path: application('Orrin Systems'), ready: heading('Being drafted') },
    { name: 'failed', path: application('Plumb Analytics'), ready: heading('This draft did not finish') },
    { name: 'declined', path: application('Marram Foods'), ready: heading('You declined this one') },
    {
      name: 'empty',
      path: '/inbox',
      ready: heading('Nothing is waiting for you'),
      told: async (page) => {
        await page.route(/\/api\/v1\/applications\?/, (route) => route.fulfill({ json: [] }))
        await page.route(/\/api\/v1\/overview$/, async (route) => {
          const response = await route.fetch()
          const overview = (await response.json()) as Schemas['Overview']
          await route.fulfill({ response, json: { ...overview, waiting_for_you: 0 } })
        })
      },
    },
    {
      name: 'building',
      path: application('Northlane Robotics'),
      ready: heading('Building your files'),
      told: (page) =>
        tell(page, idOf('Northlane Robotics'), () => ({
          status: 'approved',
          last_decision: approval('applying'),
        })),
    },
    {
      name: 'halfway',
      path: application('Rivulet'),
      ready: heading('Approved, but the email draft was not made'),
      told: (page) =>
        tell(page, idOf('Rivulet'), () => ({
          error: 'HttpError: Gmail said 500',
          last_decision: approval('failed'),
        })),
    },
    {
      name: 'expired',
      path: application('Tessera Labs'),
      ready: heading('This draft expired'),
      told: (page) => tell(page, idOf('Tessera Labs'), () => ({ status: 'expired' })),
    },
    {
      name: 'changed',
      path: application('Kaveri Health'),
      ready: button('Show version 2'),
      told: async (page) => {
        let version = 1
        await tell(page, idOf('Kaveri Health'), () => ({ version }))
        await page.route(/\/decision$/, async (route) => {
          version = 2
          await route.fulfill({
            status: 409,
            contentType: 'application/problem+json',
            json: { title: 'Conflict', status: 409, detail: 'Version 2 is the current one.' },
          })
        })
      },
      open: (page) => page.getByRole('button', { name: /^Approve/ }).click(),
    },
    {
      name: 'unsaved',
      path: '/profile',
      ready: heading('Your changes are not saved'),
      open: async (page) => {
        await page.getByLabel('Grade').fill('9')
        await page.getByRole('link', { name: 'Jobs' }).click()
      },
    },
    { name: 'jobs', path: '/jobs', ready: (page) => page.getByRole('link', { name: 'Next page' }) },
    { name: 'jobs-none', path: '/jobs?q=nothing+like+this', ready: button('Show all jobs') },
    { name: 'job', path: `/jobs/${at('Lantern Learning').id}`, ready: button('Draft an application') },
    { name: 'job-started', path: `/jobs/${at('Orrin Systems').id}`, ready: heading('NLP Engineer') },
    { name: 'profile', path: '/profile', ready: heading('Education') },
    {
      name: 'profile-edit',
      path: '/profile',
      ready: button('Discard changes'),
      open: async (page) => {
        await page.getByRole('button', { name: 'Edit Agent Planner' }).click()
        await page.getByRole('button', { name: 'Remove Docker' }).click()
        await page.getByRole('button', { name: 'Add a job or internship' }).click()
      },
    },
    { name: 'status', path: '/status', ready: heading('Last scan') },
    { name: 'not-found', path: '/nowhere', ready: heading('Page not found') },
  ]
}

for (const size of SIZES) {
  test(`every screen, ${size.width} px`, async ({ page, refusals }) => {
    test.setTimeout(240_000)
    await page.setViewportSize(size)
    await page.goto('/login')
    await expect(page.getByLabel('Password')).toBeVisible()
    await look(page, 'login')
    await logIn(page)
    refusals.push({ status: 422, path: /\/decision$/ }, { status: 409, path: /\/decision$/ })
    for (const screen of await screensOf(page.request)) {
      await test.step(screen.name, async () => {
        await screen.told?.(page)
        await page.goto(screen.path)
        await screen.open?.(page)
        await expect(screen.ready(page)).toBeVisible()
        await look(page, screen.name)
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })
    }
  })
}
