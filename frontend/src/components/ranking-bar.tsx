import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import type { ReactNode } from 'react'
import { rankingStatusQuery, useRankJobs, type RankingInfo } from '@/api/jobs'
import { useNoWorker } from '@/api/worker'
import { explainError } from '@/lib/words'
import { Button } from './ui/button'

interface RankingBarProps {
  state: RankingInfo['state']
  /** The space at the sides: that of the page. */
  className: string
}

/** Says that the scores are not for the profile as it is now, or that there are
 * none, and ranks again if asked to. Nothing here starts by itself. */
export function RankingBar({ state, className }: RankingBarProps) {
  if (state === 'current') return null
  return (
    <div role="status" className={cn('bg-mark-posting py-3.5', className)}>
      <Outdated none={state === 'none'} />
    </div>
  )
}

const COST = 'takes several minutes and a lot of memory.'

function Outdated({ none }: { none: boolean }) {
  const { data: status } = useQuery(rankingStatusQuery)
  const rank = useRankJobs()
  const running = status?.state === 'running'
  const noWorker = useNoWorker(running, rankingStatusQuery.queryKey)
  const again = (
    <Button variant="outline" disabled={rank.isPending} onClick={rank.run}>
      {rank.isPending ? 'Starting…' : none ? 'Rank jobs' : 'Rank jobs again'}
    </Button>
  )
  // A 409 says that one is running: the status shows it.
  if (rank.isError && rank.error.status !== 409) {
    return (
      <Message title="The ranking did not start." action={again}>
        {rank.error.detail}
      </Message>
    )
  }
  if (running) {
    return (
      <Message title="Your jobs are being ranked.">
        {noWorker
          ? 'No worker is running, so this waits until one starts.'
          : 'This takes several minutes. You can leave this page, and it changes by itself.'}
      </Message>
    )
  }
  if (status?.state === 'failed') {
    return (
      <Message title="The last ranking did not finish." action={again}>
        {explainError(status.detail)}
      </Message>
    )
  }
  return none ? (
    <Message title="No jobs are ranked yet." action={again}>
      Ranking {COST}
    </Message>
  ) : (
    <Message title="Your ranking is from before your last change." action={again}>
      You can still browse jobs. Ranking again {COST}
    </Message>
  )
}

function Message({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <p className="min-w-0 flex-1 basis-60">
        <strong className="font-semibold">{title}</strong> {children}
      </p>
      {action}
    </div>
  )
}
