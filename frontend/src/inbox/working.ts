import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { applicationQuery } from '@/api/applications'
import { overviewQuery } from '@/api/queries'
import { refetchInBackground } from '@/api/query-client'

/** A worker that stops sends no event, and neither does one that never ran. */
const ASK_EVERY_MS = 15_000

/** Whether there is nobody to do the work that this application waits for. */
export function useNoWorker(id: number, working: boolean): boolean {
  const queries = useQueryClient()
  const { data } = useQuery(overviewQuery)
  useEffect(() => {
    if (!working) return
    const asked = [overviewQuery, applicationQuery(id)].map(({ queryKey }) =>
      JSON.stringify(queryKey),
    )
    const timer = setInterval(() => {
      refetchInBackground(queries, ({ queryKey }) => asked.includes(JSON.stringify(queryKey)))
    }, ASK_EVERY_MS)
    return () => {
      clearInterval(timer)
    }
  }, [queries, id, working])
  return working && data !== undefined && !data.worker.ok
}
