import { onlineManager } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { queryClient } from '@/api/query-client'
import { api, notLoggedIn, problem, server, sessionInfo } from '@/test/server'
import { renderApp } from '@/test/render-app'

/** The answer to POST /v1/auth/login, and the passwords it got. */
function onLogin(answer: () => Response | Promise<Response>) {
  const passwords: unknown[] = []
  server.use(
    http.post(api('/v1/auth/login'), async ({ request }) => {
      passwords.push(await request.json())
      return answer()
    }),
  )
  return passwords
}

const ok = () => HttpResponse.json(sessionInfo())
const field = () => screen.findByLabelText('Password')
const button = () => screen.getByRole('button')

async function submit(password = 'secret') {
  const user = userEvent.setup()
  await user.clear(await field())
  await user.type(await field(), `${password}{Enter}`)
}

beforeEach(() => {
  server.use(http.get(api('/v1/auth/session'), notLoggedIn))
})

describe('the form', () => {
  test('is one a password manager understands', async () => {
    renderApp('/login')
    expect(await field()).toHaveAttribute('type', 'password')
    expect(await field()).toHaveAttribute('name', 'password')
    expect(await field()).toHaveAttribute('autocomplete', 'current-password')
    expect(await field()).toBeRequired()
    const form = (await field()).closest('form')
    const username = form?.querySelector('input[autocomplete="username"]')
    expect(username).toHaveValue('owner')
    expect(username).not.toBeVisible()
    expect(button()).toHaveAttribute('type', 'submit')
  })

  test('logs in', async () => {
    const passwords = onLogin(ok)
    const app = renderApp('/login')
    await submit('correct horse')
    expect(await screen.findByRole('heading', { name: 'Status' })).toBeVisible()
    expect(app.location()).toBe('/status')
    expect(passwords).toEqual([{ password: 'correct horse' }])
  })

  test('leaves the password nowhere', async () => {
    onLogin(ok)
    renderApp('/login')
    await submit('correct horse')
    await screen.findByRole('heading', { name: 'Status' })
    await waitFor(() => {
      expect(queryClient.getMutationCache().getAll()).toEqual([])
    })
  })

  test('works offline: the server may be this machine', async () => {
    onlineManager.setOnline(false)
    try {
      onLogin(ok)
      renderApp('/login')
      await submit()
      expect(await screen.findByText('2 awaiting your approval')).toBeVisible()
    } finally {
      onlineManager.setOnline(true)
    }
  })

  test('is busy while the server checks', async () => {
    const passwords = onLogin(async () => {
      await delay(150)
      return ok()
    })
    renderApp('/login')
    await submit()
    expect(button()).toBeDisabled()
    expect(button()).toHaveTextContent('Logging in…')
    await userEvent.type(await field(), '{Enter}')
    await screen.findByRole('heading', { name: 'Status' })
    expect(passwords).toHaveLength(1)
  })

  test('is skipped by someone who is logged in', async () => {
    server.use(http.get(api('/v1/auth/session'), ok))
    const app = renderApp('/login?next=%2Fjobs%2F7')
    await screen.findByRole('navigation')
    expect(app.location()).toBe('/jobs/7')
  })
})

describe('a login that fails', () => {
  test('wrong password: says so at the field, ready to type again', async () => {
    onLogin(() => problem(401, 'Wrong password.'))
    renderApp('/login')
    await submit('nope')
    expect(await screen.findByRole('alert')).toHaveTextContent('Wrong password.')
    const input = await field()
    expect(input).toBeInvalid()
    expect(input).toHaveAccessibleDescription('Wrong password.')
    expect(input).toHaveFocus()
    onLogin(ok)
    await submit()
    expect(await screen.findByRole('heading', { name: 'Status' })).toBeVisible()
  })

  test('no password set: shows the command', async () => {
    onLogin(() => problem(401, 'No login password is set.', { code: 'no_password' }))
    renderApp('/login')
    await submit()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('No password is set yet')
    expect(screen.getByText('python -m backend.api.set_password')).toBeVisible()
    expect(
      screen.getByText('docker compose run --rm api python -m backend.api.set_password'),
    ).toBeVisible()
    expect(await field()).toBeValid()
  })

  test.each([
    ['nothing answers', () => HttpResponse.error()],
    ['only the proxy answers', () => new HttpResponse('Bad Gateway', { status: 502 })],
  ])('server unreachable, %s', async (_, answer) => {
    onLogin(answer)
    renderApp('/login')
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unreachable')
    expect(button()).toBeEnabled()
  })

  test('server unreachable is shown before anything is typed', async () => {
    server.use(http.get(api('/v1/auth/session'), () => HttpResponse.error()))
    renderApp('/login')
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unreachable')
    onLogin(ok)
    await submit()
    expect(await screen.findByRole('heading', { name: 'Status' })).toBeVisible()
  })

  test.each([
    [403, 'This origin is not in APP_ORIGINS.'],
    [503, 'Too many logins are being checked.'],
  ])('a %i shows what the server says', async (status, detail) => {
    onLogin(() => problem(status, detail))
    renderApp('/login')
    await submit()
    expect(await screen.findByRole('alert')).toHaveTextContent(detail)
  })
})

describe('too many attempts', () => {
  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

  async function throttled(headers?: Record<string, string>) {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const passwords = onLogin(() => problem(429, 'Too many attempts.', { headers }))
    renderApp('/login')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const input = await field()
    // The page was open for a while: the countdown must not start from there.
    await advance(300_000)
    await user.type(input, 'nope{Enter}')
    await screen.findByRole('alert')
    return { passwords, user, input }
  }

  test('count down and then let one try again', async () => {
    const { passwords, user, input } = await throttled({ 'retry-after': '90' })
    expect(screen.getByRole('alert')).toHaveTextContent('Too many attempts')
    expect(button()).toBeDisabled()
    expect(button()).toHaveTextContent(/^Try again in (90|89) s$/)

    await advance(30_000)
    expect(button()).toHaveTextContent(/^Try again in (60|59) s$/)
    await user.type(input, '{Enter}')
    expect(passwords).toHaveLength(1)

    await advance(61_000)
    expect(button()).toBeEnabled()
    expect(button()).toHaveTextContent('Log in')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    onLogin(ok)
    await user.type(input, '{Enter}')
    expect(await screen.findByRole('heading', { name: 'Status' })).toBeVisible()
  })

  test('wait a little when the server does not say how long', async () => {
    await throttled()
    expect(button()).toHaveTextContent(/^Try again in [45] s$/)
    await advance(6_000)
    expect(button()).toBeEnabled()
  })
})

describe('the way back', () => {
  test('leads to the page that was asked for', async () => {
    onLogin(ok)
    const app = renderApp('/jobs/7?tab=letter#top')
    await field()
    expect(app.location()).toBe('/login?next=%2Fjobs%2F7%3Ftab%3Dletter%23top')
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument()
    await submit()
    await screen.findByRole('navigation')
    expect(app.location()).toBe('/jobs/7?tab=letter#top')
  })

  test.each([
    '//evil.example',
    '/\\evil.example',
    '/.//evil.example',
    'https://evil.example/',
    'https:evil.example',
    'javascript:alert(1)',
  ])('does not lead to %s', async (next) => {
    onLogin(ok)
    const before = window.location.href
    const app = renderApp(`/login?${new URLSearchParams({ next }).toString()}`)
    await submit()
    await screen.findByRole('heading', { name: 'Status' })
    expect(app.location()).toBe('/status')
    await waitFor(() => {
      expect(window.location.href).toBe(before)
    })
  })
})
