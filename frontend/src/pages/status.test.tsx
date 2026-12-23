import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'
import type { Overview } from '@/api/queries'
import { overview } from '@/test/fixtures'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'

const answer = (changes: Partial<Overview>) => {
  server.use(http.get(api('/v1/overview'), () => HttpResponse.json(overview(changes))))
}

/** A card by its heading; facts are read as "label value". */
async function card(title: string) {
  const heading = await screen.findByRole('heading', { name: title, level: 2 })
  const section = heading.closest('section')
  if (!section) throw new Error(`${title} is not in a card`)
  const facts = [...section.querySelectorAll('dl > div')].map((fact) =>
    [...fact.children].map((part) => part.textContent).join(': '),
  )
  return { ...within(section), facts }
}

test('shows what the API says', async () => {
  renderApp('/status')
  const applications = await card('Applications')
  expect(applications.getByText('2 awaiting your approval')).toBeVisible()
  expect(applications.facts).toContain('Awaiting approval: 2')
  expect(applications.facts).toContain('Declined: 1')
  expect(applications.facts).toContain('Email drafted: 0')

  const scan = await card('Last scan')
  expect(scan.getByText('Done')).toBeVisible()
  expect(scan.facts).toEqual(
    expect.arrayContaining(['New jobs: 41', 'Changed jobs: 7', 'Job boards that failed: 1']),
  )
  expect((await card('Job ranking')).getByText('Current')).toBeVisible()
  expect((await card('LLM tokens today')).facts).toEqual([
    `Used: ${(1234).toLocaleString()}`,
    `Daily budget: ${(1_000_000).toLocaleString()}`,
  ])
  expect((await card('System')).getAllByText('OK')).toHaveLength(3)
  expect(document.title).toBe('Status · AI Job Agent')
})

describe('nothing yet', () => {
  test('is said in words, not as zeros', async () => {
    answer({
      awaiting_approval: 0,
      applications: {},
      ranking: { state: 'none' },
      last_scan: { state: 'idle', attempts: 0, detail: 'No scan has run yet.' },
    })
    renderApp('/status')
    expect((await card('Applications')).getByText('No applications yet')).toBeVisible()
    expect((await card('Job ranking')).getByText('No ranking for your profile yet')).toBeVisible()
    expect((await card('Last scan')).getByText('No scan has run yet')).toBeVisible()
    expect((await card('Last agent run')).getByText('The agent has not run yet')).toBeVisible()
  })
})

test('an outdated ranking is explained', async () => {
  answer({ ranking: { state: 'outdated', ranked_at: '2026-12-20T07:10:00Z' } })
  renderApp('/status')
  const ranking = await card('Job ranking')
  expect(ranking.getByText('Outdated')).toBeVisible()
  expect(ranking.getByText(/Your profile changed after this ranking/)).toBeVisible()
})

test('problems of the system stand out', async () => {
  answer({
    worker: { ok: false, alive: 0 },
    queue: { ok: false, error: 'OperationalError: gone' },
    token_budget: { ok: true, budget: null, used_today: 9, exhausted: true, waiting_tasks: 3 },
  })
  renderApp('/status')
  const system = await card('System')
  expect(system.getAllByText('Problem')).toHaveLength(2)
  expect(system.getByText('Not running')).toBeVisible()
  expect(system.getByText('OperationalError: gone')).toBeVisible()
  const budget = await card('LLM tokens today')
  expect(budget.getByText('Used up')).toBeVisible()
  expect(budget.facts).toEqual(['Used: 9', 'Daily budget: No limit', 'Tasks waiting for tomorrow: 3'])
})

test('is loading, then not', async () => {
  server.use(
    http.get(api('/v1/overview'), async () => {
      await delay(100)
      return HttpResponse.json(overview())
    }),
  )
  renderApp('/status')
  expect(await screen.findByText('Loading the status…')).toBeInTheDocument()
  await card('Applications')
  expect(screen.queryByText('Loading the status…')).not.toBeInTheDocument()
})

test('an error can be tried again, and keeps what was there', async () => {
  const fail = http.get(api('/v1/overview'), () => problem(400, 'The profile is broken.'))
  server.use(fail)
  renderApp('/status')
  expect(await screen.findByRole('alert')).toHaveTextContent('The profile is broken.')
  answer({})
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await card('Applications')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  server.use(fail)
  await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect((await card('Applications')).getByText('2 awaiting your approval')).toBeVisible()
})
