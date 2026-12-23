import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test, vi } from 'vitest'
import type { ApplicationDetail } from '@/api/applications'
import { decision, detail, PARAGRAPHS, playApplications, point } from '@/test/applications'
import { FakeEventSource } from '@/test/event-source'
import { renderApp } from '@/test/render-app'
import { api, notLoggedIn, problem, server, sessionInfo } from '@/test/server'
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

  test('a claim that fits no sentence marks nothing, and is still said', async () => {
    playApplications(
      detail({ points: [point({ kind: 'claim', text: 'Has a doctorate in physics' })] }),
    )
    renderApp('/inbox/1')
    await title()
    expect(marks()).toEqual([])
    expect(letter()).toHaveTextContent('“Has a doctorate in physics”')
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

describe('an edit', () => {
  const edit = async (played = playApplications(detail(), second())) => {
    const app = renderApp('/inbox/1')
    await userEvent.click(await button('Edit'))
    return { ...played, ...app, area: await area() }
  }
  const area = (name = 'Paragraph 1') => screen.findByRole<HTMLTextAreaElement>('textbox', { name })
  const refuseOnce = (...flags: string[]) => {
    server.use(
      http.post(
        api('/v1/applications/1/decision'),
        () =>
          problem(422, 'The edit names things that the profile does not have.', {
            flags: [{ document: 'cover_letter', paragraph: 1, flags }],
          }),
        { once: true },
      ),
    )
  }

  test('sends only what changed, and shows the new version by itself', async () => {
    const { area, requests, change } = await edit()
    expect(await button('Save changes')).toBeDisabled()
    await userEvent.clear(area)
    await userEvent.type(area, 'My own words.')
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'Checking your changes' })
    expect(letter()).toHaveTextContent('My own words.')
    expect(requests.map(({ body }) => body)).toEqual([
      {
        action: 'edit',
        version: 1,
        acknowledge_flags: false,
        edits: { cover_letter_paragraphs: ['My own words.', PARAGRAPHS[1]] },
      },
    ])
    change(1, {
      version: 2,
      points: [],
      open_points: 0,
      last_decision: decision({ decision: 'edit', state: 'done' }),
      documents: { cover_letter_paragraphs: ['My own words.'], resume_projects: [] },
    })
    arrives()
    expect(await button('Approve')).toBeEnabled()
    expect(await title()).toHaveFocus()
  })

  test('survives live updates: the text, the cursor and the focus', async () => {
    const { area, change } = await edit()
    await userEvent.clear(area)
    await userEvent.type(area, 'Half a sentence')
    area.setSelectionRange(4, 4)
    change(2, { title: 'Renamed Engineer' })
    change(1, { updated_at: '2026-12-23T09:00:00Z', match_score: 99 })
    arrives()
    await screen.findByText('Renamed Engineer')
    expect(area).toHaveValue('Half a sentence')
    expect(area).toHaveFocus()
    expect(area.selectionStart).toBe(4)
    await userEvent.keyboard('X')
    expect(area).toHaveValue('HalfX a sentence')
  })

  test('survives another tab, and a version saved elsewhere', async () => {
    const { area, change, requests } = await edit()
    await userEvent.type(area, ' More.')
    await userEvent.click(screen.getByRole('link', { name: 'Resume changes' }))
    expect(await screen.findByRole('textbox', { name: 'Search Service' })).toHaveValue(
      'Built search with Python\nCut latency by 30%',
    )
    change(1, { version: 2 })
    arrives()
    await screen.findByRole('heading', { name: 'This draft has changed' })
    await userEvent.click(screen.getByRole('link', { name: 'Cover letter' }))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(
      `${PARAGRAPHS[0]} More.`,
    )
    await userEvent.click(await button('Go on with my text'))
    await userEvent.click(await button('Save changes'))
    await waitFor(() => {
      expect(requests.at(-1)?.body).toMatchObject({ action: 'edit', version: 2 })
    })
  })

  test('keeps the text when it was changed elsewhere before (409)', async () => {
    const { area, change, requests } = await edit()
    await userEvent.type(area, ' More.')
    change(1, { version: 2 })
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'This draft has changed' })
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    expect(requests).toHaveLength(1)
    await userEvent.click(await button('Show version 2'))
    // It asks first: the text would be gone.
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay here' }))
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
  })

  test('that is refused (422) says where, and is saved with "Keep it anyway"', async () => {
    const { area, requests } = await edit()
    await userEvent.type(area, ' And Terraform.')
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved yet. Paragraph 1 names something your profile does not mention.',
    )
    expect(area).toHaveFocus()
    expect(area).toBeInvalid()
    expect(area).toHaveAccessibleDescription(/Terraform is not in your profile/)

    await userEvent.click(screen.getByRole('checkbox', { name: 'Keep it anyway. It is true.' }))
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'Checking your changes' })
    expect(requests.map(({ body }) => body)).toMatchObject([
      { action: 'edit', acknowledge_flags: true },
    ])
  })

  test('does not wave through what was not seen', async () => {
    const { area, requests } = await edit()
    await userEvent.type(area, ' And Terraform.')
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    await userEvent.click(await screen.findByRole('checkbox'))
    refuseOnce('Terraform', 'Zig')
    await userEvent.type(area, ' Zig too.')
    await userEvent.click(await button('Save changes'))
    await screen.findByText('Zig is not in your profile')
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(requests).toEqual([])
  })

  test('on the other tab leads there when it is refused', async () => {
    const { area, location } = await edit()
    await userEvent.type(area, ' And Terraform.')
    await userEvent.click(screen.getByRole('link', { name: 'Resume changes' }))
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    await waitFor(async () => {
      expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveFocus()
    })
    expect(location()).toBe('/inbox/1')
  })

  test('that fails keeps the text and the buttons', async () => {
    const { area } = await edit()
    await userEvent.type(area, ' More.')
    server.use(
      http.post(api('/v1/applications/1/decision'), () => problem(503, 'No database.'), { once: true }),
    )
    await userEvent.click(await button('Save changes'))
    expect(await screen.findByRole('alert')).toHaveTextContent('No database.')
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'Checking your changes' })
  })

  test('is sent once, and is read-only on its way', async () => {
    const { area } = await edit()
    const sent = vi.fn()
    server.use(
      http.post(api('/v1/applications/1/decision'), async () => {
        sent()
        await delay(80)
        return problem(503, 'No database.')
      }),
    )
    await userEvent.type(area, ' More.')
    const save = await button('Save changes')
    act(() => {
      save.click()
      save.click()
    })
    await button('Saving…')
    expect(area).toHaveAttribute('readonly')
    await screen.findByRole('alert')
    expect(sent).toHaveBeenCalledOnce()
    expect(area).not.toHaveAttribute('readonly')
  })

  test('is not left without a question', async () => {
    const { area, location } = await edit()
    const other = screen.getByRole('link', { name: /Data Engineer/ })
    await userEvent.type(area, ' More.')
    await userEvent.click(other)
    const asked = await screen.findByRole('dialog', { name: 'Your changes are not saved' })
    await userEvent.click(within(asked).getByRole('button', { name: 'Stay here' }))
    expect(location()).toBe('/inbox/1')
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    await userEvent.click(other)
    await userEvent.click(await button('Leave without saving'))
    await title('Data Engineer')
    await userEvent.click(screen.getByRole('link', { name: /Machine Learning Engineer/ }))
    await userEvent.click(await button('Edit'))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(PARAGRAPHS[0])
  })

  test('is not lost with the session', async () => {
    const { area, location } = await edit()
    await userEvent.type(area, ' More.')
    server.use(http.get(api('/v1/applications'), notLoggedIn, { once: true }))
    arrives()
    await userEvent.type(await screen.findByLabelText('Password'), 'a password')
    expect(location()).toBe('/login?next=%2Finbox%2F1')
    server.use(http.post(api('/v1/auth/login'), () => HttpResponse.json(sessionInfo())))
    await userEvent.click(await button('Log in'))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(
      `${PARAGRAPHS[0]} More.`,
    )
  })

  test('is asked about before a logout, which forgets it', async () => {
    const { area } = await edit()
    await userEvent.type(area, ' More.')
    await userEvent.click(await button('Log out'))
    await userEvent.click(await button('Stay here'))
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    await userEvent.click(await button('Log out'))
    await userEvent.click(await button('Log out without saving'))
    await userEvent.type(await screen.findByLabelText('Password'), 'a password')
    server.use(http.post(api('/v1/auth/login'), () => HttpResponse.json(sessionInfo())))
    await userEvent.click(await button('Log in'))
    await userEvent.click(await button('Edit'))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(PARAGRAPHS[0])
  })

  test('that changed nothing is left without one', async () => {
    const { location } = await edit()
    await userEvent.click(screen.getByRole('link', { name: /Data Engineer/ }))
    await title('Data Engineer')
    expect(location()).toBe('/inbox/2')
  })

  test('can be thrown away', async () => {
    const { area, requests } = await edit()
    await userEvent.type(area, ' More.')
    await userEvent.click(await button('Discard changes'))
    expect(await button(/^Approve/)).toBeEnabled()
    expect(letter()).not.toHaveTextContent('More.')
    expect(requests).toEqual([])
  })
})
