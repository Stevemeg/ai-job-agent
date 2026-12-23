import { QueryClient } from '@tanstack/react-query'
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

export const queryClient = new QueryClient({
  defaultOptions: {
    // 'always': the server is often this very machine, so a browser that is
    // offline is no reason to hold requests back, which is the default.
    queries: { retry: shouldRetry, networkMode: 'always' },
    mutations: { networkMode: 'always' },
  },
})
