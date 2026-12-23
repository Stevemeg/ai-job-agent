/** Synthetic tracked jobs, and an API that logs events for them. */
import { http, HttpResponse } from 'msw'
import type { Outcome, TrackedEvent, TrackedJob } from '@/api/tracker'
import { api, problem, server } from './server'

const DAY_MS = 24 * 60 * 60 * 1000
export const daysAgo = (days: number): string => new Date(Date.now() - days * DAY_MS).toISOString()

let lastEvent = 1000

export const event = (event_type: string, changes: Partial<TrackedEvent> = {}): TrackedEvent => ({
  id: ++lastEvent,
  event_type,
  created_at: daysAgo(0),
  note: null,
  version: null,
  your_note: null,
  source: null,
  ...changes,
})

/** `history` is newest first. */
export const tracked = (changes: Partial<TrackedJob> = {}): TrackedJob => {
  const history = changes.history ?? [event('applied', { created_at: daysAgo(4) })]
  const applied = history.find((it) => it.event_type === 'applied')
  return {
    job_id: 101,
    company: 'northwind',
    company_display: 'Northwind',
    title: 'Data Analyst',
    location: 'Hyderabad',
    status: 'applied',
    apply_link: 'https://jobs.example/101',
    posting_link: 'https://jobs.example/101',
    match_score: 26.2,
    last_activity: history[0]?.created_at,
    applied_at: applied ? String(applied.created_at) : null,
    application_id: null,
    application_status: null,
    follow_up_due: false,
    follow_up_at: null,
    follow_up_draft: null,
    ...changes,
    history,
  }
}

/** Drafted, approved and applied for, and the reminder has come. */
export const due = (changes: Partial<TrackedJob> = {}): TrackedJob =>
  tracked({
    application_id: 7,
    application_status: 'ready_to_apply',
    follow_up_due: true,
    follow_up_at: daysAgo(1),
    history: [
      event('applied', {
        created_at: daysAgo(8),
        version: 2,
        your_note: 'Referred by a college senior.',
        note: 'Applied with application #7 (version 2). Referred by a college senior.',
      }),
      event('approved', { created_at: daysAgo(8), version: 2, source: 'user' }),
      event('drafted', { created_at: daysAgo(9), source: 'agent' }),
    ],
    ...changes,
  })

const STATUS: Partial<Record<Outcome, string>> = {
  applied: 'applied',
  interview: 'interview',
  offer: 'offer',
  rejected: 'rejected',
  dismiss: 'dismiss',
}

interface Asked {
  path: string
  key: string | null
  body: unknown
}

/** Answers for these jobs, and remembers what was logged. */
export function playTracker(...jobs: TrackedJob[]) {
  let list = jobs
  const requests: Asked[] = []
  const answered = new Map<string, number>()

  const log = (job: TrackedJob, outcome: Outcome, note: string | null, version?: number) => {
    const made = event(outcome, { your_note: note, version: version ?? null })
    const changed = tracked({
      ...job,
      status: STATUS[outcome] ?? job.status,
      applied_at: outcome === 'applied' ? String(made.created_at) : (job.applied_at ?? null),
      follow_up_due: outcome === 'applied' ? job.follow_up_due : false,
      history: [made, ...job.history],
    })
    list = [changed, ...list.filter(({ job_id }) => job_id !== job.job_id)]
    return made.id
  }

  server.use(
    http.get(api('/v1/tracker'), () => HttpResponse.json(list)),
    http.post(api('/v1/tracker/events'), async ({ request }) => {
      const body = (await request.json()) as {
        company: string
        title: string
        event_type: Outcome
        note: string | null
      }
      const key = request.headers.get('idempotency-key')
      requests.push({ path: new URL(request.url).pathname, key, body })
      const before = key === null ? undefined : answered.get(key)
      if (before !== undefined) return HttpResponse.json({ event_id: before }, { status: 201 })
      const known = list.find((it) => it.company === body.company && it.title === body.title)
      const job =
        known ??
        tracked({
          job_id: 900,
          company: body.company,
          company_display: body.company,
          title: body.title,
          location: null,
          posting_link: null,
          match_score: null,
          status: 'save',
          history: [],
        })
      const event_id = log(job, body.event_type, body.note)
      if (key !== null) answered.set(key, event_id)
      return HttpResponse.json({ event_id }, { status: 201 })
    }),
    http.post(api('/v1/applications/:id/applied'), async ({ params, request }) => {
      const body = (await request.json()) as { note: string | null }
      requests.push({ path: new URL(request.url).pathname, key: null, body })
      const job = list.find(({ application_id }) => application_id === Number(params.id))
      if (!job) return problem(404, 'There is no such application.')
      return HttpResponse.json({
        application_id: Number(params.id),
        event_id: log(job, 'applied', body.note, 1),
        applied_at: daysAgo(0),
        follow_up_at: daysAgo(-7),
      })
    }),
  )
  return {
    requests,
    change: (...now: TrackedJob[]) => {
      list = now
    },
  }
}
