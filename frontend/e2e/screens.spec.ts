/** Every screen, with the made-up data of e2e/seed.py. Nothing here is saved, so
 * the sizes run side by side. */
import type { APIRequestContext, Page } from '@playwright/test'
import type { components } from '../src/api/schema'
import { look, SIZES, walk } from './look'
import { expect, logIn, test } from './support'

type Schemas = components['schemas']
type Application = Schemas['ApplicationDetail']

interface Screen {
  name: string
  path: string
  /** Is there once the screen is. */
  ready: (page: Page) => ReturnType<Page['getByRole']>
  /** For a state that the seed can't hold still: what the browser is told. */
  told?: (page: Page) => Promise<unknown>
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

/** The overview as it is in another situation. */
async function tellOverview(page: Page, change: (now: Schemas['Overview']) => Partial<Schemas['Overview']>) {
  await page.route(/\/api\/v1\/overview$/, async (route) => {
    const response = await route.fetch()
    const overview = (await response.json()) as Schemas['Overview']
    await route.fulfill({ response, json: { ...overview, ...change(overview) } })
  })
}

const at9 = (days: number) => {
  const time = new Date()
  time.setDate(time.getDate() + days)
  time.setHours(9, 0, 0, 0)
  return time.toISOString()
}
const scheduled: Schemas['Overview']['scheduler'] = { ok: true, alive: 1, next_scan_at: at9(1) }
const idle = { state: 'idle', attempts: 0, detail: '' }
const waiting = { state: 'running', attempts: 0, detail: '', created_at: new Date().toISOString() }

/** The lists of a page, as they are where there is nothing, where the server
 * stumbles, and before they are there. */
function states(name: string, path: string, list: RegExp, loading: string, empty: string): Screen[] {
  return [
    {
      name: `${name}-empty`,
      path,
      ready: heading(empty),
      told: (page) => page.route(list, (route) => route.fulfill({ json: [] })),
    },
    {
      name: `${name}-error`,
      path,
      ready: button('Try again'),
      told: (page) => page.route(list, (route) => route.fulfill(STUMBLED)),
    },
    {
      name: `${name}-loading`,
      path,
      ready: (page) => page.getByText(loading),
      told: (page) => page.route(list, () => new Promise(() => undefined)),
    },
  ]
}
const STUMBLED = {
  status: 500,
  contentType: 'application/problem+json',
  json: { title: 'Internal Server Error', status: 500, detail: 'Something went wrong.' },
}

const heading = (name: string | RegExp) => (page: Page) => page.getByRole('heading', { name }).first()
const button = (name: string | RegExp) => (page: Page) => page.getByRole('button', { name })

async function trackerScreensOf(request: APIRequestContext): Promise<Screen[]> {
  const tracked = (await (await request.get('/api/v1/tracker')).json()) as Schemas['TrackedJob'][]
  const job = (company: string) => {
    const found = tracked.find(({ company_display }) => company_display === company)
    if (!found) throw new Error(`${company} is not on the tracker`)
    return `/tracker/${found.job_id}`
  }
  return [
    { name: 'tracker', path: '/tracker', ready: heading('Time to follow up') },
    { name: 'tracked', path: job('Quillon Retail'), ready: button('I followed up') },
    { name: 'tracked-interview', path: job('Ridgeline Mobility'), ready: button('Got an offer') },
    {
      name: 'tracker-closed',
      path: '/tracker',
      ready: heading('Closed'),
      open: (page) => page.getByRole('button', { name: 'Show 4 closed' }).click(),
    },
    {
      name: 'tracker-add',
      path: '/tracker/new',
      ready: (page) => page.getByText('Enter the company.'),
      open: (page) => page.getByRole('button', { name: 'Add to the tracker' }).click(),
    },
    ...states('tracker', '/tracker', /\/api\/v1\/tracker$/, 'Loading the tracker', 'Nothing is tracked yet'),
  ]
}

function agentScreens(): Screen[] {
  const agent = (page: Page) => tellOverview(page, ({ token_budget }) => ({
      scheduler: scheduled,
      token_budget: { ...token_budget, budget: 150_000, used_today: 58_243 },
    }))
  const alone = (page: Page) =>
    tellOverview(page, ({ worker }) => ({
      worker: { ...worker, ok: false, alive: 0 },
      last_scan: idle,
      last_agent_run: idle,
    }))
  return [
    { name: 'agent', path: '/agent', ready: heading('From 937 jobs to 5 drafts'), told: agent },
    {
      name: 'agent-ask',
      path: '/agent',
      ready: button('Start drafting'),
      told: agent,
      open: (page) => page.getByRole('button', { name: 'Draft now' }).click(),
    },
    { name: 'agent-new', path: '/agent', ready: heading('Nothing drafted yet'), told: alone },
    {
      name: 'agent-no-worker',
      path: '/agent',
      ready: button('Reading job boards…'),
      told: (page) =>
        tellOverview(page, ({ worker }) => ({
          worker: { ...worker, ok: false, alive: 0 },
          last_scan: waiting,
          last_agent_run: waiting,
        })),
    },
    {
      name: 'agent-ask-no-worker',
      path: '/agent',
      ready: button('Read them now'),
      told: alone,
      open: (page) => page.getByRole('button', { name: 'Read job boards now' }).click(),
    },
    {
      name: 'agent-error',
      path: '/agent',
      ready: button('Try again'),
      told: (page) => page.route(/\/api\/v1\/overview$/, (route) => route.fulfill(STUMBLED)),
    },
    {
      name: 'agent-loading',
      path: '/agent',
      ready: (page) => page.getByText('Loading what the agent does'),
      told: (page) => page.route(/\/api\/v1\/overview$/, () => new Promise(() => undefined)),
    },
  ]
}

function memoryScreens(): Screen[] {
  return [
    { name: 'memory', path: '/agent/memory', ready: heading('It learned from your decisions') },
    {
      name: 'memory-edit',
      path: '/agent/memory',
      ready: (page) => page.getByRole('form', { name: /^Edit: Prefer jobs in Bengaluru/ }),
      open: async (page) => {
        await page.getByRole('button', { name: /^You declined 2/ }).first().click()
        await page.getByRole('button', { name: /^Edit.*Prefer jobs in Bengaluru/ }).click()
      },
    },
    {
      name: 'memory-delete',
      path: '/agent/memory',
      ready: (page) => page.getByRole('dialog'),
      open: (page) => page.getByRole('button', { name: /^Delete.*Avoid Marram Foods/ }).click(),
    },
    ...states('memory', '/agent/memory', /\/api\/v1\/memories$/, 'Loading what it learned', 'Nothing yet'),
  ]
}

function compareScreens(): Screen[] {
  return [
    { name: 'compare', path: '/profile/compare', ready: heading(/^Resume check: /) },
    {
      name: 'compare-how',
      path: '/profile/compare',
      ready: (page) => page.getByText(/^Scored by: Name/),
      open: (page) => page.getByRole('button', { name: 'Show how each part is scored' }).click(),
    },
    {
      name: 'compare-error',
      path: '/profile/compare',
      ready: (page) => page.getByRole('button', { name: 'Try again' }).first(),
      told: (page) =>
        page.route(/\/api\/v1\/profile\/(health|gaps|careers|suggestions)$/, (route) => route.fulfill(STUMBLED)),
    },
    {
      name: 'compare-loading',
      path: '/profile/compare',
      ready: (page) => page.getByText('Loading: Resume check'),
      told: (page) =>
        page.route(/\/api\/v1\/profile\/(health|gaps|careers|suggestions)$/, () => new Promise(() => undefined)),
    },
    {
      name: 'compare-new',
      path: '/profile/compare',
      ready: (page) => page.getByText('There is nothing to compare with the jobs.'),
      told: (page) =>
        page.route(/\/api\/v1\/profile(\/.*)?$/, (route) =>
          route.fulfill({
            status: 404,
            contentType: 'application/problem+json',
            json: { title: 'Not Found', status: 404, detail: 'No profile yet.' },
          }),
        ),
    },
  ]
}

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
    { name: 'not-found', path: '/nowhere', ready: heading('Page not found') },
  ]
}

const isInbox = ({ path }: Screen) => path.startsWith('/inbox')
const PARTS: Record<string, (request: APIRequestContext) => Screen[] | Promise<Screen[]>> = {
  'the inbox': async (request) => (await screensOf(request)).filter(isInbox),
  'jobs and profile': async (request) => (await screensOf(request)).filter((it) => !isInbox(it)),
  'the tracker': trackerScreensOf,
  'the agent': agentScreens,
  'what it learned': memoryScreens,
  'how you compare': compareScreens,
}

for (const size of SIZES) {
  for (const [part, screens] of Object.entries(PARTS)) {
    test(`every screen of ${part}, ${size.width} px`, async ({ page, refusals }) => {
      test.setTimeout(240_000)
      await page.setViewportSize(size)
      await page.goto('/login')
      await expect(page.getByLabel('Password')).toBeVisible()
      await look(page, 'login')
      await logIn(page)
      refusals.push(
        { status: 422, path: /\/decision$/ },
        { status: 409, path: /\/decision$/ },
        { status: 500, path: /\/api\/v1\// },
        { status: 404, path: /\/profile(\/\w+)?$/ },
      )
      for (const screen of await screens(page.request)) {
        await test.step(screen.name, async () => {
          await screen.told?.(page)
          await page.goto(screen.path)
          await screen.open?.(page)
          await expect(screen.ready(page)).toBeVisible()
          await look(page, screen.name)
          await walk(page, `${screen.name}, ${size.width} px`)
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        })
      }
    })
  }
}
