import type { components } from './schema'

export type Problem = components['schemas']['Problem']

/** Nothing answered, or only a proxy did: there is no HTTP status to show. */
export const UNREACHABLE = 0

interface ApiErrorFields {
  status: number
  title: string
  detail: string
  code?: Problem['code'] | undefined
  errors?: Problem['errors'] | undefined
  flags?: Problem['flags'] | undefined
  applicationId?: number | undefined
  retryAfterS?: number | undefined
  cause?: unknown
}

/**
 * The one error every API call rejects with. The API's errors are
 * application/problem+json (docs/API.md, "Errors"); `message` is `detail`, a
 * sentence for a person to read.
 */
export class ApiError extends Error {
  override readonly name = 'ApiError'
  readonly status: number
  readonly title: string
  readonly detail: string
  readonly code: Problem['code']
  /** A malformed request: what was invalid. */
  readonly errors: NonNullable<Problem['errors']>
  /** A flagged edit: the claims the validators could not verify. */
  readonly flags: NonNullable<Problem['flags']>
  /** The application a job already has. */
  readonly applicationId: number | undefined
  /** From Retry-After, in seconds. */
  readonly retryAfterS: number | undefined

  constructor(fields: ApiErrorFields) {
    super(fields.detail, { cause: fields.cause })
    this.status = fields.status
    this.title = fields.title
    this.detail = fields.detail
    this.code = fields.code
    this.errors = fields.errors ?? []
    this.flags = fields.flags ?? []
    this.applicationId = fields.applicationId
    this.retryAfterS = fields.retryAfterS
  }

  /** The server didn't answer; the same request may work in a moment. */
  get unreachable(): boolean {
    return this.status === UNREACHABLE
  }

  static unreachable(cause?: unknown): ApiError {
    return new ApiError({
      status: UNREACHABLE,
      title: 'Server unreachable',
      detail: 'The server can’t be reached. Check that it is running and that you are online.',
      cause,
    })
  }

  static unreadable(cause?: unknown): ApiError {
    return new ApiError({
      status: 200,
      title: 'Unexpected answer',
      detail: 'The server’s answer could not be read. Reload the page and try again.',
      cause,
    })
  }
}

function isProblem(body: unknown): body is Problem {
  return (
    typeof body === 'object' &&
    body !== null &&
    'title' in body &&
    typeof body.title === 'string' &&
    'detail' in body &&
    typeof body.detail === 'string'
  )
}

async function readProblem(response: Response): Promise<Problem | undefined> {
  if (!response.headers.get('content-type')?.startsWith('application/problem+json')) return undefined
  const body: unknown = await response.json().catch(() => undefined)
  return isProblem(body) ? body : undefined
}

/** Retry-After is a number of seconds or a date. */
export function retryAfterSeconds(header: string | null, now = Date.now()): number | undefined {
  if (header === null || header.trim() === '') return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds))
  const date = Date.parse(header)
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000))
}

export async function errorFromResponse(response: Response): Promise<ApiError> {
  const problem = await readProblem(response)
  // Every error of the API is a problem. A 5xx that isn't one comes from the
  // proxy in front of it (Caddy, Vite), which found nobody to pass it on to.
  if (!problem && response.status >= 500) return ApiError.unreachable()
  const title = problem?.title ?? `HTTP ${response.status}`
  return new ApiError({
    status: response.status,
    title,
    detail: problem?.detail ?? title,
    code: problem?.code,
    errors: problem?.errors,
    flags: problem?.flags,
    applicationId: problem?.application_id,
    retryAfterS: retryAfterSeconds(response.headers.get('retry-after')),
  })
}
