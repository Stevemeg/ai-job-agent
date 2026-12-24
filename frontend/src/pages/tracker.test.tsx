import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'
import { FakeEventSource } from '@/test/event-source'
import { job, playJobs } from '@/test/jobs'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'
import { stubSystemTheme } from '@/test/system-theme'
import { daysAgo, due, event, playTracker, tracked } from '@/test/tracker'

const main = () => within(screen.getByRole('main'))
const button = (name: string) => screen.findByRole('button', { name })
const group = (name: string) => screen.queryByRole('region', { name })
const timeline = () =>
  within(screen.getByRole('list', { name: 'What happened, newest first' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent)

const interview = tracked({
  job_id: 2,
  title: 'ML Engineer',
  status: 'interview',
  history: [event('interview'), event('applied', { created_at: daysAgo(9) })],
})
const saved = tracked({ job_id: 3, title: 'Research Engineer', status: 'save', history: [event('save')] })
const expired = tracked({
  job_id: 4,
  title: 'Old One',
  status: 'expired',
  history: [event('declined', { source: 'expiry', version: 1 })],
})

describe('the list', () => {
  test('has the groups in their order, and only those with a job', async () => {
    playTracker(saved, interview, expired, due())
    renderApp('/tracker')
    expect(await screen.findByText('You applied for 2 jobs. One led to an interview.')).toBeVisible()
    expect(main().getAllByRole('region').map((it) => it.getAttribute('aria-label'))).toEqual([
      'Time to follow up',
      'Interviews',
      'Saved',
    ])
    expect(group('Time to follow up')).toHaveTextContent('Data AnalystNorthwind, HyderabadApplied')
    expect(group('Interviews')).toHaveTextContent('ML EngineerNorthwind, HyderabadToday')
    expect(document.title).toBe('Tracker · Job Agent')
  })

  test('keeps the closed ones behind a button', async () => {
    playTracker(saved, expired)
    renderApp('/tracker')
    const show = await button('Show 1 closed')
    expect(show).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Old One')).not.toBeInTheDocument()
    await userEvent.click(show)
    expect(group('Closed')).toHaveTextContent('Old OneNorthwind, HyderabadExpired today')
    await userEvent.click(await button('Hide the closed ones'))
    expect(group('Closed')).not.toBeInTheDocument()
  })

  test('shows them when one of them is open', async () => {
    playTracker(saved, expired)
    renderApp('/tracker/4')
    expect(await screen.findByRole('region', { name: 'Closed' })).toBeVisible()
  })

  test('says how a job gets here while there is none, and leaves drafts to the inbox', async () => {
    playTracker(
      tracked({
        status: 'save',
        application_id: 7,
        application_status: 'awaiting_approval',
        history: [event('drafted')],
      }),
    )
    renderApp('/tracker')
    expect(await screen.findByText('Nothing applied for yet.')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Nothing is tracked yet' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Go to the inbox' })).toHaveAttribute('href', '/inbox')
    expect(screen.queryByText('Data Analyst')).not.toBeInTheDocument()
  })

  test('without a profile says what to do', async () => {
    server.use(http.get(api('/v1/tracker'), () => problem(404, 'No profile found.')))
    renderApp('/tracker')
    expect(await screen.findByRole('link', { name: 'Upload a resume' })).toHaveAttribute('href', '/profile')
  })

  test('is loading, and an error can be tried again', async () => {
    let answer = () => problem(422, 'The database is away.')
    server.use(
      http.get(api('/v1/tracker'), async () => {
        await delay(20)
        return answer()
      }),
    )
    renderApp('/tracker')
    expect(await screen.findByText('Loading the tracker…')).toBeInTheDocument()
    expect(await screen.findByText('The database is away.')).toBeVisible()
    answer = () => HttpResponse.json([saved])
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Research Engineer')).toBeVisible()
  })

  test('changes when something is logged elsewhere, but not under the pointer', async () => {
    const server = playTracker(tracked())
    renderApp('/tracker')
    const row = await screen.findByRole('link', { name: /Data Analyst/ })
    await userEvent.hover(row)
    server.change(tracked({ status: 'interview', history: [event('interview'), event('applied')] }))
    act(() => {
      FakeEventSource.last.emit('tracker')
    })
    expect(await screen.findByText('The list has changed.')).toBeVisible()
    expect(group('Interviews')).not.toBeInTheDocument()
    await userEvent.click(await button('Show it'))
    await waitFor(() => {
      expect(group('Interviews')).toBeVisible()
    })
  })
})

describe('a job', () => {
  test('says where it stands, what happened, and leads to what was sent', async () => {
    playTracker(due())
    renderApp('/tracker/101')
    expect(await screen.findByRole('heading', { name: 'Data Analyst', level: 2 })).toBeVisible()
    expect(screen.getByText('Northwind, Hyderabad. Match score 26.')).toBeVisible()
    expect(screen.getByText('You applied 8 days ago, and have not logged a reply.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'What you sent' })).toHaveAttribute('href', '/inbox/7')
    expect(screen.getByRole('link', { name: 'Open the job posting' })).toHaveAttribute(
      'href',
      'https://jobs.example/101',
    )
    const entries = timeline()
    expect(entries[0]).toBe('Time to follow upYesterday')
    expect(entries[1]).toMatch(
      /^You appliedWith version 2 of the resume and letter\. Referred by a college senior\..+, \d+:\d\d/,
    )
    expect(entries[2]).toMatch(/^You approved version 2/)
    expect(entries[3]).toMatch(/^The agent drafted a resume and a letter/)
    expect(screen.queryByText(/#7/)).not.toBeInTheDocument()
    expect(document.title).toBe('Data Analyst, Northwind · Job Agent')
  })

  test('tells of the email in Gmail, which was not sent', async () => {
    playTracker(due({ follow_up_draft: { status: 'done', external_id: 'd1', message_id: 'm' } }))
    renderApp('/tracker/101')
    expect(await screen.findByText(/draft of one in your Gmail, which was not sent/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open your Gmail drafts' })).toHaveAttribute(
      'href',
      'https://mail.google.com/mail/#drafts',
    )
  })

  test('says why there is no draft of an email', async () => {
    playTracker(due())
    renderApp('/tracker/101')
    expect(
      await screen.findByText(/the posting has no email address, or Gmail is not connected/),
    ).toBeVisible()
  })

  test('that waits for a decision leads to the inbox, and has nothing to log', async () => {
    playTracker(
      tracked({
        status: 'save',
        application_id: 7,
        application_status: 'awaiting_approval',
        history: [event('drafted')],
      }),
    )
    renderApp('/tracker/101')
    expect(await screen.findByText('Its draft is in the inbox.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open the application' })).toBeVisible()
    expect(screen.queryByLabelText('What happened?')).not.toBeInTheDocument()
  })

  test('that is not there is said, whatever the address', async () => {
    playTracker(tracked())
    renderApp('/tracker/5')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible()
  })

  test('a note with HTML in it is text', async () => {
    playTracker(tracked({ history: [event('applied', { your_note: '<img src=x onerror=alert(1)>' })] }))
    renderApp('/tracker/101')
    expect(await screen.findByText('<img src=x onerror=alert(1)>')).toBeVisible()
  })
})

describe('logging', () => {
  test('a follow-up ends the reminder, with a note', async () => {
    const { requests } = playTracker(due())
    renderApp('/tracker/101')
    await userEvent.type(await screen.findByLabelText('What happened?'), ' Wrote to Asha ')
    await userEvent.click(await button('I followed up'))
    const now = await screen.findByText('You applied 8 days ago, and followed up today.')
    expect(requests).toEqual([
      {
        path: '/api/v1/tracker/events',
        key: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
        body: {
          company: 'northwind',
          title: 'Data Analyst',
          event_type: 'followed_up',
          note: 'Wrote to Asha',
        },
      },
    ])
    expect(now.closest('p')).toHaveFocus()
    expect(timeline()[0]).toMatch(/^You followed upWrote to AshaToday, /)
    expect(group('No reply yet')).toBeVisible()
    expect(group('Time to follow up')).not.toBeInTheDocument()
    expect(screen.getByLabelText('What happened?')).toHaveValue('')
  })

  test('that you applied names the files you applied with', async () => {
    const { requests } = playTracker(
      tracked({
        status: 'approved',
        application_id: 7,
        application_status: 'ready_to_apply',
        history: [event('approved', { version: 1 })],
      }),
    )
    renderApp('/tracker/101')
    await userEvent.click(await button('I applied'))
    expect(await screen.findByText('You applied today.')).toBeVisible()
    expect(requests).toEqual([
      { path: '/api/v1/applications/7/applied', key: null, body: { note: null } },
    ])
  })

  test('happens once, however often the button is pressed', async () => {
    const { requests } = playTracker(tracked())
    renderApp('/tracker/101')
    await userEvent.dblClick(await button('Got an interview'))
    expect(await screen.findByText('You got an interview.')).toBeVisible()
    expect(requests).toHaveLength(1)
  })

  test('that got no answer is the same request when it is repeated', async () => {
    const { requests } = playTracker(tracked())
    const seen: (string | null)[] = []
    server.use(
      http.post(
        api('/v1/tracker/events'),
        ({ request }) => {
          seen.push(request.headers.get('idempotency-key'))
          return HttpResponse.error()
        },
        { once: true },
      ),
    )
    renderApp('/tracker/101')
    await userEvent.type(await screen.findByLabelText('What happened?'), 'Phone screen')
    await userEvent.click(await button('Got an interview'))
    expect(await screen.findByRole('alert')).toHaveTextContent('can’t be reached')
    expect(screen.getByLabelText('What happened?')).toHaveValue('Phone screen')
    await userEvent.click(await button('Got an interview'))
    expect(await screen.findByText('You got an interview.')).toBeVisible()
    expect(seen).toEqual([requests[0]?.key])
    // The next interview is another event.
    await userEvent.click(await button('They said no'))
    await screen.findByText('They said no.')
    expect(requests[1]?.key).not.toBe(requests[0]?.key)
  })
})

describe('a job added by hand', () => {
  test('opens once it is there', async () => {
    const { requests } = playTracker(saved)
    const app = renderApp('/tracker')
    await userEvent.click(await screen.findByRole('link', { name: 'Add a job yourself' }))
    await userEvent.type(screen.getByLabelText('Company'), 'Fernhill Labs')
    await userEvent.type(screen.getByLabelText('Job title'), 'Python Developer')
    await userEvent.selectOptions(screen.getByLabelText('What happened?'), 'I saved it')
    await userEvent.type(screen.getByLabelText('Note, if you want one'), 'On their own page')
    await userEvent.click(await button('Add to the tracker'))
    const title = await screen.findByRole('heading', { name: 'Python Developer' })
    expect(app.location()).toBe('/tracker/900')
    expect(title).toHaveFocus()
    expect(requests[0]?.body).toEqual({
      company: 'Fernhill Labs',
      title: 'Python Developer',
      event_type: 'save',
      note: 'On their own page',
    })
    expect(screen.getAllByText('Fernhill Labs')).toHaveLength(2) // in the list and on the sheet
    expect(screen.queryByRole('link', { name: 'Open it in Jobs' })).not.toBeInTheDocument()
  })

  test('that the agent knows is filled in, and keeps its score', async () => {
    playJobs(job())
    const { requests } = playTracker(saved)
    const app = renderApp('/jobs/101')
    await userEvent.click(await screen.findByRole('link', { name: 'Add it to the tracker' }))
    expect(app.location()).toBe('/tracker/new?job=101')
    expect(await screen.findByLabelText('Company')).toHaveValue('Lantern Learning')
    expect(screen.getByLabelText('Job title')).toHaveValue('GenAI Developer')
    await userEvent.click(await button('Add to the tracker'))
    await screen.findByRole('heading', { name: 'GenAI Developer' })
    expect(requests[0]?.body).toEqual({
      company: 'Lantern Learning',
      title: 'GenAI Developer',
      event_type: 'applied',
      note: null,
      match_score: 28.1,
      score_breakdown: job().score_breakdown,
    })
  })

  test('that is changed to another one has no score', async () => {
    playJobs(job())
    const { requests } = playTracker()
    const app = renderApp('/tracker/new?job=101')
    // Nothing is lost yet.
    await userEvent.click(await screen.findByRole('link', { name: 'Cancel' }))
    expect(app.location()).toBe('/tracker')
    await app.back()
    await userEvent.type(await screen.findByLabelText('Job title'), ' II')
    await userEvent.click(await button('Add to the tracker'))
    await screen.findByRole('heading', { name: 'GenAI Developer II' })
    expect(requests[0]?.body).not.toHaveProperty('match_score')
  })

  test('that is not there any more leaves an empty form', async () => {
    playJobs()
    playTracker()
    renderApp('/tracker/new?job=5')
    expect(await screen.findByLabelText('Company')).toHaveValue('')
  })

  test('needs a company and a title', async () => {
    const { requests } = playTracker()
    renderApp('/tracker/new')
    await userEvent.type(await screen.findByLabelText('Company'), 'Fernhill Labs')
    await userEvent.click(await button('Add to the tracker'))
    expect(screen.getByText('Enter the job title.')).toBeVisible()
    expect(screen.getByLabelText('Job title')).toHaveFocus()
    expect(screen.getByLabelText('Job title')).toHaveAccessibleDescription('Enter the job title.')
    expect(requests).toEqual([])
  })

  test('asks before what was typed is lost', async () => {
    playTracker(saved)
    const app = renderApp('/tracker/new')
    await userEvent.type(await screen.findByLabelText('Company'), 'F')
    await userEvent.click(screen.getByRole('link', { name: 'Cancel' }))
    await userEvent.click(await button('Stay here'))
    expect(app.location()).toBe('/tracker/new')
    await userEvent.click(screen.getByRole('link', { name: 'Cancel' }))
    await userEvent.click(await button('Leave without saving'))
    expect(app.location()).toBe('/tracker')
  })
})

test('on a phone the list, a job and the form are pages', async () => {
  stubSystemTheme('light', { phone: true })
  playTracker(due(), expired)
  const app = renderApp('/tracker')
  await userEvent.click(await button('Show 1 closed'))
  await userEvent.click(screen.getByRole('link', { name: /Old One/ }))
  expect(await screen.findByRole('heading', { name: 'Old One', level: 1 })).toBeVisible()
  expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('link', { name: 'Tracker' }))
  expect(app.location()).toBe('/tracker')
  expect(group('Closed')).toBeVisible()
  await userEvent.click(screen.getByRole('link', { name: 'Add a job yourself' }))
  expect(await screen.findByRole('heading', { name: 'Add a job yourself', level: 1 })).toBeVisible()
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeVisible()
})
