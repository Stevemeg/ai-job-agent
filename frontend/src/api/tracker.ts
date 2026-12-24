/** The tracker: the jobs with something on their timeline, and logging what
 * happened. Logging writes it down; nothing is sent to anybody. */
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { client, unwrap } from './client'
import { requestFor } from './query-client'
import type { components } from './schema'

type Schemas = components['schemas']
export type TrackedJob = Schemas['TrackedJob']
export type TrackedEvent = Schemas['TrackedEvent']

/** What a person can log. */
export type Outcome =
  | 'save'
  | 'applied'
  | 'followed_up'
  | 'interview'
  | 'offer'
  | 'rejected'
  | 'dismiss'

const TRACKER = 'tracker'

/** Newest activity first, each with its whole timeline. */
export const trackerQuery = queryOptions({
  queryKey: [TRACKER],
  queryFn: (context) => unwrap(client.GET('/v1/tracker', requestFor(context))),
  meta: { refreshOn: ['tracker', 'application'] },
})

export interface Happened {
  company: string
  title: string
  outcome: Outcome
  note?: string
  /** What it scored when that happened, where the page knows it. */
  score?: { match_score: number; score_breakdown: Record<string, number> }
  /** You applied with the files of this application: its version is logged. */
  application?: number
}

/** An event can't be taken back. When a press got no answer, it may have been
 * logged all the same, so the next one repeats the same request. */
const keys = new Map<string, string>()

async function logEvent(happened: Happened): Promise<number> {
  const { company, title, outcome, note, score, application } = happened
  if (application !== undefined) {
    const { event_id } = await unwrap(
      client.POST('/v1/applications/{application_id}/applied', {
        params: { path: { application_id: application } },
        body: { note: note ?? null },
      }),
    )
    return event_id
  }
  const press = JSON.stringify([company, title, outcome])
  const key = keys.get(press) ?? crypto.randomUUID()
  keys.set(press, key)
  const { event_id } = await unwrap(
    client.POST('/v1/tracker/events', {
      params: { header: { 'idempotency-key': key } },
      body: { company, title, event_type: outcome, note: note ?? null, ...score },
    }),
  )
  keys.delete(press)
  return event_id
}

/** Resolves to the event's id once the page shows it. */
export function useLogEvent() {
  const queries = useQueryClient()
  const mutationKey = [TRACKER, 'log']
  const mutation = useMutation({
    mutationKey,
    mutationFn: logEvent,
    // Whatever the answer was, the page asks for the truth.
    onSettled: () =>
      Promise.all(
        [[TRACKER], ['applications'], ['overview']].map((queryKey) =>
          queries.invalidateQueries({ queryKey }),
        ),
      ),
  })
  return {
    ...mutation,
    run: (happened: Happened, options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(happened, options)
    },
  }
}
