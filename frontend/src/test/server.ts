/** The API, as MSW plays it. A test overrides what it needs with server.use(). */
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { Problem } from '@/api/errors'
import type { SessionInfo } from '@/api/client'
import { overview } from './fixtures'

export const api = (path: string) => `${window.location.origin}/api${path}`

export const sessionInfo = (csrf_token = 'token-1'): SessionInfo => ({
  csrf_token,
  created_at: '2026-12-23T08:00:00Z',
  expires_at: '2027-01-22T08:00:00Z',
  idle_expires_at: '2026-12-30T08:00:00Z',
})

export function problem(
  status: number,
  detail: string,
  { headers, ...more }: Partial<Problem> & { headers?: Record<string, string> } = {},
) {
  return HttpResponse.json(
    { type: 'about:blank', title: `Title ${status}`, status, detail, ...more },
    { status, headers: { 'content-type': 'application/problem+json', ...headers } },
  )
}

export const notLoggedIn = () => problem(401, 'Not logged in.')

/** Logged in by default. */
export const server = setupServer(
  http.get(api('/v1/auth/session'), () => HttpResponse.json(sessionInfo())),
  http.post(api('/v1/auth/logout'), () => new HttpResponse(null, { status: 204 })),
  http.get(api('/healthz'), () =>
    HttpResponse.json({ status: 'ok', version: '2.0.0', formula_version: '1' }),
  ),
  http.get(api('/v1/overview'), () => HttpResponse.json(overview())),
  http.get(api('/v1/applications'), () => HttpResponse.json([])),
  http.get(api('/v1/follow-ups/due'), () => HttpResponse.json([])),
  http.get(api('/v1/decisions/failed'), () => HttpResponse.json([])),
  http.get(api('/v1/tracker'), () => HttpResponse.json([])),
  http.get(api('/v1/memories'), () => HttpResponse.json([])),
  http.get(api('/v1/jobs'), () =>
    HttpResponse.json({ items: [], total: 0, ranking: { state: 'current' } }),
  ),
)
