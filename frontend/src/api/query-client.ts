import { QueryClient, type Query, type QueryFunctionContext } from '@tanstack/react-query'
import type { ApiError } from './errors'
import type { components } from './schema'

/** What a stream event can be about (docs/API.md, "Live updates"). */
export type ChangeType = Exclude<components['schemas']['ChangeEvent']['type'], 'resync'>

declare module '@tanstack/react-query' {
  interface Register {
    defaultError: ApiError
    queryMeta: {
      /** The changes after which this query's data is old (src/api/live.ts). */
      refreshOn?: readonly ChangeType[]
    }
  }
}

const MAX_RETRIES = 2

/** A 4xx answers the same the next time; a 5xx or no answer may not. */
export function shouldRetry(failures: number, error: ApiError): boolean {
  return failures < MAX_RETRIES && (error.unreachable || error.status >= 500)
}

/** The `meta` of a fetch nobody asked for. A query keeps its last fetch's. */
const IN_BACKGROUND = {}

/**
 * Fetches what is on screen again because something changed, not because
 * anyone did anything. The requests say so (requestFor), and don't keep the
 * session alive: a tab left open must not stay logged in forever.
 */
export function refetchInBackground(
  queries: QueryClient,
  predicate: (query: Query) => boolean = () => true,
): void {
  // Whatever is not on screen is fetched when it is needed again.
  void queries.invalidateQueries({ predicate, refetchType: 'none' })
  for (const query of queries.getQueryCache().findAll({ type: 'active', predicate })) {
    if (query.isDisabled() || query.isStatic()) continue
    query
      .fetch(undefined, { cancelRefetch: true, meta: IN_BACKGROUND })
      .catch(() => undefined) // the query has the error, and shows it
  }
}

/** What docs/API.md calls "Expiry": only shortens a session, never extends it. */
export const BACKGROUND_REFRESH = { 'X-Background-Refresh': '1' }

/** The options of a query's request. Retries of a background fetch read the
 * same state, so they are marked too. */
export function requestFor({ client, queryKey, signal }: QueryFunctionContext) {
  const query = client.getQueryCache().find({ queryKey, exact: true })
  return { signal, headers: query?.state.fetchMeta === IN_BACKGROUND ? BACKGROUND_REFRESH : {} }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    // 'always': the server is often this very machine, so a browser that is
    // offline is no reason to hold requests back, which is the default.
    queries: { retry: shouldRetry, networkMode: 'always' },
    mutations: { networkMode: 'always' },
  },
})
