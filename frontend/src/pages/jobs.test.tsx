import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { describe, expect, test } from 'vitest'
import { detail, playApplications } from '@/test/applications'
import { FakeEventSource } from '@/test/event-source'
import { job, manyJobs, playJobs } from '@/test/jobs'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'
import { stubSystemTheme } from '@/test/system-theme'
import { playTracker, tracked } from '@/test/tracker'

const arrives = () => {
  act(() => {
    FakeEventSource.last.emit('task')
  })
}
const main = () => within(screen.getByRole('main'))
const rows = () =>
  main()
    .queryAllByRole('link')
    .filter((link) => /^\/jobs\/\d/.test(link.getAttribute('href') ?? ''))
const titles = () => rows().map((row) => /^Job \d+/.exec(row.textContent)?.[0])
const button = (name: string) => screen.findByRole('button', { name })

describe('the list', () => {
  test('shows the best ones, their scores and their applications', async () => {
    playJobs(
      job({ application_id: 7, application_status: 'awaiting_approval' }),
      job({ id: 102, title: 'Python Developer', match_score: 24.4 }),
    )
    renderApp('/jobs')
    expect(await screen.findByText('2 in your locations, of 2 ranked')).toBeVisible()
    expect(rows().map((row) => row.textContent)).toEqual([
      'GenAI DeveloperMatch score 28Lantern Learning, ChennaiWaiting for you',
      'Python DeveloperMatch score 24Lantern Learning, Chennai',
    ])
    expect(document.title).toBe('Jobs · Job Agent')
  })

  test('has pages, each with an address', async () => {
    playJobs(...manyJobs(20))
    const app = renderApp('/jobs')
    await screen.findByText('1 to 8 of 20')
    await userEvent.click(screen.getByRole('link', { name: 'Next page' }))
    await screen.findByText('9 to 16 of 20')
    expect(app.location()).toBe('/jobs?page=2')
    expect(screen.getByRole('heading', { name: 'Jobs' })).toHaveFocus()
    await userEvent.click(screen.getByRole('link', { name: 'Next page' }))
    await screen.findByText('17 to 20 of 20')
    expect(screen.queryByRole('link', { name: 'Next page' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Previous page' }))
    await screen.findByText('9 to 16 of 20')
    expect(titles()[0]).toBe('Job 9')
  })

  test('a page that is not there any more leads to the last one', async () => {
    playJobs(...manyJobs(10))
    const app = renderApp('/jobs?page=9')
    await userEvent.click(await screen.findByRole('link', { name: 'Last page' }))
    await screen.findByText('9 to 10 of 10')
    expect(app.location()).toBe('/jobs?page=2')
  })
})

describe('the filters', () => {
  test('are in the address, and come back with it', async () => {
    const { lists } = playJobs(...manyJobs(20))
    renderApp('/jobs?q=job&from=45&application=none&places=all&page=2')
    await screen.findByText('9 to 16 of 16')
    expect(screen.getByLabelText('Search title, company or place')).toHaveValue('job')
    expect(screen.getByLabelText('Score from')).toHaveValue(45)
    expect(screen.getByLabelText('Application')).toHaveValue('none')
    expect(screen.getByLabelText('Only my locations')).not.toBeChecked()
    expect(lists[0]).toBe('q=job&min_score=45&application_state=none&limit=8&offset=8')
  })

  test('start at the first page, and "back" undoes them', async () => {
    playJobs(...manyJobs(20))
    const app = renderApp('/jobs?page=2')
    await screen.findByText('9 to 16 of 20')
    await userEvent.selectOptions(screen.getByLabelText('Application'), 'Not started')
    expect(app.location()).toBe('/jobs?application=none')
    await userEvent.click(screen.getByLabelText('Only my locations'))
    expect(app.location()).toBe('/jobs?application=none&places=all')
    await app.back()
    expect(screen.getByLabelText('Only my locations')).toBeChecked()
    await app.back()
    expect(app.location()).toBe('/jobs?page=2')
    expect(screen.getByLabelText('Application')).toHaveValue('')
    await screen.findByText('9 to 16 of 20')
  })

  test('typing waits for a pause, and is one step back', async () => {
    const { lists } = playJobs(...manyJobs(20))
    const app = renderApp('/agent')
    await userEvent.click(await screen.findByRole('link', { name: 'Jobs' }))
    await screen.findByText('1 to 8 of 20')
    const search = screen.getByLabelText('Search title, company or place')
    await userEvent.type(search, 'job 1')
    await waitFor(() => {
      expect(app.location()).toBe('/jobs?q=job+1')
    })
    await screen.findByText('1 to 8 of 11')
    expect(lists).toHaveLength(2)
    expect(search).toHaveFocus()
    expect(search).toHaveValue('job 1')
    await app.back()
    expect(app.location()).toBe('/agent')
  })

  test('typing goes on while the address changes', async () => {
    playJobs(...manyJobs(20))
    const app = renderApp('/jobs')
    const search = await screen.findByLabelText('Search title, company or place')
    await userEvent.type(search, 'job')
    await waitFor(() => {
      expect(app.location()).toBe('/jobs?q=job')
    })
    await userEvent.type(search, ' 12')
    expect(search).toHaveValue('job 12')
    await waitFor(() => {
      expect(app.location()).toBe('/jobs?q=job+12')
    })
  })

  test('stay while a job is opened, and after going back to the list', async () => {
    stubSystemTheme('light', { phone: true })
    playJobs(...manyJobs(20))
    const app = renderApp('/jobs?q=job&page=2')
    await screen.findByText('9 to 16 of 20')
    await userEvent.click(main().getByRole('link', { name: /^Job 9/ }))
    await screen.findByRole('heading', { name: 'Job 9', level: 1 })
    expect(app.location()).toBe('/jobs/9?q=job&page=2')
    await userEvent.click(main().getByRole('link', { name: 'Jobs' }))
    await screen.findByText('9 to 16 of 20')
    expect(app.location()).toBe('/jobs?q=job&page=2')
  })

  test('that find nothing can be taken away', async () => {
    playJobs(...manyJobs(3))
    const app = renderApp('/jobs?q=nothing')
    await screen.findByText('No job is like that')
    await userEvent.click(await button('Show all jobs'))
    await screen.findByText('1 to 3 of 3')
    expect(app.location()).toBe('/jobs?from=0&places=all')
    expect(screen.getByLabelText('Search title, company or place')).toHaveValue('')
  })
})

test('the list does not move under the pointer, but follows the filters', async () => {
  const played = playJobs(...manyJobs(3))
  renderApp('/jobs')
  await screen.findByText('1 to 3 of 3')
  const [first] = rows()
  if (!first) throw new Error('no rows')
  await userEvent.hover(first)
  played.setJobs(...manyJobs(4).reverse())
  arrives()
  await screen.findByText('The list has changed.')
  expect(titles()).toEqual(['Job 1', 'Job 2', 'Job 3'])
  await userEvent.click(await button('Show it'))
  expect(titles()).toEqual(['Job 4', 'Job 3', 'Job 2', 'Job 1'])
})

describe('one job', () => {
  test('says why it scored what it did', async () => {
    playJobs(job({ id: 100, title: 'Best', match_score: 35.7 }), job())
    renderApp('/jobs/101')
    await screen.findByRole('heading', { name: 'GenAI Developer', level: 2 })
    const sheet = screen.getByRole('article')
    expect(sheet).toHaveTextContent('Why it scored 28')
    expect(sheet).toHaveTextContent('Fit with the description11.1 of 30')
    expect(sheet).toHaveTextContent('still open today.')
    expect(await screen.findByText('Scoring is strict: your best match today is 36.')).toBeVisible()
    expect(document.title).toBe('GenAI Developer, Lantern Learning · Job Agent')
  })

  test('leads to the tracker, where it is there', async () => {
    playJobs(job())
    playTracker(tracked({ job_id: 101 }))
    renderApp('/jobs/101')
    expect(await screen.findByRole('link', { name: 'Open it in the tracker' })).toHaveAttribute(
      'href',
      '/tracker/101',
    )
    expect(screen.queryByRole('link', { name: 'Add it to the tracker' })).not.toBeInTheDocument()
  })

  test('shows the description as text, whatever is in it', async () => {
    const description =
      '<h1>Hi</h1> <img src=x onerror="alert(1)">\n\n<a href="javascript:alert(2)">press</a>\nline two'
    playJobs(job({ description }))
    renderApp('/jobs/101')
    const sheet = await screen.findByRole('article')
    expect(sheet).toHaveTextContent('<h1>Hi</h1> <img src=x onerror="alert(1)">')
    expect(sheet).toHaveTextContent('<a href="javascript:alert(2)">press</a> line two')
    expect(sheet.querySelector('img, h1, script, a[href^="javascript"]')).toBeNull()
  })

  test.each(['/jobs/999', '/jobs/abc'])('%s is not found', async (path) => {
    playJobs(job())
    renderApp(path)
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible()
  })
})

describe('a draft', () => {
  test('is started once, and the page says so', async () => {
    const { started } = playJobs(job())
    renderApp('/jobs/101')
    const draft = await button('Draft an application')
    act(() => {
      draft.click()
      draft.click()
    })
    const open = await screen.findByRole('link', { name: 'Open the application' })
    expect(open).toHaveAttribute('href', '/inbox/7')
    expect(started).toEqual([101])
    expect(screen.getByRole('article')).toHaveTextContent('Being drafted')
  })

  test('that exists already (409) is opened', async () => {
    playJobs(job())
    playApplications(detail({ id: 7 }))
    server.use(
      http.post(api('/v1/jobs/101/application'), () =>
        problem(409, 'This job already has application 7 (awaiting_approval).', {
          application_id: 7,
        }),
      ),
    )
    const app = renderApp('/jobs/101')
    await userEvent.click(await button('Draft an application'))
    expect(
      await screen.findByRole('heading', { name: 'Machine Learning Engineer', level: 2 }),
    ).toHaveFocus()
    expect(app.location()).toBe('/inbox/7')
  })

  test('that fails can be tried again', async () => {
    const { started } = playJobs(job())
    server.use(
      http.post(api('/v1/jobs/101/application'), () => problem(503, 'No database.'), {
        once: true,
      }),
    )
    renderApp('/jobs/101')
    await userEvent.click(await button('Draft an application'))
    expect(await screen.findByRole('alert')).toHaveTextContent('No database.')
    await userEvent.click(await button('Draft an application'))
    await screen.findByRole('link', { name: 'Open the application' })
    expect(started).toEqual([101])
  })

  test('needs a current score', async () => {
    playJobs(job({ match_score: null, score_breakdown: null, score_is_current: false }))
    renderApp('/jobs/101')
    expect(await button('Draft an application')).toBeDisabled()
    expect(screen.getByText('There is no current score for this job.')).toBeVisible()
  })
})

describe('the ranking', () => {
  test('that is current says nothing', async () => {
    playJobs(job())
    renderApp('/jobs')
    await screen.findByText('1 to 1 of 1')
    expect(screen.queryByRole('button', { name: /^Rank/ })).not.toBeInTheDocument()
  })

  test('that is outdated still shows the jobs, and ranks only when asked', async () => {
    const played = playJobs(job())
    played.setRanking('outdated')
    renderApp('/jobs')
    const again = await button('Rank jobs again')
    expect(screen.getByText('Your ranking is from before your last change.')).toBeVisible()
    expect(rows()).toHaveLength(1)
    expect(played.rankings()).toBe(0)
    act(() => {
      again.click()
      again.click()
    })
    await screen.findByText('Your jobs are being ranked.')
    expect(played.rankings()).toBe(1)

    played.setRanking('current')
    played.setStatus('done')
    arrives()
    await waitFor(() => {
      expect(screen.queryByText('Your jobs are being ranked.')).not.toBeInTheDocument()
    })
  })

  test('that runs already (409) is shown as such', async () => {
    const played = playJobs(job())
    played.setRanking('outdated')
    renderApp('/jobs')
    const again = await button('Rank jobs again')
    played.setStatus('running')
    server.use(http.post(api('/v1/rankings'), () => problem(409, 'Already running.')))
    await userEvent.click(again)
    await screen.findByText('Your jobs are being ranked.')
  })

  test('that failed says why', async () => {
    const played = playJobs(job())
    played.setRanking('outdated')
    played.setStatus('failed', 'MemoryError: out of memory')
    renderApp('/jobs')
    await screen.findByText('The last ranking did not finish.')
    expect(screen.getByText(/MemoryError: out of memory/)).toBeVisible()
    await userEvent.click(await button('Rank jobs again'))
    await screen.findByText('Your jobs are being ranked.')
  })

  test('that never was offers one', async () => {
    const played = playJobs()
    played.setRanking('none')
    played.setStatus('idle')
    renderApp('/jobs')
    await screen.findByText('No jobs are ranked yet.')
    expect(await button('Rank jobs')).toBeEnabled()
    expect(screen.queryByLabelText('Score from')).not.toBeInTheDocument()
  })

  test('needs a profile', async () => {
    server.use(http.get(api('/v1/jobs'), () => problem(404, 'No profile found.')))
    renderApp('/jobs')
    expect(await screen.findByText('There is no profile yet')).toBeVisible()
  })
})
