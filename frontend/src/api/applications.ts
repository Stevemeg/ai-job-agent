/** Applications: what the inbox reads, and what a person can do with one. */
import { queryOptions, useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { client, unwrap } from './client'
import { ApiError } from './errors'
import { requestFor } from './query-client'
import type { components } from './schema'

type Schemas = components['schemas']
export type Application = Schemas['ApplicationSummary']
export type ApplicationDetail = Schemas['ApplicationDetail']
export type OpenPoint = Schemas['OpenPoint']
export type Claim = Schemas['Claim']
export type FlaggedText = Schemas['FlaggedText']
export type LastDecision = Schemas['LastDecision']
export type FailedDecision = Schemas['FailedDecision']
export type DecisionRequest = Schemas['DecisionRequest']
type DecisionAccepted = Schemas['DecisionAccepted']

const APPLICATIONS = 'applications'
/** The API's most. Far more than anybody leaves open. */
const MOST = 500

/** What still has something to do, best score first. */
export const inboxQuery = queryOptions({
  queryKey: [APPLICATIONS, 'open'],
  queryFn: (context) =>
    unwrap(
      client.GET('/v1/applications', {
        params: { query: { open: true, sort: 'score', limit: MOST } },
        ...requestFor(context),
      }),
    ),
  meta: { refreshOn: ['task', 'application'] },
})

/** Applied for some days ago, and no reply logged: longest ago first. */
export const followUpsQuery = queryOptions({
  queryKey: [APPLICATIONS, 'follow-ups'],
  queryFn: (context) => unwrap(client.GET('/v1/follow-ups/due', requestFor(context))),
  meta: { refreshOn: ['application'] },
})

/** Decisions that stopped halfway, whatever became of their application: a
 * declined one is not open any more, and so not in the list above. */
export const failedDecisionsQuery = queryOptions({
  queryKey: [APPLICATIONS, 'failed-decisions'],
  queryFn: (context) => unwrap(client.GET('/v1/decisions/failed', requestFor(context))),
  meta: { refreshOn: ['task', 'application'] },
})

export const applicationQuery = (id: number) =>
  queryOptions({
    queryKey: [APPLICATIONS, id],
    queryFn: (context) =>
      unwrap(
        client.GET('/v1/applications/{application_id}', {
          params: { path: { application_id: id } },
          ...requestFor(context),
        }),
      ),
    meta: { refreshOn: ['task', 'application'] },
  })

/** Where the browser gets a file: the API's address, on this origin. */
export const fileUrl = (application: ApplicationDetail, kind: string): string | undefined => {
  const file = application.artifacts?.find((artifact) => artifact.kind === kind)
  return file && `/api${file.download_url}`
}

/** The server said yes: show it before the next answer brings it. */
function noteDecision(queries: QueryClient, made: DecisionAccepted, body: DecisionRequest): void {
  const last_decision: LastDecision = {
    decision: body.action,
    version: made.version,
    state: 'applying',
    source: made.source,
    decided_at: new Date().toISOString(),
  }
  const id = made.application_id
  queries.setQueryData(applicationQuery(id).queryKey, (old) => old && { ...old, last_decision })
  queries.setQueryData(inboxQuery.queryKey, (old) =>
    old?.map((application) => (application.id === id ? { ...application, last_decision } : application)),
  )
}

/**
 * One thing a person does with an application. Never sent twice: a second
 * click before the page has drawn the first one's effect does nothing.
 * Afterwards, whatever happened, the page asks for the truth.
 */
function useAction<Input, Output>(
  id: number,
  send: (input: Input, queries: QueryClient) => Promise<Output>,
) {
  const queries = useQueryClient()
  const mutationKey = [APPLICATIONS, id]
  const mutation = useMutation({
    mutationKey,
    mutationFn: (input: Input) => send(input, queries),
    onSettled: (_, error) => {
      const refreshed = Promise.all([
        queries.invalidateQueries({ queryKey: [APPLICATIONS] }),
        queries.invalidateQueries({ queryKey: ['overview'] }),
      ])
      // The next state is drawn together with the end of this one. So is a
      // 409, which says that something else is there now. Any other error is
      // shown at once.
      return !error || error.status === 409 ? refreshed : undefined
    },
  })
  return {
    ...mutation,
    run: (input: Input, options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(input, options)
    },
  }
}

const path = (id: number) => ({ params: { path: { application_id: id } } })

interface DecideInput {
  action: 'approve' | 'decline'
  version: number
  reason?: string
}

export const useDecide = (id: number) =>
  useAction(id, async (input: DecideInput, queries) => {
    const body = { ...input, acknowledge_flags: false }
    const made = await unwrap(
      client.POST('/v1/applications/{application_id}/decision', { ...path(id), body }),
    )
    noteDecision(queries, made, body)
    return made
  })

/** Drafts a failed application again, from the step that failed. */
export const useRetryDraft = (id: number) =>
  useAction(id, () => unwrap(client.POST('/v1/applications/{application_id}/retry', path(id))))

/** Carries on with a decision that stopped halfway. */
export const useRetryDecision = (id: number) =>
  useAction(id, () =>
    unwrap(client.POST('/v1/applications/{application_id}/decision/retry', path(id))),
  )

export const useMarkApplied = (id: number) =>
  useAction(id, () => unwrap(client.POST('/v1/applications/{application_id}/applied', path(id))))

export type Edits = NonNullable<DecisionRequest['edits']>

/** The flags of a refused edit, or undefined if it failed for another reason. */
export const flagsOf = (error: unknown): FlaggedText[] | undefined =>
  error instanceof ApiError && error.status === 422 && error.flags.length > 0
    ? error.flags
    : undefined

interface SaveInput {
  version: number
  edits: Edits
  /** Whether the author has already said that all of these are true. */
  keeps: (flags: FlaggedText[]) => boolean
}

/** Always asks for the check first, so that nothing is waved through that the
 * author has not seen: `acknowledge_flags` is for the whole edit. */
export const useSaveEdits = (id: number) =>
  useAction(id, async ({ version, edits, keeps }: SaveInput, queries) => {
    const body = { action: 'edit', version, edits } as const
    const send = (acknowledge_flags: boolean) =>
      unwrap(
        client.POST('/v1/applications/{application_id}/decision', {
          ...path(id),
          body: { ...body, acknowledge_flags },
        }),
      )
    const made = await send(false).catch((error: unknown) => {
      const flags = flagsOf(error)
      if (flags && keeps(flags)) return send(true)
      throw error
    })
    noteDecision(queries, made, { ...body, acknowledge_flags: true })
    return made
  })
