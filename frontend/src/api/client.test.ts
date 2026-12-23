import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { api, notLoggedIn, problem, server, sessionInfo } from '@/test/server'
import spec from '../../../docs/openapi.json'
import { client, readSession, setCsrfToken, unwrap } from './client'
import { ApiError } from './errors'
import { queryClient } from './query-client'
import { checkSession, getSession, logIn, logOut } from './session'

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const
const operations = Object.entries(spec.paths).flatMap(([path, item]) =>
  METHODS.filter((method) => method in item).map((method) => [method, path] as const),
)
const changing = operations.filter(([method]) => method !== 'get')
const reading = operations.filter(([method]) => method === 'get')

/** Any operation of the spec, whatever its types. */
const call = (method: string, path: string) => client.request(method as 'get', path as '/v1/overview')

function recordRequests(answer: (request: Request) => Response = () => HttpResponse.json({})) {
  const requests: Request[] = []
  server.use(
    http.all(api('/*'), ({ request }) => {
      requests.push(request.clone())
      return answer(request)
    }),
  )
  return requests
}

const csrfProblem = () => problem(403, 'The CSRF token is missing or wrong.', { code: 'csrf' })

describe('the CSRF token', () => {
  beforeEach(() => {
    setCsrfToken('token-1')
  })

  test('the spec has calls of both kinds', () => {
    expect(changing.length).toBeGreaterThan(10)
    expect(reading.length).toBeGreaterThan(10)
  })

  test.each(changing)('%s %s carries it', async (method, path) => {
    const requests = recordRequests()
    await call(method, path)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.headers.get('x-csrf-token')).toBe('token-1')
  })

  test.each(reading)('%s %s does not', async (method, path) => {
    const requests = recordRequests()
    await call(method, path)
    expect(requests).toHaveLength(1)
    expect(requests[0]?.headers.has('x-csrf-token')).toBe(false)
  })

  test('comes from the session and is stored nowhere', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    await readSession()
    server.use(http.post(api('/v1/auth/login'), () => HttpResponse.json(sessionInfo('token-2'))))
    await logIn('secret')
    const requests = recordRequests()
    await client.POST('/v1/scans')
    expect(requests[0]?.headers.get('x-csrf-token')).toBe('token-2')
    expect(setItem).not.toHaveBeenCalled()
    expect(document.cookie).toBe('')
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((query) => query.state))).not.toContain(
      'token',
    )
  })
})

describe('a 403 for the CSRF token', () => {
  const setup = (tokenOfTheSession: string, accepted: string) => {
    const requests = recordRequests((request) => {
      if (request.url.endsWith('/v1/auth/session')) {
        return HttpResponse.json(sessionInfo(tokenOfTheSession))
      }
      return request.headers.get('x-csrf-token') === accepted
        ? HttpResponse.json({ ok: true })
        : csrfProblem()
    })
    return () => requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)
  }

  test('reads the session and repeats the request, body included', async () => {
    setCsrfToken('stale')
    const bodies: unknown[] = []
    server.use(
      http.get(api('/v1/auth/session'), () => HttpResponse.json(sessionInfo('fresh'))),
      http.post(api('/v1/auth/login'), async ({ request }) => {
        bodies.push(await request.json())
        return request.headers.get('x-csrf-token') === 'fresh'
          ? HttpResponse.json(sessionInfo())
          : csrfProblem()
      }),
    )
    await client.POST('/v1/auth/login', { body: { password: 'secret' } })
    expect(bodies).toEqual([{ password: 'secret' }, { password: 'secret' }])
  })

  test('only once', async () => {
    setCsrfToken('stale')
    const calls = setup('still-stale', 'fresh')
    await expect(client.POST('/v1/scans')).rejects.toMatchObject({ status: 403, code: 'csrf' })
    expect(calls()).toEqual(['POST /api/v1/scans', 'GET /api/v1/auth/session', 'POST /api/v1/scans'])
  })

  test('several at once share one look at the session', async () => {
    setCsrfToken('stale')
    const calls = setup('fresh', 'fresh')
    await Promise.all([client.POST('/v1/scans'), client.POST('/v1/agent/runs')])
    expect(calls().filter((call) => call.startsWith('GET'))).toHaveLength(1)
    expect(calls()).toHaveLength(5)
  })

  test('any other 403 is not repeated', async () => {
    const requests = recordRequests(() => problem(403, 'Not from this origin.'))
    await expect(client.POST('/v1/scans')).rejects.toMatchObject({ status: 403 })
    expect(requests).toHaveLength(1)
  })

  test('with a dead session it ends as a 401', async () => {
    await checkSession()
    server.use(
      http.get(api('/v1/auth/session'), notLoggedIn),
      http.post(api('/v1/scans'), csrfProblem),
    )
    await expect(client.POST('/v1/scans')).rejects.toMatchObject({ status: 401 })
    expect(getSession()).toEqual({ status: 'none', reason: 'ended' })
  })
})

describe('a 401', () => {
  test('anywhere ends the session and clears what was read', async () => {
    await checkSession()
    expect(getSession()).toEqual({ status: 'active' })
    queryClient.setQueryData(['private'], 'a resume')
    server.use(http.post(api('/v1/scans'), notLoggedIn))

    await expect(client.POST('/v1/scans')).rejects.toBeInstanceOf(ApiError)

    expect(getSession()).toEqual({ status: 'none', reason: 'ended' })
    expect(queryClient.getQueryData(['private'])).toBeUndefined()
    const requests = recordRequests()
    await client.POST('/v1/scans')
    expect(requests[0]?.headers.has('x-csrf-token')).toBe(false)
  })

  test('for a wrong password leaves things as they are', async () => {
    server.use(http.post(api('/v1/auth/login'), () => problem(401, 'Wrong password.')))
    await expect(logIn('nope')).rejects.toMatchObject({ status: 401, detail: 'Wrong password.' })
    expect(getSession()).toEqual({ status: 'unknown' })
  })
})

describe('the session', () => {
  test('is absent when there is none on load', async () => {
    server.use(http.get(api('/v1/auth/session'), notLoggedIn))
    expect(await checkSession()).toEqual({ status: 'none', reason: 'absent' })
  })

  test('an unreachable server is not a logout', async () => {
    await checkSession()
    server.use(http.get(api('/v1/auth/session'), () => HttpResponse.error()))
    expect(await checkSession()).toEqual({ status: 'active' })
  })

  test('an unreachable server on load is shown as that', async () => {
    server.use(http.get(api('/v1/auth/session'), () => HttpResponse.error()))
    expect(await checkSession()).toMatchObject({ status: 'failed', error: { unreachable: true } })
  })

  test('logout ends it, also when it had already ended', async () => {
    await checkSession()
    await logOut()
    expect(getSession()).toEqual({ status: 'none', reason: 'logout' })

    await checkSession()
    server.use(http.post(api('/v1/auth/logout'), notLoggedIn))
    await logOut()
    expect(getSession()).toEqual({ status: 'none', reason: 'logout' })
  })

  test('a logout the server never got is an error, not a logout', async () => {
    await checkSession()
    server.use(http.post(api('/v1/auth/logout'), () => HttpResponse.error()))
    await expect(logOut()).rejects.toMatchObject({ unreachable: true })
    expect(getSession()).toEqual({ status: 'active' })
  })
})

test('a 200 that is not JSON is an ApiError too', async () => {
  server.use(http.get(api('/v1/overview'), () => HttpResponse.html('<!doctype html>')))
  await expect(unwrap(client.GET('/v1/overview'))).rejects.toMatchObject({
    name: 'ApiError',
    title: 'Unexpected answer',
  })
})

test('an aborted request stays an AbortError', async () => {
  const controller = new AbortController()
  const pending = client.GET('/v1/overview', { signal: controller.signal })
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})
