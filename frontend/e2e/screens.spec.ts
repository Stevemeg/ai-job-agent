/** Every screen, with the made-up data of e2e/seed.py. Nothing here is saved, so
 * the sizes run side by side. */
import type { APIRequestContext, Page } from '@playwright/test'
import type { components } from '../src/api/schema'
import { look, SIZES } from './look'
import { expect, logIn, test } from './support'

type Schemas = components['schemas']

interface Screen {
  name: string
  path: string
  /** Is there once the screen is. */
  ready: (page: Page) => ReturnType<Page['getByRole']>
  /** What leads to it from the path. */
  open?: (page: Page) => Promise<void>
}

const heading = (name: string | RegExp) => (page: Page) => page.getByRole('heading', { name }).first()
const button = (name: string | RegExp) => (page: Page) => page.getByRole('button', { name })

async function screensOf(request: APIRequestContext): Promise<Screen[]> {
  const { items } = (await (await request.get('/api/v1/jobs?limit=200')).json()) as Schemas['JobPage']
  const at = (company: string) => {
    const job = items.find(({ company_display }) => company_display === company)
    if (!job) throw new Error(`${company} is not in the seed`)
    return job
  }
  const application = (company: string, tab = '') => `/inbox/${at(company).application_id}${tab}`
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
    refusals.push({ status: 422, path: /\/decision$/ })
    for (const screen of await screensOf(page.request)) {
      await test.step(screen.name, async () => {
        await page.goto(screen.path)
        await screen.open?.(page)
        await expect(screen.ready(page)).toBeVisible()
        await look(page, screen.name)
      })
    }
  })
}
