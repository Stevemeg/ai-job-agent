import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'
import type { Overview } from '@/api/queries'
import { formatNumber } from '@/lib/format'
import { FakeEventSource } from '@/test/event-source'
import { agentResult, overview } from '@/test/fixtures'
import { playProfile } from '@/test/profile'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'

const answer = (changes: Partial<Overview>) => {
  server.use(http.get(api('/v1/overview'), () => HttpResponse.json(overview(changes))))
}
const button = (name: string) => screen.findByRole('button', { name })
const today = (hours: number, minutes: number) => {
  const time = new Date()
  time.setHours(hours, minutes, 0, 0)
  return time.toISOString()
}
const tomorrow = (hours: number) => {
  const time = new Date()
  time.setDate(time.getDate() + 1)
  time.setHours(hours, 0, 0, 0)
  return time.toISOString()
}
const drafted: Overview['last_agent_run'] = {
  state: 'done',
  attempts: 1,
  detail: '',
  started_at: today(9, 16),
  result: agentResult(),
}
const lastScan = overview().last_scan
const reading = (changes: Partial<NonNullable<Overview['last_scan']['result']>>) => ({
  ...lastScan,
  started_at: today(9, 4),
  result: { ...lastScan.result, ...changes } as Overview['last_scan']['result'],
})

/** A section by its heading. */
async function section(name: string) {
  const found = await screen.findByRole('region', { name })
  return { ...within(found), text: found.textContent, element: found }
}
/** The facts of "Right now": "label value note". */
async function rightNow() {
  const { element } = await section('Right now')
  return [...element.querySelectorAll('dl > div')].map((fact) =>
    [...fact.querySelectorAll('dt, dd:not([aria-hidden])')].map((it) => it.textContent).join(' | '),
  )
}

describe('the last drafting run', () => {
  test('is a sum with links to what is behind it', async () => {
    answer({ last_agent_run: drafted })
    renderApp('/agent')
    const run = await section('From 937 jobs to 5 drafts')
    expect(run.getByText(/^Last drafting run, today at 9:16/)).toBeVisible()
    expect(run.getAllByRole('row').map((row) => row.textContent)).toEqual([
      '937jobs score 20 or more and have no draft yet',
      '−911are not in your locations',
      '−6have a title word you rule out, like “senior”',
      '−2are ones to avoid See what it learned',
      '18are left',
      '−13wait, because one run starts 5 at most',
      '5drafts were started Open the inbox',
    ])
    expect(run.getByRole('link', { name: 'See what it learned' })).toHaveAttribute(
      'href',
      '/agent/memory',
    )
    expect(run.getByRole('link', { name: 'Open the inbox' })).toHaveAttribute('href', '/inbox')
    expect(document.title).toBe('Agent · Job Agent')
  })

  test('from before the whole sum was written down says so', async () => {
    answer({
      last_agent_run: { ...drafted, result: agentResult({ considered: null, over_cap: null }) },
    })
    renderApp('/agent')
    const run = await section('5 drafts were started')
    expect(run.getByText(/this is no complete sum/)).toBeVisible()
    expect(run.queryByText('are left')).not.toBeInTheDocument()
    expect(run.queryByText('−')).not.toBeInTheDocument()
  })

  test.each<[string, Overview['last_agent_run'], string, string]>([
    ['never', { state: 'idle', attempts: 0, detail: '' }, 'Nothing drafted yet', 'writes a resume'],
    [
      'nothing to draft',
      { ...drafted, result: agentResult({ considered: 0, over_cap: 0, excluded: {}, dispatched: [] }) },
      'Nothing to draft this time',
      'No job without a draft scores high enough.',
    ],
    [
      'no profile',
      { ...drafted, result: { formula_version: 'v2', skipped: 'no candidate profile yet', triaged: 0, skipped_existing: 0 } },
      'The last run had no profile to draft from',
      'Go to your profile',
    ],
    [
      'running',
      { ...drafted, state: 'running', result: null, detail: 'Task #9 running (attempt 1/5).' },
      'Choosing jobs and drafting',
      'The drafts come to the inbox.',
    ],
    [
      'tried again',
      {
        ...drafted,
        state: 'running',
        max_attempts: 5,
        result: null,
        detail: 'Task #9 retrying: attempt 1/5 failed (LLMRateLimitedError: slow down).',
      },
      'Choosing jobs and drafting',
      'Attempt 1 of 5 did not finish. The language model takes no more requests for the moment.',
    ],
    [
      'failed',
      { ...drafted, state: 'failed', result: null, detail: 'LLMUnavailableError: gone' },
      'The last drafting run did not finish',
      'The language model could not be reached.',
    ],
  ])('%s', async (_, last_agent_run, title, text) => {
    answer({ last_agent_run })
    renderApp('/agent')
    expect((await section(title)).text).toContain(text)
    expect(screen.queryByText(/Task #/)).not.toBeInTheDocument()
  })
})

describe('the last reading of the job boards', () => {
  test('says what came of it, and who did not answer', async () => {
    answer({
      last_scan: reading({
        inserted: 41,
        changed: 7,
        updated: 8966,
        sources_ok: 31,
        duration_s: 720,
        sources_failed: [
          { source: 'lever', slug: 'tarn', company: 'Tarn Software', error: 'HTTP 404 (board not found)' },
        ],
      }),
    })
    renderApp('/agent')
    const scan = await section('31 of 32 job boards answered')
    expect(scan.getByText(/^Last reading, today at 9:04.+, 12 minutes$/)).toBeVisible()
    expect(scan.getByText('41 new jobs and 7 changed ones. The other 8,959 are as before.')).toBeVisible()
    expect(scan.text).toContain('Tarn Software did not answer (page not found). Its jobs stay')
  })

  test.each([
    [{ inserted: 1, changed: 1, updated: 1 }, '1 new job and 1 changed one.'],
    [{ inserted: 2, changed: 0, updated: 5 }, '2 new jobs. The other 5 are as before.'],
    [{ inserted: 0, changed: 3, updated: 5 }, 'No new jobs, and 3 changed ones. The other 2 are as before.'],
    [{ inserted: 0, changed: 0, updated: 5 }, 'No new jobs, and none changed.'],
  ])('%#: %s', async (numbers, text) => {
    answer({ last_scan: reading({ ...numbers, sources_ok: 32, sources_failed: [] }) })
    renderApp('/agent')
    expect((await section('All 32 job boards answered')).getByText(text)).toBeVisible()
  })

  test('lists several boards, by their address where there is no name', async () => {
    answer({
      last_scan: reading({
        sources_failed: [
          { source: 'lever', slug: 'tarn', company: 'Tarn Software', error: 'HTTP 404' },
          { source: 'ashby', slug: 'fenwick', error: 'ReadTimeout: …' },
        ],
        rank_skipped: 'no candidate profile yet',
      }),
    })
    renderApp('/agent')
    const scan = await section('30 of 32 job boards answered')
    expect(scan.getAllByRole('listitem').map((it) => it.textContent)).toEqual([
      'Tarn Software (page not found)',
      'fenwick (it took too long)',
    ])
    expect(scan.getByText(/They have no score/)).toBeVisible()
  })

  test('never', async () => {
    answer({ last_scan: { state: 'idle', attempts: 0, detail: 'No scan has run yet.' } })
    renderApp('/agent')
    await section('The job boards were not read yet')
  })

  test('not finished', async () => {
    answer({ last_scan: { state: 'failed', attempts: 3, detail: 'AllSourcesFailed: 32 of 32' } })
    renderApp('/agent')
    expect((await section('The last reading did not finish')).text).toContain('No job board answered.')
  })
})

describe('right now', () => {
  test('all is well', async () => {
    answer({
      scheduler: { ok: true, leader: 'host-1', next_scan_at: tomorrow(9) },
      token_budget: { ok: true, budget: 150_000, used_today: 58_243, resets_at: tomorrow(0) },
    })
    renderApp('/agent')
    const facts = await rightNow()
    expect(facts[0]).toBe('Worker | Running')
    expect(facts[1]).toMatch(/^Next reading \| Tomorrow, 9:00/)
    expect(facts[2]).toBe('Waiting to be done | Nothing')
    expect(facts[3]).toMatch(/^Job ranking \| Up to date \| Ranked .*2026/)
    expect(facts[4]).toBe(
      `Language model today | ${formatNumber(58_243)} of ${formatNumber(150_000)} | Tokens. Starts again at midnight; until then, drafts over the limit wait.`,
    )
    const bar = (await section('Right now')).element.querySelectorAll('rect')[1]
    expect(bar).toHaveAttribute('width', '38.83%')
  })

  test('says what to do about what is wrong', async () => {
    answer({
      worker: { ok: false, alive: 0 },
      scheduler: { ok: false, alive: 0 },
      queue: { ok: false, due: 3, running: 1, lag_s: 1900 },
      ranking: { state: 'outdated', ranked_at: '2026-12-20T07:10:00Z' },
      token_budget: { ok: true, budget: 100, used_today: 130, exhausted: true, waiting_tasks: 2, resets_at: today(5, 30) },
    })
    renderApp('/agent')
    const facts = await rightNow()
    expect(facts[0]).toBe('Worker | Not running | Drafts and decisions wait until a worker starts.')
    expect(facts[1]).toMatch(/^Next reading \| Not planned \| The scheduler is not running\./)
    expect(facts[2]).toBe(
      'Waiting to be done | 3, 1 being done | The longest wait is 32 min, which is longer than it should be.',
    )
    expect(facts[3]).toMatch(/Outdated \| Your profile changed after it\. Ranked .+ Go to the jobs$/)
    expect(facts[4]).toMatch(
      /130 of 100 \| Tokens\. Used up\. Starts again today at 5:30.+; until then, drafts over the limit wait\. 2 waiting for that now\.$/,
    )
  })

  test('no daily limit has no bar; no ranking says what to do; errors are shown', async () => {
    answer({
      worker: { ok: false, error: 'OperationalError: gone' },
      ranking: { state: 'none' },
      token_budget: { ok: true, budget: null, used_today: 9 },
    })
    renderApp('/agent')
    const facts = await rightNow()
    expect(facts[0]).toBe('Worker | Unknown | OperationalError: gone')
    expect(facts[3]).toMatch(/^Job ranking \| None yet \| Jobs are listed once they are ranked/)
    expect(facts[4]).toBe('Language model today | 9 | Tokens. There is no daily limit.')
    expect((await section('Right now')).element.querySelector('rect')).toBeNull()
  })

  test('counts the applications', async () => {
    renderApp('/agent')
    const all = await section('3 applications so far')
    expect(all.getByText('2 waiting for you')).toBeVisible()
    expect(all.text).toContain('Waiting for a decision2')
    expect(all.text).toContain('Declined1')
    expect(all.text).toContain('Email drafted in Gmail0')
  })
})

describe('starting', () => {
  const play = (changes: Partial<Overview> = {}, refusal?: { status: number; detail: string }) => {
    let now = overview({ last_agent_run: drafted, ...changes })
    const started: string[] = []
    const running = { state: 'running', attempts: 0, detail: 'Task #5 queued, waiting for a worker (attempt 0/3).', created_at: today(9, 30) }
    const start = (path: string, change: Partial<Overview>) =>
      http.post(api(path), async () => {
        started.push(path)
        await delay(10)
        if (refusal) return problem(refusal.status, refusal.detail)
        now = { ...now, ...change }
        return HttpResponse.json(running, { status: 202 })
      })
    server.use(
      http.get(api('/v1/overview'), () => HttpResponse.json(now)),
      start('/v1/scans', { last_scan: running }),
      start('/v1/agent/runs', { last_agent_run: running }),
    )
    return {
      started,
      change: (changes: Partial<Overview>) => {
        now = { ...now, ...changes }
      },
      running,
    }
  }

  test('asks first, and says what will happen', async () => {
    playProfile()
    const { started } = play()
    renderApp('/agent')
    await userEvent.click(await button('Read job boards now'))
    const ask = screen.getByRole('heading', { name: 'Read the job boards now?' })
    expect(ask).toHaveFocus()
    expect(screen.getByText(/several minutes and a lot of memory/)).toBeVisible()
    await userEvent.click(await button('Cancel'))
    expect(ask).not.toBeInTheDocument()
    expect(await button('Read job boards now')).toHaveFocus()
    expect(started).toEqual([])
  })

  test('the reading runs, and its button is off', async () => {
    playProfile()
    const { started } = play()
    renderApp('/agent')
    await userEvent.click(await button('Read job boards now'))
    await userEvent.dblClick(await button('Read them now'))
    const heading = await screen.findByRole('heading', { name: 'Reading the job boards' })
    await waitFor(() => {
      expect(heading).toHaveFocus()
    })
    expect(started).toEqual(['/v1/scans'])
    expect(await button('Reading job boards…')).toBeDisabled()
    expect(await button('Draft now')).toBeEnabled()
    expect(screen.queryByText('Read the job boards now?')).not.toBeInTheDocument()
    expect(screen.getByText(/^Asked for today at 9:30.+, waiting for its turn$/)).toBeVisible()
  })

  test('one that runs already is no error', async () => {
    playProfile()
    const { change, running } = play({}, { status: 409, detail: 'An agent run is already in progress.' })
    renderApp('/agent')
    await userEvent.click(await button('Draft now'))
    change({ last_agent_run: running })
    await userEvent.click(await button('Start drafting'))
    const heading = await screen.findByRole('heading', { name: 'Choosing jobs and drafting' })
    await waitFor(() => {
      expect(heading).toHaveFocus()
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(await button('Drafting…')).toBeDisabled()
  })

  test('any other refusal is shown, and the buttons still work', async () => {
    playProfile()
    play({}, { status: 409, detail: 'No candidate profile.' })
    renderApp('/agent')
    await userEvent.click(await button('Draft now'))
    await userEvent.click(await button('Start drafting'))
    expect(await screen.findByRole('alert')).toHaveTextContent('No candidate profile.')
    expect(await button('Start drafting')).toBeEnabled()
  })

  test('without a worker or tokens says that it waits', async () => {
    playProfile()
    play({
      worker: { ok: false, alive: 0 },
      token_budget: { ok: true, budget: 100, used_today: 100, exhausted: true, resets_at: tomorrow(0) },
    })
    renderApp('/agent')
    await userEvent.click(await button('Draft now'))
    expect(screen.getByText('Today’s tokens are used up.').parentElement).toHaveTextContent(
      /The drafts wait until there are new ones, tomorrow at 12:00/,
    )
    expect(screen.getByText('No worker is running.').parentElement).toHaveTextContent(
      'This waits until one starts.',
    )
    await userEvent.click(await button('Start drafting'))
    const run = await section('Choosing jobs and drafting')
    await waitFor(() => {
      expect(run.element).toHaveTextContent('No worker is running. This waits until one starts.')
    })
  })

  test('without a profile there is nothing to draft from', async () => {
    server.use(http.get(api('/v1/profile'), () => problem(404, 'No profile found.')))
    const { started } = play()
    renderApp('/agent')
    await userEvent.click(await button('Draft now'))
    expect(await screen.findByText(/nothing to draft from/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Start drafting' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Upload a resume' })).toHaveAttribute('href', '/profile')
    await userEvent.click(await button('Read job boards now'))
    expect(await screen.findByText(/stored without a score/)).toBeVisible()
    expect(started).toEqual([])
  })

  test('a failed run can be tried again, which asks as well', async () => {
    playProfile()
    const { started } = play({ last_agent_run: { state: 'failed', attempts: 5, detail: 'X: y' } })
    renderApp('/agent')
    await userEvent.click(await button('Try again'))
    expect(screen.getByRole('heading', { name: 'Draft for the best matches now?' })).toHaveFocus()
    expect(started).toEqual([])
  })

  test('that is done elsewhere closes the question', async () => {
    playProfile()
    const { change, running } = play()
    renderApp('/agent')
    await userEvent.click(await button('Read job boards now'))
    change({ last_scan: running })
    act(() => {
      FakeEventSource.last.emit('task')
    })
    expect(await button('Reading job boards…')).toBeDisabled()
    expect(screen.queryByText('Read the job boards now?')).not.toBeInTheDocument()
  })
})

test('is loading, then not', async () => {
  server.use(
    http.get(api('/v1/overview'), async () => {
      await delay(100)
      return HttpResponse.json(overview())
    }),
  )
  renderApp('/agent')
  expect(await screen.findByText('Loading what the agent does…')).toBeInTheDocument()
  await section('Right now')
  expect(screen.queryByText('Loading what the agent does…')).not.toBeInTheDocument()
})

test('an error can be tried again, and keeps what was there', async () => {
  const fail = http.get(api('/v1/overview'), () => problem(400, 'The profile is broken.'))
  server.use(fail)
  renderApp('/agent')
  expect(await screen.findByRole('alert')).toHaveTextContent('The profile is broken.')
  answer({})
  await userEvent.click(await button('Try again'))
  await section('Right now')
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()

  expect(screen.getByText(/Version 2\.0\.0/)).toBeVisible()
  server.use(fail)
  await userEvent.click(await button('Refresh'))
  expect(await screen.findByRole('alert')).toBeVisible()
  await section('Right now')
})
