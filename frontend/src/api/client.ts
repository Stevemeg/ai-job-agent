/**
 * The typed client (openapi-fetch on the types generated from
 * docs/openapi.json), and the rules every request follows:
 *
 * - whatever changes something carries the session's CSRF token;
 * - a 403 for that token (another tab logged in again) reads the session once
 *   more and repeats the request once;
 * - a 401 ends the session here too, wherever it happens;
 * - every failure is an ApiError.
 *
 * The CSRF token is a variable of this module and nothing else: not in
 * storage, not in a cache. A reload gets it back from GET /v1/auth/session.
 */
import createClient from 'openapi-fetch'
import { ApiError, errorFromResponse } from './errors'
import type { components, paths } from './schema'

export type SessionInfo = components['schemas']['SessionInfo']

const CSRF_HEADER = 'X-CSRF-Token'
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])
const API = '/api'
const LOGIN = '/v1/auth/login' satisfies keyof paths

let csrfToken: string | undefined
let onUnauthorized: () => void = () => undefined
let refreshing: Promise<SessionInfo> | undefined

export function setCsrfToken(token: string | undefined): void {
  csrfToken = token
}

/** Called for every 401 but a failed login's. */
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler
}

async function send(request: Request): Promise<Response> {
  if (!SAFE_METHODS.has(request.method) && csrfToken !== undefined) {
    request.headers.set(CSRF_HEADER, csrfToken)
  }
  try {
    return await fetch(request)
  } catch (cause) {
    if (request.signal.aborted) throw cause // nobody waits for it any more
    throw ApiError.unreachable(cause)
  }
}

async function transport(request: Request): Promise<Response> {
  const again = SAFE_METHODS.has(request.method) ? undefined : request.clone()
  const response = await send(request)
  if (response.ok) return response
  let error = await errorFromResponse(response)
  if (again && error.code === 'csrf') {
    await readSession()
    const second = await send(again)
    if (second.ok) return second
    error = await errorFromResponse(second)
  }
  if (error.status === 401 && new URL(request.url).pathname !== API + LOGIN) onUnauthorized()
  throw error
}

export const client = createClient<paths>({
  // Absolute, because a Request needs it outside a browser (the tests).
  baseUrl: window.location.origin + API,
  fetch: transport,
})

/** The body of a successful call. Failures already rejected in transport(). */
export async function unwrap<T>(call: Promise<{ data?: T }>): Promise<T> {
  try {
    const { data } = await call
    return data as T
  } catch (error) {
    // A 200 that isn't JSON: something else than the API answered.
    if (error instanceof SyntaxError) throw ApiError.unreadable(error)
    throw error
  }
}

/** GET /v1/auth/session, which also brings the CSRF token. One at a time.
 * `headers` can say that nobody asked for it (BACKGROUND_REFRESH). */
export function readSession(headers: Record<string, string> = {}): Promise<SessionInfo> {
  refreshing ??= unwrap(client.GET('/v1/auth/session', { headers }))
    .then((session) => {
      csrfToken = session.csrf_token
      return session
    })
    .finally(() => {
      refreshing = undefined
    })
  return refreshing
}
