/**
 * Whether someone is logged in. A small store outside React, because a 401
 * can happen anywhere: a query, a click, the event stream.
 *
 * It is not in the query cache: ending a session clears that.
 */
import { client, readSession, setCsrfToken, setUnauthorizedHandler, unwrap } from './client'
import { ApiError } from './errors'
import { BACKGROUND_REFRESH, queryClient } from './query-client'

/**
 * absent: there was none when the page loaded. ended: it was active here and
 * expired, or was ended elsewhere. logout: the user ended it, in this tab.
 */
export type NoSessionReason = 'absent' | 'ended' | 'logout'

export type SessionState =
  | { status: 'unknown' }
  | { status: 'active' }
  | { status: 'none'; reason: NoSessionReason }
  | { status: 'failed'; error: ApiError }

let state: SessionState = { status: 'unknown' }
const listeners = new Set<() => void>()

function set(next: SessionState): void {
  state = next
  for (const listener of listeners) listener()
}

export function getSession(): SessionState {
  return state
}

export function subscribeToSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function end(reason: NoSessionReason): void {
  setCsrfToken(undefined)
  // Personal documents don't stay in memory after a logout.
  queryClient.clear()
  set({ status: 'none', reason })
}

setUnauthorizedHandler(() => {
  if (state.status !== 'none') end(state.status === 'active' ? 'ended' : 'absent')
})

/** Ask the server whether the cookie still is a session. Never rejects.
 * `background`: the page asks by itself, which doesn't keep the session alive. */
export async function checkSession({ background = false } = {}): Promise<SessionState> {
  try {
    await readSession(background ? BACKGROUND_REFRESH : {})
    if (state.status !== 'active') set({ status: 'active' })
  } catch (error) {
    // A 401 already ended the session, in the handler above. Anything else
    // says nothing about it: an active one stays active.
    if (!(error instanceof ApiError)) throw error
    if (error.status !== 401 && state.status !== 'active') set({ status: 'failed', error })
  }
  return state
}

/** Rejects with an ApiError: a wrong password is a 401, too many tries a 429. */
export async function logIn(password: string): Promise<void> {
  const session = await unwrap(client.POST('/v1/auth/login', { body: { password } }))
  setCsrfToken(session.csrf_token)
  set({ status: 'active' })
}

/** Rejects if the server can't be told: only it can end the session. */
export async function logOut(): Promise<void> {
  try {
    await client.POST('/v1/auth/logout')
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error
  }
  end('logout')
}

/** For tests: back to a freshly loaded page. */
export function resetSession(): void {
  setCsrfToken(undefined)
  state = { status: 'unknown' }
}
