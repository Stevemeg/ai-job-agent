/** Before anything is started: what will happen, and a way back. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { isRunning, useStart, type Work } from '@/api/agent'
import { profileQuery } from '@/api/profile'
import { overviewQuery, type Overview } from '@/api/queries'
import { Failure } from '@/components/panel'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatDayTime } from '@/lib/format'

const WORDS: Record<Work, { title: string; start: string; what: string }> = {
  reading: {
    title: 'Read the job boards now?',
    start: 'Read them now',
    what: 'This takes several minutes and a lot of memory. New and changed jobs get a score. If drafting on a schedule is switched on, drafts start by themselves afterwards.',
  },
  drafting: {
    title: 'Draft for the best matches now?',
    start: 'Start drafting',
    what: 'It writes a resume and a letter for the best jobs without a draft, which uses language model tokens. Nothing is sent: every draft waits in the inbox for you.',
  },
}

interface AskProps {
  work: Work
  overview: Overview
  /** It runs: because of this, or because it did already (409). */
  onRunning: () => void
  onCancel: () => void
}

export function Ask({ work, overview, onRunning, onCancel }: AskProps) {
  const queries = useQueryClient()
  const { title, start: label, what } = WORDS[work]
  const start = useStart(work)
  const noProfile = useQuery(profileQuery).error?.status === 404
  const { worker, token_budget: tokens } = overview
  const impossible = work === 'drafting' && noProfile
  return (
    <section aria-labelledby="ask" className="border-b bg-muted px-5 py-5 md:px-8">
      <h2 id="ask" tabIndex={-1} className="text-lg leading-tight font-semibold">
        {title}
      </h2>
      <div className="mt-1 flex max-w-prose flex-col gap-1">
        {impossible ? (
          <p>There is no profile yet, so there is nothing to draft from. Upload a resume first.</p>
        ) : (
          <>
            <p>{what}</p>
            {noProfile && <p>There is no profile yet, so the jobs are stored without a score.</p>}
            {work === 'drafting' && tokens.exhausted && (
              <p>
                <strong className="font-semibold">Today’s tokens are used up.</strong> The drafts
                wait until there are new ones
                {tokens.resets_at ? `, ${formatDayTime(tokens.resets_at)}` : ''}.
              </p>
            )}
            {!worker.ok && (
              <p>
                <strong className="font-semibold">No worker is running.</strong> This waits until
                one starts.
              </p>
            )}
          </>
        )}
      </div>
      {start.isError && (
        <div className="mt-3 max-w-prose">
          <Failure error={start.error} />
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-3">
        {impossible ? (
          <Link to="/profile" className={buttonVariants()}>
            Upload a resume
          </Link>
        ) : (
          <Button
            disabled={start.isPending}
            onClick={() => {
              start.run({
                onSuccess: onRunning,
                onError: () => {
                  const now = queries.getQueryData(overviewQuery.queryKey)
                  if (now && isRunning(now, work)) onRunning()
                },
              })
            }}
          >
            {start.isPending ? 'Starting…' : label}
          </Button>
        )}
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </section>
  )
}
