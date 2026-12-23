/** What the list of jobs shows, kept in the address: a reload, the back button
 * and a bookmark bring it back. */
import type { JobFilters } from '@/api/jobs'

export const JOBS = '/jobs'
export const PER_PAGE = 8

/** The two states of an application that one looks for here. */
export const APPLICATION = [
  { value: '', label: 'Any' },
  { value: 'none', label: 'Not started' },
  { value: 'awaiting_approval', label: 'Waiting for you' },
] as const
type ApplicationFilter = (typeof APPLICATION)[number]['value']

export interface Filters {
  text: string
  /** Between 0 and 100. */
  from: number
  application: ApplicationFilter
  /** Only the locations that the agent accepts. */
  mine: boolean
  /** From 1. */
  page: number
}

export const DEFAULTS: Filters = { text: '', from: 20, application: '', mine: true, page: 1 }
/** What finds everything. */
export const ALL: Filters = { ...DEFAULTS, from: 0, mine: false }

const MAX_TEXT = 200
const MAX_PAGE = 100_000

/** A whole number in the range, or the default: anyone can write an address. */
function whole(value: string | null, min: number, max: number, otherwise: number): number {
  if (value === null || !/^\d{1,6}$/.test(value)) return otherwise
  return Math.min(max, Math.max(min, Number(value)))
}

export function readFilters(params: URLSearchParams): Filters {
  return {
    text: (params.get('q') ?? '').slice(0, MAX_TEXT),
    from: whole(params.get('from'), 0, 100, DEFAULTS.from),
    application:
      APPLICATION.find(({ value }) => value === params.get('application'))?.value ??
      DEFAULTS.application,
    mine: params.get('places') !== 'all',
    page: whole(params.get('page'), 1, MAX_PAGE, 1),
  }
}

/** "?q=..." with only what is not the default, or "". */
export function writeFilters(filters: Filters): string {
  const params = new URLSearchParams()
  if (filters.text) params.set('q', filters.text)
  if (filters.from !== DEFAULTS.from) params.set('from', String(filters.from))
  if (filters.application) params.set('application', filters.application)
  if (!filters.mine) params.set('places', 'all')
  if (filters.page > 1) params.set('page', String(filters.page))
  const query = params.toString()
  return query && `?${query}`
}

export const toRequest = ({ text, from, application, mine, page }: Filters): JobFilters => ({
  ...(text.trim() && { q: text.trim() }),
  ...(from > 0 && { min_score: from }),
  ...(application && { application_state: application }),
  ...(mine && { location_eligible: true }),
  limit: PER_PAGE,
  offset: (page - 1) * PER_PAGE,
})
