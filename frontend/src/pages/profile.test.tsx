import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test, vi } from 'vitest'
import { queryClient } from '@/api/query-client'
import { FakeEventSource } from '@/test/event-source'
import { overview } from '@/test/fixtures'
import { asha, playProfile, SURE } from '@/test/profile'
import { renderApp } from '@/test/render-app'
import { api, notLoggedIn, problem, server, sessionInfo } from '@/test/server'

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const save = () => screen.getByRole('button', { name: 'Save changes' })
const ready = () => screen.findByLabelText('Degree')
const section = (name: string) => within(screen.getByRole('region', { name }))
const pdf = (name = 'resume.pdf', size?: number) => {
  const file = new File(['%PDF-1.7'], name, { type: 'application/pdf' })
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size })
  return file
}
const upload = async (file: File) => {
  await userEvent.upload(screen.getByLabelText('Resume'), file, { applyAccept: false })
}

describe('editing', () => {
  test('saves the whole profile, and says what it does not change', async () => {
    const { saved, rankings } = playProfile()
    renderApp('/profile')
    const grade = await screen.findByLabelText('Grade')
    expect(save()).toBeDisabled()
    await userEvent.clear(grade)
    await userEvent.type(grade, '8.4')
    await userEvent.click(save())
    await screen.findByText('Saved.')
    const [education] = asha().education ?? []
    expect(saved).toEqual([asha({ education: [{ ...education, cgpa: '8.4' } as never] })])
    expect(save()).toBeDisabled()
    expect(rankings()).toBe(0)
  })

  test('adds a job, which is not saved without a title', async () => {
    const { saved } = playProfile()
    renderApp('/profile')
    await ready()
    expect(screen.getByText(/^None added\./)).toBeVisible()
    await userEvent.click(await button('Add a job or internship'))
    const title = section('Experience').getByLabelText('Title')
    expect(title).toHaveFocus()
    expect(save()).toBeDisabled()
    await userEvent.type(section('Experience').getByLabelText('Dates'), '2025')
    await userEvent.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent('A job needs a title or a company.')
    expect(title).toHaveFocus()
    expect(title).toBeInvalid()
    expect(saved).toEqual([])

    await userEvent.type(title, 'ML Intern')
    await userEvent.type(section('Experience').getByLabelText('What you did'), 'One{Enter}Two')
    await userEvent.click(await button('Done with ML Intern'))
    expect(screen.getByRole('heading', { name: 'ML Intern' })).toBeVisible()
    expect(screen.getByText('One. Two.')).toBeVisible()
    expect(await button('Edit ML Intern')).toHaveFocus()
    await userEvent.click(save())
    await screen.findByText('Saved.')
    expect(saved[0]?.experience).toEqual([
      { title: 'ML Intern', company: '', dates: '2025', location: '', bullets: ['One', 'Two'] },
    ])
  })

  test('changes and removes a project', async () => {
    const { saved } = playProfile()
    renderApp('/profile')
    await userEvent.click(await button('Edit Clinic Notes'))
    const points = section('Projects').getByLabelText('What you did')
    expect(points).toHaveValue('Hybrid search\nCited sources')
    await userEvent.type(points, '{Enter}140 tests')
    await userEvent.click(save())
    await screen.findByText('Saved.')
    expect(saved[0]?.projects?.[0]?.description).toBe(' • Hybrid search • Cited sources • 140 tests')

    await userEvent.click(await button('Edit Clinic Notes'))
    await userEvent.click(await button('Remove Clinic Notes'))
    expect(screen.getByRole('heading', { name: 'Projects' })).toHaveFocus()
    await userEvent.click(save())
    await waitFor(() => {
      expect(saved[1]?.projects).toEqual([])
    })
  })

  test('adds and removes skills', async () => {
    const { saved } = playProfile()
    renderApp('/profile')
    const add = await screen.findByLabelText('Add a skill')
    await userEvent.type(add, 'python{Enter}')
    expect(screen.getByText('python is there already.')).toBeVisible()
    await userEvent.clear(add)
    await userEvent.type(add, 'dbt{Enter}')
    expect(add).toHaveValue('')
    await userEvent.click(await button('Remove FAISS'))
    await userEvent.type(add, 'Spark')
    await userEvent.click(save())
    await screen.findByText('Saved.')
    expect(saved[0]?.skills?.map(({ skill }) => skill)).toEqual(['Python', 'dbt', 'Spark'])
    expect(saved[0]?.skills?.[0]?.category).toBe('Languages')
  })

  test('sends a double click once, and a failure leaves the text', async () => {
    playProfile()
    let requests = 0
    server.use(
      http.put(api('/v1/profile'), async () => {
        requests += 1
        await delay(20)
        return problem(503, 'The disk is full.')
      }),
    )
    renderApp('/profile')
    await userEvent.type(await ready(), '!')
    const click = save()
    act(() => {
      click.click()
      click.click()
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('The disk is full.')
    expect(requests).toBe(1)
    expect(screen.getByLabelText('Degree')).toHaveValue('B.E. Computer Science!')
    expect(save()).toBeEnabled()
  })

  test('survives live updates, with the cursor and the focus', async () => {
    playProfile()
    renderApp('/profile')
    const degree = await ready()
    if (!(degree instanceof HTMLInputElement)) throw new Error('not an input')
    await userEvent.type(degree, 'X', { initialSelectionStart: 2, initialSelectionEnd: 2 })
    act(() => {
      FakeEventSource.last.emit('task')
      FakeEventSource.last.emit('application')
    })
    await act(() => delay(50))
    expect(degree).toHaveValue('B.XE. Computer Science')
    expect(degree).toHaveFocus()
    expect(degree.selectionStart).toBe(3)
  })

  test('that meets a newer profile keeps what each of them changed', async () => {
    const played = playProfile()
    renderApp('/profile')
    await userEvent.type(await ready(), '!')
    const go = [{ skill: 'Go', category: 'Other', domain: 'General' }]
    played.set(asha({ phone: '1', skills: go }))
    await act(() => queryClient.refetchQueries({ queryKey: ['profile'] }))
    expect(await screen.findByRole('heading', { name: 'Your profile has changed' })).toBeVisible()
    expect(screen.getByLabelText('Degree')).toHaveValue('B.E. Computer Science!')
    await userEvent.click(await button('Go on with my changes'))
    const together = screen.getByText(/are together now/).parentElement
    expect(together).toHaveTextContent('Changed there: Phone and Skills. Nothing is saved yet.')
    expect(together).toHaveFocus()
    await userEvent.click(save())
    await screen.findByText('Saved.')
    const [education] = asha().education ?? []
    expect(played.saved).toEqual([
      asha({ phone: '1', skills: go, education: [{ ...education, degree: 'B.E. Computer Science!' } as never] }),
    ])
  })

  test('is refused when another tab saved first, and then asks about what both changed', async () => {
    const played = playProfile()
    renderApp('/profile')
    const first = await screen.findByLabelText('Email')
    await userEvent.type(first, '.in')
    await userEvent.type(screen.getByLabelText('Phone'), '123')
    // This page doesn't know of it yet.
    played.set(asha({ email: 'other@example.com', github: 'https://github.com/asha' }))
    await userEvent.click(save())
    expect(await screen.findByRole('heading', { name: 'Your profile has changed' })).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(played.saved).toEqual([])
    expect(screen.getByLabelText('Phone')).toHaveValue('123')

    await userEvent.click(await button('Go on with my changes'))
    const question = screen.getByRole('group', { name: 'Email' })
    expect(question).toHaveFocus()
    expect(question).toHaveTextContent('asha@example.com.in')
    expect(question).toHaveTextContent('other@example.com')
    expect(screen.getByLabelText('GitHub')).toHaveValue('https://github.com/asha')
    await userEvent.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent('Email has two texts. Choose one of them first.')
    expect(question).toHaveFocus()
    expect(played.saved).toEqual([])

    await userEvent.click(await button('Keep my text for Email'))
    expect(screen.getByLabelText('Email')).toHaveValue('asha@example.com.in')
    await userEvent.click(save())
    await screen.findByText('Saved.')
    expect(played.saved).toEqual([
      asha({ email: 'asha@example.com.in', phone: '123', github: 'https://github.com/asha' }),
    ])
    expect(new Set(played.versions).size).toBe(2)
    expect(played.versions).not.toContain(null)
  })

  test('opens the project that a question is about', async () => {
    const played = playProfile()
    renderApp('/profile')
    await userEvent.click(await button('Edit Clinic Notes'))
    await userEvent.type(section('Projects').getByLabelText('What you did'), '{Enter}Mine')
    await userEvent.click(await button('Done with Clinic Notes'))
    played.set(asha({ projects: [{ title: 'Clinic Notes', duration: '2026', description: ' • Theirs' }] }))
    await act(() => queryClient.refetchQueries({ queryKey: ['profile'] }))
    await userEvent.click(await button('Go on with my changes'))
    expect(screen.getByRole('group', { name: 'Clinic Notes: What you did' })).toHaveFocus()
    await userEvent.click(await button('Take this one for Clinic Notes: What you did'))
    expect(screen.getByText(/are together now/).parentElement).toHaveTextContent('Nothing of yours is left to save.')
    expect(save()).toBeDisabled()
  })
})

describe('the contact', () => {
  test('comes first, and is saved', async () => {
    const { saved } = playProfile()
    renderApp('/profile')
    await ready()
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Contact')
    const contact = section('Contact')
    expect(contact.getByLabelText('Name')).toHaveValue('Asha Example')
    await userEvent.type(contact.getByLabelText('LinkedIn'), 'https://linkedin.com/in/asha')
    await userEvent.type(contact.getByLabelText('Phone'), '+49 30 123')
    await userEvent.click(save())
    await screen.findByText('Saved.')
    expect(saved).toEqual([asha({ linkedin: 'https://linkedin.com/in/asha', phone: '+49 30 123' })])
  })

  test.each([
    ['Email', 'asha at example', 'This is not an email address.'],
    ['GitHub', 'javascript:alert(1)', 'The GitHub link is not a web address.'],
  ])('%s: what can not be right is not sent', async (label, typed, message) => {
    const { saved } = playProfile()
    renderApp('/profile')
    const field = await screen.findByLabelText(label)
    await userEvent.clear(field)
    await userEvent.type(field, typed)
    await userEvent.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(field).toHaveFocus()
    expect(field).toBeInvalid()
    expect(saved).toEqual([])
  })
})

describe('leaving with unsaved changes', () => {
  test('asks first', async () => {
    playProfile()
    const app = renderApp('/profile')
    await userEvent.type(await ready(), '!')
    await userEvent.click(screen.getByRole('link', { name: 'Jobs' }))
    const dialog = await screen.findByRole('dialog', { name: 'Your changes are not saved' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stay here' }))
    expect(app.location()).toBe('/profile')
    expect(screen.getByLabelText('Degree')).toHaveValue('B.E. Computer Science!')

    await userEvent.click(screen.getByRole('link', { name: 'Jobs' }))
    await userEvent.click(await button('Leave without saving'))
    expect(app.location()).toBe('/jobs')
    await userEvent.click(screen.getByRole('link', { name: 'Profile' }))
    expect(await ready()).toHaveValue('B.E. Computer Science')
  })

  test('has the browser ask, but not without any', async () => {
    playProfile()
    renderApp('/profile')
    const degree = await ready()
    const closes = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(closes()).toBe(false)
    await userEvent.type(degree, '!')
    expect(closes()).toBe(true)
    await userEvent.click(await button('Discard changes'))
    expect(closes()).toBe(false)
    expect(screen.getByLabelText('Degree')).toHaveValue('B.E. Computer Science')
  })

  test('is not what a session that ends does: the text is there after the login', async () => {
    playProfile()
    const app = renderApp('/profile')
    await userEvent.type(await ready(), '!')
    server.use(http.put(api('/v1/profile'), () => notLoggedIn(), { once: true }))
    await userEvent.click(save())
    await userEvent.type(await screen.findByLabelText('Password'), 'secret')
    server.use(http.post(api('/v1/auth/login'), () => HttpResponse.json(sessionInfo())))
    await userEvent.click(await button('Log in'))
    expect(await ready()).toHaveValue('B.E. Computer Science!')
    expect(app.location()).toBe('/profile')
  })
})

describe('a new resume', () => {
  test('replaces the page, and says what to look at until it is left', async () => {
    const played = playProfile()
    played.setConfidence({
      overall: 70,
      sections: {
        Contact: { confidence: 100, warnings: [] },
        Projects: { confidence: 60, warnings: ['Project 1: only 1 bullet -- check it.'] },
        Education: { confidence: 75, warnings: [] },
      },
    })
    const app = renderApp('/profile')
    await ready()
    expect(screen.queryByText('Worth a second look')).not.toBeInTheDocument()
    await upload(pdf())
    const title = await screen.findByRole('heading', { name: 'Worth a second look' })
    expect(title).toHaveFocus()
    const list = section('Worth a second look')
    expect(list.getByText('Project 1: only 1 bullet, check it.')).toBeVisible()
    expect(list.getByText('75% sure. Is everything there?')).toBeVisible()
    expect(list.getByText('The reader is 70% sure of what it read.')).toBeVisible()
    expect(list.queryByText('Contact')).not.toBeInTheDocument()
    expect(await button('Remove Rust')).toBeVisible()
    expect(played.uploads()).toBe(1)
    expect(played.rankings()).toBe(0)

    await userEvent.click(screen.getByRole('link', { name: 'Jobs' }))
    await userEvent.click(screen.getByRole('link', { name: 'Profile' }))
    await ready()
    expect(app.location()).toBe('/profile')
    expect(screen.queryByText('Worth a second look')).not.toBeInTheDocument()
  })

  test('that is too large, or no PDF, is not even sent', async () => {
    const played = playProfile()
    renderApp('/profile')
    await ready()
    await upload(pdf('resume.pdf', 12.34 * 1024 * 1024))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This file is too large' +
        'It has 12.3 MB. A resume can have up to 10 MB. Your profile is as it was.',
    )
    await upload(pdf('resume.docx'))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Only PDF resumes are supported.')
    })
    expect(played.uploads()).toBe(0)
  })

  test.each([
    [422, 'This file is not a PDF, whatever its name says.', 'This file can’t be read as a resume'],
    [413, 'Resume PDF larger than 10 MB.', 'This file is too large'],
    [503, 'Try later.', 'Title 503'],
  ])('that the server refuses with a %i says why', async (status, detail, title) => {
    playProfile()
    server.use(http.post(api('/v1/resumes'), () => problem(status, detail), { once: true }))
    renderApp('/profile')
    await ready()
    await upload(pdf())
    expect(await screen.findByRole('alert')).toHaveTextContent(title + detail)
    await upload(pdf())
    await screen.findByRole('heading', { name: 'Your resume was read' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('asks before it replaces unsaved changes', async () => {
    const played = playProfile()
    renderApp('/profile')
    await userEvent.type(await ready(), '!')
    await upload(pdf())
    await userEvent.click(await button('Stay here'))
    expect(played.uploads()).toBe(0)
    expect(screen.getByLabelText('Degree')).toHaveValue('B.E. Computer Science!')
    await upload(pdf())
    await userEvent.click(await button('Replace them'))
    await screen.findByRole('heading', { name: 'Your resume was read' })
    expect(screen.getByLabelText('Degree')).toHaveValue('B.E. Computer Science')
    expect(save()).toBeDisabled()
  })

  test('is sent with the session’s token, again if that was an old one', async () => {
    playProfile()
    const tokens: (string | null)[] = []
    server.use(
      http.post(api('/v1/resumes'), ({ request }) => {
        tokens.push(request.headers.get('x-csrf-token'))
        return tokens.length === 1
          ? problem(403, 'Wrong token.', { code: 'csrf' })
          : HttpResponse.json({ profile: asha(), parse_confidence: SURE })
      }),
    )
    renderApp('/profile')
    await ready()
    server.use(http.get(api('/v1/auth/session'), () => HttpResponse.json(sessionInfo('token-2'))))
    await upload(pdf())
    await screen.findByRole('heading', { name: 'Your resume was read' })
    expect(tokens).toEqual(['token-1', 'token-2'])
  })

  test('shows how much of it was sent, then that it is being read', async () => {
    playProfile()
    let request: { upload: { onprogress?: (event: object) => void }; onload?: () => void } | undefined
    const answer = JSON.stringify({ profile: asha(), parse_confidence: SURE })
    vi.stubGlobal(
      'XMLHttpRequest',
      class {
        upload = {}
        status = 200
        responseText = answer
        open = vi.fn()
        setRequestHeader = vi.fn()
        getResponseHeader = () => 'application/json'
        send() {
          // eslint-disable-next-line @typescript-eslint/no-this-alias
          request = this
        }
      },
    )
    try {
      renderApp('/profile')
      await ready()
      await upload(pdf())
      const bar = await screen.findByRole('progressbar', { name: 'Upload' })
      act(() => request?.upload.onprogress?.({ lengthComputable: true, loaded: 42, total: 100 }))
      expect(bar).toHaveAttribute('value', '42')
      expect(screen.getByText('Uploading your resume…')).toBeVisible()
      expect(screen.getByLabelText('Degree')).toBeDisabled()
      act(() => request?.upload.onprogress?.({ lengthComputable: true, loaded: 100, total: 100 }))
      expect(screen.getByText(/^Reading your resume\./)).toBeVisible()
      expect(bar).not.toHaveAttribute('value')
      act(() => request?.onload?.())
      await screen.findByRole('heading', { name: 'Your resume was read' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

test('without a profile there is only the upload', async () => {
  playProfile(null)
  renderApp('/profile')
  await button('Upload a resume')
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
  await upload(pdf())
  expect(await ready()).toBeVisible()
})

test('a ranking for an older profile is only offered again', async () => {
  const played = playProfile()
  const outdated = overview({ ranking: { state: 'outdated', ranked_at: '2026-12-20T08:00:00Z' } })
  server.use(http.get(api('/v1/overview'), () => HttpResponse.json(outdated)))
  renderApp('/profile')
  const again = await button('Rank jobs again')
  expect(played.rankings()).toBe(0)
  await userEvent.click(again)
  await waitFor(() => {
    expect(played.rankings()).toBe(1)
  })
})
