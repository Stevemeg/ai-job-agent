/** Starting the agent's two jobs: reading the job boards, and drafting. */
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { client, unwrap } from './client'
import { overviewQuery, type Overview } from './queries'

export type Scan = Overview['last_scan']
export type AgentRun = Overview['last_agent_run']
export type Work = 'reading' | 'drafting'

export const isRunning = (overview: Overview, work: Work): boolean =>
  (work === 'reading' ? overview.last_scan : overview.last_agent_run).state === 'running'

const start: Record<Work, () => Promise<Partial<Overview>>> = {
  reading: async () => ({ last_scan: await unwrap(client.POST('/v1/scans')) }),
  drafting: async () => ({ last_agent_run: await unwrap(client.POST('/v1/agent/runs')) }),
}

/** Only ever because someone asked for it, and never twice at once. */
export function useStart(work: Work) {
  const queries = useQueryClient()
  const mutationKey = ['start', work]
  const mutation = useMutation({
    mutationKey,
    mutationFn: start[work],
    onSuccess: (started) => {
      queries.setQueryData(overviewQuery.queryKey, (old) => old && { ...old, ...started })
    },
    // 409: one is running already, or there is no profile. The page asks which.
    onError: () => queries.invalidateQueries({ queryKey: overviewQuery.queryKey }),
  })
  return {
    ...mutation,
    run: (options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(undefined, options)
    },
  }
}
