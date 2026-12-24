import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, test, vi } from 'vitest'
import { live } from '@/api/live'
import { queryClient } from '@/api/query-client'
import { ErrorBoundary } from '@/components/error-boundary'
import { routes } from '@/routes'
import { FakeEventSource } from '@/test/event-source'
import { overview } from '@/test/fixtures'
import { renderApp } from '@/test/render-app'
import { api, notLoggedIn, problem, server } from '@/test/server'
import { stubSystemTheme } from '@/test/system-theme'

const emit = (type: Parameters<FakeEventSource['emit']>[0]) => {
  act(() => {
    FakeEventSource.last.emit(type)
  })
}
const agentPage = () => screen.findByRole('heading', { name: 'Agent', level: 1 })
const inboxPage = () => screen.findByRole('heading', { name: 'Inbox', level: 1 })
const loginPage = () => screen.findByLabelText('Password')

describe('the shell', () => {
  test('links only to pages that exist', async () => {
    renderApp('/')
    await inboxPage()
    const links = within(screen.getByRole('navigation')).getAllByRole('link')
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      await userEvent.click(link)
      expect(link).toHaveAttribute('aria-current', 'page')
      expect(screen.queryByText('Page not found')).not.toBeInTheDocument()
    }
  })

  test('on a phone has the theme and the logout on the Agent page', async () => {
    stubSystemTheme('light', { phone: true })
    renderApp('/agent')
    await agentPage()
    expect(screen.getAllByRole('status').filter((it) => it.textContent === 'Connecting…')).toHaveLength(1)
    const main = within(screen.getByRole('main'))
    expect(main.getByLabelText('Theme')).toBeVisible()
    expect(main.getByRole('button', { name: 'Log out' })).toBeVisible()
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeVisible()
  })

  test('the old address of the Status page leads to the Agent page', async () => {
    const app = renderApp('/status')
    await agentPage()
    expect(app.location()).toBe('/agent')
  })

  test('says when there is no such page', async () => {
    renderApp('/nowhere')
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeVisible()
    expect(document.title).toBe('Page not found · Job Agent')
    await userEvent.click(screen.getByRole('link', { name: 'Go to the inbox' }))
    expect(await inboxPage()).toBeVisible()
  })

  test('switches and remembers the theme', async () => {
    renderApp('/')
    await userEvent.selectOptions(await screen.findByLabelText('Theme'), 'Dark theme')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    expect(localStorage).toHaveLength(1)
    expect(localStorage.getItem('theme')).toBe('dark')
  })

  test('shows that it has no server, and tries again', async () => {
    server.use(http.get(api('/v1/auth/session'), () => HttpResponse.error()))
    renderApp('/agent')
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unreachable')
    server.resetHandlers()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await agentPage()).toBeVisible()
  })
})

describe('logging out', () => {
  test('closes the stream, forgets the data and shows the login', async () => {
    const app = renderApp('/nowhere')
    await userEvent.click(await screen.findByRole('button', { name: 'Log out' }))
    await loginPage()
    expect(app.location()).toBe('/login')
    expect(FakeEventSource.open).toHaveLength(0)
    expect(queryClient.getQueryCache().getAll()).toEqual([])
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument()
  })

  test('that does not reach the server says that one is still logged in', async () => {
    renderApp('/agent')
    await agentPage()
    server.use(http.post(api('/v1/auth/logout'), () => HttpResponse.error()))
    await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
    expect(await screen.findByText('You are still logged in')).toBeVisible()
    expect(await agentPage()).toBeVisible()
  })
})

describe('a session that ends', () => {
  test('is noticed by any request, which leads to the login and back', async () => {
    const app = renderApp('/agent?from=mail')
    await screen.findByText('Right now')
    server.use(http.get(api('/v1/overview'), notLoggedIn))
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await loginPage()
    expect(screen.getByRole('status')).toHaveTextContent('Your session has ended.')
    expect(app.location()).toBe('/login?next=%2Fagent%3Ffrom%3Dmail')
    expect(queryClient.getQueryCache().getAll()).toEqual([])
  })

  test('is noticed when the stream closes', async () => {
    renderApp('/agent')
    await agentPage()
    emit('open')
    server.use(http.get(api('/v1/auth/session'), notLoggedIn))
    emit('error')
    await loginPage()
    expect(FakeEventSource.open).toHaveLength(0)
  })
})

describe('live updates', () => {
  test('the page changes without a reload', async () => {
    renderApp('/agent')
    expect(await screen.findByText('2 waiting for you')).toBeVisible()
    emit('open')
    for (const [event, count] of [
      ['application', 3],
      ['resync', 4],
    ] as const) {
      server.use(
        http.get(api('/v1/overview'), () =>
          HttpResponse.json(overview({ waiting_for_you: count })),
        ),
      )
      emit(event)
      expect(await screen.findByText(`${count} waiting for you`)).toBeVisible()
    }
    expect(FakeEventSource.opened).toHaveLength(1)
  })

  test('are not activity in the session, what the user does is', async () => {
    const marked: [string, boolean][] = []
    server.events.on('request:start', ({ request }) => {
      const { pathname } = new URL(request.url)
      // /healthz, for the version, needs no session.
      if (!pathname.startsWith('/api/v1/')) return
      marked.push([
        pathname.replace('/api/v1', ''),
        request.headers.has('X-Background-Refresh'),
      ])
    })
    const fetched = async (path: string, background: boolean) => {
      await waitFor(() => {
        expect(marked).toEqual([[path, background]])
      })
      // Its answer is on screen: the next click finds the button enabled.
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Refresh' })).toBeEnabled()
      })
      marked.length = 0
    }
    renderApp('/agent')
    await screen.findByText('2 waiting for you')
    expect(marked).toEqual([
      ['/auth/session', false],
      ['/overview', false],
    ])
    marked.length = 0
    emit('open')
    await fetched('/overview', true)
    emit('task')
    await fetched('/overview', true)
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await fetched('/overview', false)

    // A retry of a marked request is marked too.
    server.use(http.get(api('/v1/overview'), () => problem(503, 'Busy.'), { once: true }))
    emit('resync')
    await waitFor(
      () => {
        expect(marked).toEqual([
          ['/overview', true],
          ['/overview', true],
        ])
      },
      { timeout: 3_000 },
    )
    marked.length = 0
    // So is the question whether there still is a session, after an error.
    emit('error')
    await waitFor(() => {
      expect(marked[0]).toEqual(['/auth/session', true])
    })
    server.events.removeAllListeners()
  })

  test('the connection is shown', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    renderApp('/agent')
    expect(await screen.findByText('Connecting…')).toBeVisible()
    emit('open')
    expect(screen.getByText('Live')).toBeVisible()
    emit('error')
    expect(screen.getByText('Reconnecting…')).toBeVisible()
    await waitFor(() => {
      expect(FakeEventSource.opened).toHaveLength(2)
    })
    emit('open')
    expect(screen.getByText('Live')).toBeVisible()
    expect(live.getState()).toBe('live')
  })
})

describe('a page that crashes', () => {
  const Crash = (): never => {
    throw new Error('a bug')
  }

  test('leaves the navigation', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const [login, shell] = routes
    const pages = shell?.children?.[0]
    if (!login || !pages) throw new Error('the routes changed')
    renderApp('/crash', [
      login,
      {
        element: shell.element,
        children: [{ ...pages, index: false, children: [{ path: '/crash', element: <Crash /> }] }],
      },
    ])
    expect(await screen.findByText('Something went wrong on this page')).toBeVisible()
    expect(screen.getByRole('navigation')).toBeVisible()
  })

  test('outside the router is caught too', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <ErrorBoundary>
        <Crash />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeVisible()
  })
})
