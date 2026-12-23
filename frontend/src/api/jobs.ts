/** Ranked jobs, an application for one of them, and ranking again. */
import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import { client, unwrap } from './client'
import { overviewQuery } from './queries'
import { requestFor } from './query-client'
import type { components, paths } from './schema'

type Schemas = components['schemas']
export type Job = Schemas['JobSummary']
export type JobDetail = Schemas['JobDetail']
export type JobPage = Schemas['JobPage']
export type RankingInfo = Schemas['RankingInfo']
export type JobFilters = NonNullable<paths['/v1/jobs']['get']['parameters']['query']>

const JOBS = 'jobs'

export const jobsQuery = (filters: JobFilters) =>
  queryOptions({
    queryKey: [JOBS, 'list', filters],
    queryFn: (context) =>
      unwrap(client.GET('/v1/jobs', { params: { query: filters }, ...requestFor(context) })),
    // The old rows stay until the new ones are there.
    placeholderData: keepPreviousData,
    meta: { refreshOn: ['task', 'application'] },
  })

/** The best of all ranked jobs, and how many there are. */
export const bestJobQuery = jobsQuery({ limit: 1 })

export const jobQuery = (id: number) =>
  queryOptions({
    queryKey: [JOBS, id],
    queryFn: (context) =>
      unwrap(
        client.GET('/v1/jobs/{job_id}', {
          params: { path: { job_id: id } },
          ...requestFor(context),
        }),
      ),
    meta: { refreshOn: ['task', 'application'] },
  })

/** Whether a ranking is running: that of the list only says for which profile
 * the last one was. */
export const rankingStatusQuery = queryOptions({
  queryKey: ['ranking'],
  queryFn: (context) => unwrap(client.GET('/v1/rankings/status', requestFor(context))),
  meta: { refreshOn: ['task'] },
})

/** Only ever because someone asked for it: it takes minutes and memory. */
export function useRankJobs() {
  const queries = useQueryClient()
  const mutationKey = ['rank']
  const mutation = useMutation({
    mutationKey,
    mutationFn: () => unwrap(client.POST('/v1/rankings')),
    onSuccess: (status) => {
      queries.setQueryData(rankingStatusQuery.queryKey, status)
    },
    // 409: one is running already, and the status says so.
    onError: () => queries.invalidateQueries({ queryKey: rankingStatusQuery.queryKey }),
  })
  return {
    ...mutation,
    run: () => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate()
    },
  }
}

export function useDraftApplication(jobId: number) {
  const queries = useQueryClient()
  const mutationKey = ['draft', jobId]
  const mutation = useMutation({
    mutationKey,
    mutationFn: () =>
      unwrap(
        client.POST('/v1/jobs/{job_id}/application', { params: { path: { job_id: jobId } } }),
      ),
    onSettled: () =>
      Promise.all(
        [[JOBS], ['applications'], overviewQuery.queryKey].map((queryKey) =>
          queries.invalidateQueries({ queryKey }),
        ),
      ),
  })
  return {
    ...mutation,
    run: (options?: Parameters<typeof mutation.mutate>[1]) => {
      if (queries.isMutating({ mutationKey }) === 0) mutation.mutate(undefined, options)
    },
  }
}
