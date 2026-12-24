import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, test, vi } from 'vitest'
import type { ApplicationDetail } from '@/api/applications'
import { decision, detail, PARAGRAPHS, playApplications, point } from '@/test/applications'
import { FakeEventSource } from '@/test/event-source'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'
import { stubSystemTheme } from '@/test/system-theme'

/** Something changed on the server: what the page shows is fetched again. */
const arrives = () => {
  act(() => {
    FakeEventSource.last.emit('application')
  })
}

const second = (changes: Partial<ApplicationDetail> = {}) =>
  detail({ id: 2, title: 'Data Engineer', points: [], match_score: 30.2, ...changes })

const title = (name: string | RegExp = 'Machine Learning Engineer', level = 2) =>
  screen.findByRole('heading', { name, level })
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const letter = () => screen.getByRole('article')
const marks = () =>
  [...letter().querySelectorAll('mark')].map((mark) => mark.textContent)

describe('the queue', () => {
  test('has a group for each kind, and hides the empty ones', async () => {
    playApplications(
      detail(),
      second(),
      detail({
        id: 3,
        title: 'Ready One',
        status: 'ready_to_apply',
        last_decision: decision({ state: 'done' }),
      }),
      detail({ id: 4, title: 'Broken One', status: 'failed', error: 'LLMUnavailableError: gone' }),
    )
    renderApp('/inbox')
    const waiting = within(await screen.findByRole('region', { name: 'Waiting for you' }))
    expect(screen.getByRole('heading', { name: 'Waiting for you', level: 1 })).toBeVisible()
    expect(waiting.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Machine Learning EngineerNorthwind, BerlinMatch score 363 to check',
      'Data EngineerNorthwind, BerlinMatch score 30All checked',
    ])
    expect(screen.getByRole('region', { name: 'Ready to apply' })).toHaveTextContent(
      'Ready One, NorthwindApproved today, files built',
    )
    expect(screen.getByRole('region', { name: 'Did not finish' })).toHaveTextContent(
      'The language model could not be reached. Finished steps are kept.',
    )
    expect(screen.queryByRole('region', { name: 'Being drafted' })).not.toBeInTheDocument()
  })

  test('has the ones to follow up on, which lead to the tracker', async () => {
    playApplications(detail())
    const due = detail({
      id: 5,
      job_id: 105,
      title: 'Data Analyst',
      status: 'ready_to_apply',
      follow_up_due: true,
      applied_at: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    })
    server.use(http.get(api('/v1/follow-ups/due'), () => HttpResponse.json([due])))
    renderApp('/inbox')
    const group = await screen.findByRole('region', { name: 'Time to follow up' })
    expect(group).toHaveTextContent('Data Analyst, NorthwindApplied 8 days ago, no reply logged')
    expect(within(group).getByRole('link')).toHaveAttribute('href', '/tracker/105')
    // They don't wait for a decision, so the number stays that of the drafts.
    expect(screen.getByRole('link', { name: 'Inbox 1 waiting for you' })).toBeVisible()
  })

  test('has every decision that stopped halfway, also of what is not open any more', async () => {
    const failed = {
      application_id: 9,
      title: 'Data Engineer',
      company: 'Civic Grid',
      status: 'declined',
      error: 'LLMUnavailableError: no answer',
      version: 1,
      approval_id: 90,
      decision: 'decline',
      application_version: 1,
      task_id: 900,
    }
    playApplications(detail())
    let list = [failed]
    const retried: unknown[] = []
    server.use(
      http.get(api('/v1/decisions/failed'), () => HttpResponse.json(list)),
      http.post(api('/v1/applications/:id/decision/retry'), ({ params }) => {
        retried.push(params.id)
        list = []
        return HttpResponse.json({}, { status: 202 })
      }),
    )
    renderApp('/inbox')
    const group = await screen.findByRole('region', { name: 'Did not finish' })
    expect(group).toHaveTextContent(
      'Data Engineer, Civic GridDeclining it did not finish. The language model could not be reached.',
    )
    expect(within(group).getByRole('link')).toHaveAttribute('href', '/inbox/9')
    await userEvent.click(
      within(group).getByRole('button', { name: 'Try again: Data Engineer, Civic Grid' }),
    )
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Did not finish' })).not.toBeInTheDocument()
    })
    expect(retried).toEqual(['9'])
  })

  test('says once what did not finish, with the reason of the decision', async () => {
    const application = detail({
      error: null,
      last_decision: decision({ decision: 'edit', state: 'failed' }),
    })
    playApplications(application)
    server.use(
      http.get(api('/v1/decisions/failed'), () =>
        HttpResponse.json([
          {
            application_id: application.id,
            title: application.title,
            company: 'Northwind',
            status: 'awaiting_approval',
            error: 'OSError: the disk is full',
            version: 1,
            approval_id: 1,
            decision: 'edit',
            application_version: 1,
            task_id: 1,
          },
        ]),
      ),
    )
    renderApp('/inbox')
    const group = await screen.findByRole('region', { name: 'Did not finish' })
    expect(within(group).getAllByRole('listitem')).toHaveLength(1)
    await waitFor(() => {
      expect(group).toHaveTextContent('Saving your changes did not finish. OSError: the disk is full')
    })
  })

  test('shows the rest when the other two lists are not there', async () => {
    playApplications(detail())
    server.use(
      http.get(api('/v1/follow-ups/due'), () => problem(422, 'no')),
      http.get(api('/v1/decisions/failed'), () => problem(422, 'no')),
    )
    renderApp('/inbox')
    expect(await screen.findByRole('region', { name: 'Waiting for you' })).toBeVisible()
  })

  test('opens the first one on the desk, and leaves the list on a phone', async () => {
    playApplications(detail(), second())
    const app = renderApp('/inbox')
    await title()
    expect(app.location()).toBe('/inbox/1')
  })

  test('on a phone is a page, and an application another one', async () => {
    stubSystemTheme('light', { phone: true })
    playApplications(detail(), second())
    const app = renderApp('/inbox')
    await userEvent.click(await screen.findByRole('link', { name: /Data Engineer/ }))
    await title('Data Engineer', 1)
    expect(app.location()).toBe('/inbox/2')
    expect(screen.queryByRole('region', { name: 'Waiting for you' })).not.toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Inbox' }))
    await screen.findByRole('region', { name: 'Waiting for you' })
    expect(app.location()).toBe('/inbox')
  })

  test('says so when nothing waits, and opens nothing by itself later', async () => {
    const played = playApplications(detail({ status: 'drafting' }))
    const app = renderApp('/inbox')
    await screen.findByRole('region', { name: 'Being drafted' })
    expect(screen.getAllByText('Nothing is waiting for you').length).toBeGreaterThan(0)
    played.change(1, { status: 'awaiting_approval' })
    arrives()
    await screen.findByRole('region', { name: 'Waiting for you' })
    expect(app.location()).toBe('/inbox')
    expect(screen.queryByText('Nothing is waiting for you')).not.toBeInTheDocument()
  })

  test('does not move under the pointer', async () => {
    const played = playApplications(detail(), second({ status: 'drafting' }))
    renderApp('/inbox')
    const waiting = await screen.findByRole('region', { name: 'Waiting for you' })
    await userEvent.hover(within(waiting).getByRole('link'))
    played.change(2, { status: 'awaiting_approval' })
    arrives()
    await screen.findByText('The list has changed.')
    expect(within(waiting).getAllByRole('link')).toHaveLength(1)
    await userEvent.click(await button('Show it'))
    expect(within(waiting).getAllByRole('link')).toHaveLength(2)
    expect(screen.queryByText('The list has changed.')).not.toBeInTheDocument()
  })

  test('counts in the navigation what waits', async () => {
    playApplications(detail(), second())
    renderApp('/status')
    expect(await screen.findByRole('link', { name: 'Inbox 2 waiting for you' })).toBeVisible()
  })

  test('an error can be tried again', async () => {
    server.use(http.get(api('/v1/applications'), () => problem(400, 'Something is off.')))
    renderApp('/inbox')
    expect(await screen.findByRole('alert')).toHaveTextContent('Something is off.')
    playApplications(detail())
    await userEvent.click(await button('Try again'))
    await title()
  })

  test('starts a failed draft again', async () => {
    playApplications(detail({ status: 'failed', error: 'RuntimeError: x' }))
    const retried = vi.fn()
    server.use(
      http.post(api('/v1/applications/1/retry'), () => {
        retried()
        return HttpResponse.json({ application_id: 1, status: 'queued' }, { status: 202 })
      }),
    )
    renderApp('/inbox')
    await userEvent.click(await button('Try again: Machine Learning Engineer, Northwind'))
    await waitFor(() => {
      expect(retried).toHaveBeenCalledOnce()
    })
  })
})

describe('the letter', () => {
  test('marks what the checker found, and only that', async () => {
    playApplications(detail())
    renderApp('/inbox/1')
    await title()
    expect(marks()).toEqual([
      'Kubernetes',
      'At Example Labs I led a team of nine people.',
      'Orbit',
    ])
    expect(letter()).toHaveTextContent('Kubernetes is not in your profile')
    expect(letter()).toHaveTextContent('Orbit is from the job posting')
    expect(letter()).toHaveTextContent('Three points need your eye.')
  })

  test('on a phone starts with how much there is to look at, and leads to it', async () => {
    stubSystemTheme('light', { phone: true })
    playApplications(detail())
    renderApp('/inbox/1')
    await title('Machine Learning Engineer', 1)
    expect(screen.getByText(/need your eye/)).toHaveTextContent(/^3 points need your eye$/)
    expect(screen.queryByRole('link', { name: 'Open the job posting' })).not.toBeInTheDocument()
    await userEvent.click(await button('Go to the first'))
    expect(document.activeElement).toHaveTextContent('Kubernetes is not in your profile')
    await userEvent.click(screen.getByRole('link', { name: 'Match' }))
    expect(screen.getByRole('link', { name: 'Open the job posting' })).toBeVisible()
  })

  test('a claim that fits no sentence marks nothing, and is still said', async () => {
    playApplications(
      detail({
        points: [
          point({
            kind: 'claim',
            text: 'Has a doctorate in physics',
            reason: 'the quote is not in the profile (verbatim)',
          }),
        ],
      }),
    )
    renderApp('/inbox/1')
    await title()
    expect(marks()).toEqual([])
    expect(letter()).toHaveTextContent('“Has a doctorate in physics”')
    expect(letter()).toHaveTextContent('The quote is not in the profile (verbatim).')
  })

  test('a point without a paragraph is said too', async () => {
    playApplications(detail({ points: [point({ paragraph: null }), point({ paragraph: 9, text: 'Zig' })] }))
    renderApp('/inbox/1')
    await title()
    expect(letter()).toHaveTextContent('Kubernetes is not in your profile')
    expect(letter()).toHaveTextContent('Zig is not in your profile')
  })

  test('that contains HTML shows it as text', async () => {
    const html = '<img src=x onerror="alert(1)"> and <b>Kubernetes</b> &amp; <script>alert(2)</script>'
    playApplications(
      detail({
        title: '<i>Engineer</i>',
        documents: { cover_letter_paragraphs: [html], resume_projects: [] },
        points: [point()],
      }),
    )
    renderApp('/inbox/1')
    await title('<i>Engineer</i>')
    expect(letter()).toHaveTextContent(html)
    expect(marks()).toEqual(['Kubernetes'])
    expect(letter().querySelector('img, b, i, script')).toBeNull()
  })

  test('keeps what passed closed', async () => {
    playApplications(detail())
    renderApp('/inbox/1')
    await title()
    expect(screen.getByText('Evidence for Built a retrieval service', { exact: false })).not.toBeVisible()
    await userEvent.click(screen.getByText('1 claim matches your profile'))
    expect(screen.getByText('Evidence for Built a retrieval service', { exact: false })).toBeVisible()
  })
})

test('every tab has its own address', async () => {
  playApplications(detail())
  const app = renderApp('/inbox/1/resume')
  await title()
  expect(screen.getByRole('link', { name: 'Resume changes' })).toHaveAttribute('aria-current', 'page')
  expect(letter()).toHaveTextContent('One of your two projects was rewritten for this job.')
  expect(letter()).toHaveTextContent('The rewrite was not used')
  expect(letter()).toHaveTextContent('It said “Spark”, which your profile does not say.')
  await userEvent.click(screen.getByRole('link', { name: 'Why it matched' }))
  expect(app.location()).toBe('/inbox/1/match')
  expect(letter()).toHaveTextContent('Skills you share8.0 of 40')
  expect(letter()).toHaveTextContent('Seniority2.6 of 10')
  await userEvent.click(screen.getByRole('link', { name: 'Cover letter' }))
  expect(app.location()).toBe('/inbox/1')
})

test.each(['/inbox/99', '/inbox/1/nothing', '/inbox/abc'])('%s is not found', async (path) => {
  playApplications(detail())
  renderApp(path)
  expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible()
})

describe('a decision', () => {
  test('is sent once, however often it is clicked', async () => {
    const { requests } = playApplications(detail())
    renderApp('/inbox/1')
    const approve = await button('Approve with 3 open points')
    act(() => {
      approve.click()
      approve.click()
    })
    expect(await screen.findByRole('heading', { name: 'Building your files' })).toHaveFocus()
    expect(requests).toEqual([
      {
        path: '/api/v1/applications/1/decision',
        body: { action: 'approve', version: 1, acknowledge_flags: false },
      },
    ])
  })

  test('leads from building to ready to apply by itself', async () => {
    const played = playApplications(detail({ points: [] }))
    renderApp('/inbox/1')
    await userEvent.click(await button('Approve'))
    await screen.findByRole('heading', { name: 'Building your files' })
    played.change(1, { status: 'ready_to_apply', last_decision: decision({ state: 'done' }) })
    arrives()
    await screen.findByRole('heading', { name: 'Ready to apply', level: 3 })
    expect(screen.getByRole('link', { name: 'Resume, .docx' })).toHaveAttribute(
      'href',
      '/api/v1/applications/1/files/resume_docx',
    )
    expect(screen.getByRole('link', { name: 'Cover letter, .docx' })).toHaveAttribute('download')

    server.use(
      http.post(api('/v1/applications/1/applied'), () => {
        const applied_at = new Date().toISOString()
        played.change(1, { applied_at })
        return HttpResponse.json({ application_id: 1, event_id: 5, applied_at })
      }),
    )
    await userEvent.click(await button('I have applied'))
    await screen.findByRole('heading', { name: 'You applied today' })
    expect(screen.getByText('You get a reminder after 7 days without a reply.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'I have applied' })).not.toBeInTheDocument()
  })

  test('says so when no worker is there to carry it out', async () => {
    const played = playApplications(detail())
    played.stopWorker()
    renderApp('/inbox/1')
    await userEvent.click(await button(/^Approve/))
    await screen.findByRole('heading', { name: 'Building your files' })
    expect(await screen.findByText(/No worker is running/)).toBeVisible()
  })

  test('that fails leaves the buttons usable', async () => {
    playApplications(detail())
    server.use(
      http.post(api('/v1/applications/1/decision'), () => problem(503, 'No database.'), {
        once: true,
      }),
    )
    renderApp('/inbox/1')
    await userEvent.click(await button(/^Approve/))
    expect(await screen.findByRole('alert')).toHaveTextContent('No database.')
    for (const name of [/^Approve/, 'Edit', 'Decline']) expect(await button(name)).toBeEnabled()
    await userEvent.click(await button(/^Approve/))
    await screen.findByRole('heading', { name: 'Building your files' })
  })

  test('made elsewhere is shown, and nothing is recorded', async () => {
    const played = playApplications(detail())
    renderApp('/inbox/1')
    await title()
    played.change(1, { status: 'declined', last_decision: decision({ decision: 'decline' }) })
    await userEvent.click(await button(/^Approve/))
    await screen.findByRole('heading', { name: 'You declined this one' })
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing you did here was recorded.')
  })

  test('about an older version shows the newer one first', async () => {
    const played = playApplications(detail())
    renderApp('/inbox/1')
    await title()
    played.change(1, {
      version: 2,
      points: [],
      open_points: 0,
      documents: { cover_letter_paragraphs: ['A new letter.'], resume_projects: [] },
    })
    await userEvent.click(await button(/^Approve/))
    await screen.findByRole('heading', { name: 'This draft has changed' })
    expect(letter()).toHaveTextContent(PARAGRAPHS[0] ?? '')
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument()
    await userEvent.click(await button('Show version 2'))
    expect(letter()).toHaveTextContent('A new letter.')
    expect(await button('Approve')).toBeEnabled()
  })

  test('to decline takes a reason, and goes on to the next one', async () => {
    const played = playApplications(detail(), second())
    const app = renderApp('/inbox/1')
    await userEvent.click(await button('Decline'))
    const reason = screen.getByLabelText('Why not this one?')
    expect(reason).toHaveFocus()
    await userEvent.type(reason, ' too senior ')
    await userEvent.click(await button('Decline'))
    expect(await title('Data Engineer')).toHaveFocus()
    expect(app.location()).toBe('/inbox/2')
    expect(played.requests.map(({ body }) => body)).toEqual([
      { action: 'decline', version: 1, reason: 'too senior', acknowledge_flags: false },
    ])
  })

  test('to decline needs no reason, and can be cancelled', async () => {
    const { requests } = playApplications(detail())
    renderApp('/inbox/1')
    await userEvent.click(await button('Decline'))
    await userEvent.click(await button('Cancel'))
    expect(await button('Decline')).toHaveFocus()
    expect(requests).toEqual([])
    await userEvent.click(await button('Decline'))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => {
      expect(screen.getAllByText('Nothing is waiting for you').at(-1)).toHaveFocus()
    })
    expect(requests[0]?.body).toEqual({ action: 'decline', version: 1, acknowledge_flags: false })
  })

  test('that nobody made leads back to the job', async () => {
    playApplications(detail({ status: 'expired' }))
    renderApp('/inbox/1')
    await screen.findByRole('heading', { name: 'This draft expired' })
    expect(screen.getByRole('link', { name: 'Open the job' })).toHaveAttribute('href', '/jobs/101')
  })

  test('that stopped halfway can be tried again, with the files at hand', async () => {
    const played = playApplications(
      detail({
        status: 'ready_to_apply',
        error: 'HttpError: Gmail said 500',
        last_decision: decision({ state: 'failed' }),
      }),
    )
    server.use(
      http.post(api('/v1/applications/1/decision/retry'), () => {
        played.change(1, { status: 'email_drafted', last_decision: decision({ state: 'done' }) })
        return HttpResponse.json(
          { application_id: 1, approval_id: 1, decision: 'approve', source: 'user', task_id: 2, version: 1 },
          { status: 202 },
        )
      }),
    )
    renderApp('/inbox/1')
    await screen.findByRole('heading', { name: 'Approved, but the email draft was not made' })
    expect(screen.getByRole('link', { name: 'Resume, .docx' })).toBeVisible()
    await userEvent.click(await button('Try again'))
    await screen.findByRole('heading', { name: 'Ready to apply', level: 3 })
  })
})
