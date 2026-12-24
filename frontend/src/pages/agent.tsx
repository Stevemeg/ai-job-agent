import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { isRunning, type Work } from '@/api/agent'
import { overviewQuery, versionQuery } from '@/api/queries'
import { useNoWorker } from '@/api/worker'
import { Ask } from '@/agent/ask'
import { headingOf, LastDrafting, LastReading } from '@/agent/last-runs'
import { AllApplications, RightNow } from '@/agent/right-now'
import { AGENT_TABS } from '@/agent/tabs'
import { Account } from '@/components/account'
import { PageHeader } from '@/components/page-header'
import { ErrorState, LoadingState } from '@/components/states'
import { Button } from '@/components/ui/button'
import { formatClock } from '@/lib/format'
import { useDocumentTitle, useFocusLater, useIsPhone } from '@/lib/hooks'

const START: Record<Work, { id: string; label: string; running: string }> = {
  reading: { id: 'start-reading', label: 'Read job boards now', running: 'Reading job boards…' },
  drafting: { id: 'start-drafting', label: 'Draft now', running: 'Drafting…' },
}
const WORKS: Work[] = ['reading', 'drafting']

export function AgentPage() {
  useDocumentTitle('Agent')
  const phone = useIsPhone()
  const query = useQuery(overviewQuery)
  const { data: overview } = query
  const version = useQuery(versionQuery).data
  const [asking, setAsking] = useState<Work>()
  const focus = useFocusLater()
  const running = WORKS.filter((work) => overview && isRunning(overview, work))
  const noWorker = useNoWorker(running.length > 0, overviewQuery.queryKey)

  // It runs now, started from here or from somewhere else.
  if (asking && running.includes(asking)) setAsking(undefined)

  const ask = (work: Work) => {
    setAsking(work)
    focus('ask')
  }
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      <PageHeader
        title="Agent"
        about="It reads the job boards on a schedule and drafts for the best matches. It never applies or sends anything."
        tabs={AGENT_TABS}
      >
        {overview &&
          WORKS.map((work) => {
            const { id, label, running: busy } = START[work]
            const runs = running.includes(work)
            return (
              <Button
                key={work}
                id={id}
                variant="outline"
                disabled={runs}
                aria-expanded={asking === work}
                onClick={() => {
                  ask(work)
                }}
              >
                {runs ? busy : label}
              </Button>
            )
          })}
      </PageHeader>
      {overview && asking && (
        <Ask
          key={asking}
          work={asking}
          overview={overview}
          onRunning={() => {
            setAsking(undefined)
            focus(headingOf(asking))
          }}
          onCancel={() => {
            setAsking(undefined)
            focus(START[asking].id)
          }}
        />
      )}
      <div className="flex max-w-page flex-col gap-8 px-5 py-6 md:px-8">
        {query.isError && (
          <ErrorState
            error={query.error}
            retrying={query.isFetching}
            onRetry={() => {
              void query.refetch()
            }}
          />
        )}
        {query.isPending && <LoadingState label="Loading what the agent does" />}
        {overview && (
          <>
            <div className="flex flex-wrap gap-x-16 gap-y-8">
              <div className="flex min-w-0 flex-2 basis-100 flex-col gap-8 max-md:basis-full">
                <LastDrafting
                  run={overview.last_agent_run}
                  noWorker={noWorker}
                  onTryAgain={() => {
                    ask('drafting')
                  }}
                />
                <LastReading
                  run={overview.last_scan}
                  noWorker={noWorker}
                  onTryAgain={() => {
                    ask('reading')
                  }}
                />
              </div>
              <div className="flex min-w-0 flex-1 basis-70 flex-col gap-8 max-md:basis-full">
                <RightNow overview={overview} />
                <AllApplications overview={overview} />
              </div>
            </div>
            <p className="flex items-center gap-4 text-sm text-muted-foreground">
              As of {formatClock(query.dataUpdatedAt)}
              <Button
                variant="link"
                size="inline"
                className="text-sm"
                disabled={query.isFetching}
                onClick={() => {
                  void query.refetch()
                }}
              >
                Refresh
              </Button>
              {version !== undefined && `Version ${version}`}
            </p>
          </>
        )}
        {phone && <Account />}
      </div>
    </div>
  )
}
