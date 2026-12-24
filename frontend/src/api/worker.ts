import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useEffect } from 'react'
import { overviewQuery } from './queries'
import { refetchInBackground } from './query-client'

/** A worker that stops sends no event, and neither does one that never ran. */
const ASK_EVERY_MS = 15_000

/** Whether there is nobody to do the work the page waits for. While it waits,
 * it asks now and then, for `waitingFor` too. */
export function useNoWorker(waiting: boolean, waitingFor: QueryKey): boolean {
  const queries = useQueryClient()
  const { data } = useQuery(overviewQuery)
  const key = JSON.stringify(waitingFor)
  useEffect(() => {
    if (!waiting) return
    const asked = [key, JSON.stringify(overviewQuery.queryKey)]
    const timer = setInterval(() => {
      refetchInBackground(queries, ({ queryKey }) => asked.includes(JSON.stringify(queryKey)))
    }, ASK_EVERY_MS)
    return () => {
      clearInterval(timer)
    }
  }, [queries, key, waiting])
  return waiting && data !== undefined && !data.worker.ok
}
