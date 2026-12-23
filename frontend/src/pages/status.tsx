import { useQuery } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { overviewQuery, type Overview } from '@/api/queries'
import type { components } from '@/api/schema'
import { EmptyState, ErrorState, LoadingState } from '@/components/states'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import { formatClock, formatDateTime, formatDuration, formatNumber } from '@/lib/format'
import { useDocumentTitle } from '@/lib/hooks'

type ApplicationStatus = NonNullable<components['schemas']['JobSummary']['application_status']>

const APPLICATION_STATUSES: Record<ApplicationStatus, string> = {
  queued: 'Queued',
  drafting: 'Drafting',
  awaiting_approval: 'Awaiting approval',
  approved: 'Approved',
  ready_to_apply: 'Ready to apply',
  email_drafted: 'Email drafted',
  declined: 'Declined',
  expired: 'Expired',
  failed: 'Failed',
}

const RUN_STATES: Record<string, { label: string; variant: BadgeVariant }> = {
  idle: { label: 'Not run yet', variant: 'neutral' },
  running: { label: 'Running', variant: 'warning' },
  done: { label: 'Done', variant: 'success' },
  failed: { label: 'Failed', variant: 'destructive' },
}

export function StatusPage() {
  useDocumentTitle('Status')
  const overview = useQuery(overviewQuery)
  const { data } = overview

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">Status</h1>
        {data && (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span>As of {formatClock(overview.dataUpdatedAt)}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={overview.isFetching}
              onClick={() => {
                void overview.refetch()
              }}
            >
              <RefreshCw aria-hidden />
              Refresh
            </Button>
          </div>
        )}
      </div>
      {overview.isError && (
        <ErrorState
          error={overview.error}
          retrying={overview.isFetching}
          onRetry={() => {
            void overview.refetch()
          }}
        />
      )}
      {overview.isPending && <LoadingState label="Loading the status" />}
      {data && <Cards overview={data} />}
    </>
  )
}

function Cards({ overview }: { overview: Overview }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Applications overview={overview} />
      <Ranking ranking={overview.ranking} />
      <LastScan scan={overview.last_scan} />
      <LastAgentRun run={overview.last_agent_run} />
      <System overview={overview} />
      <TokenBudget budget={overview.token_budget} />
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col gap-2 text-sm">{children}</dl>
}

function Heading({ title, badge }: { title: string; badge?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <CardTitle>{title}</CardTitle>
      {badge}
    </div>
  )
}

function Applications({ overview }: { overview: Overview }) {
  const waiting = overview.awaiting_approval
  const total = Object.values(overview.applications).reduce((sum, count) => sum + count, 0)
  return (
    <Card>
      <Heading
        title="Applications"
        badge={waiting > 0 && <Badge variant="warning">{waiting} awaiting your approval</Badge>}
      />
      {total === 0 ? (
        <EmptyState title="No applications yet">
          An agent run drafts them, or you start one from a job.
        </EmptyState>
      ) : (
        <Facts>
          {Object.entries(APPLICATION_STATUSES).map(([status, label]) => (
            <Fact key={status} label={label}>
              {formatNumber(overview.applications[status] ?? 0)}
            </Fact>
          ))}
        </Facts>
      )}
    </Card>
  )
}

function Ranking({ ranking }: { ranking: Overview['ranking'] }) {
  if (ranking.state === 'none') {
    return (
      <Card>
        <Heading title="Job ranking" badge={<Badge>None</Badge>} />
        <EmptyState title="No ranking for your profile yet">
          Jobs are listed once a profile exists and a ranking has finished.
        </EmptyState>
      </Card>
    )
  }
  const current = ranking.state === 'current'
  return (
    <Card>
      <Heading
        title="Job ranking"
        badge={
          <Badge variant={current ? 'success' : 'warning'}>{current ? 'Current' : 'Outdated'}</Badge>
        }
      />
      <Facts>
        {ranking.ranked_at && <Fact label="Ranked">{formatDateTime(ranking.ranked_at)}</Fact>}
      </Facts>
      {!current && (
        <p className="text-sm text-muted-foreground">
          Your profile changed after this ranking. The scores are still those of the old one.
        </p>
      )}
    </Card>
  )
}

function RunBadge({ state }: { state: string }) {
  const shown = RUN_STATES[state] ?? { label: state, variant: 'neutral' }
  return <Badge variant={shown.variant}>{shown.label}</Badge>
}

function RunTimes({ run }: { run: Overview['last_scan'] | Overview['last_agent_run'] }) {
  return (
    <>
      {run.created_at && <Fact label="Requested">{formatDateTime(run.created_at)}</Fact>}
      {run.finished_at && <Fact label="Finished">{formatDateTime(run.finished_at)}</Fact>}
    </>
  )
}

function LastScan({ scan }: { scan: Overview['last_scan'] }) {
  const { result } = scan
  return (
    <Card>
      <Heading title="Last scan" badge={<RunBadge state={scan.state} />} />
      {scan.state === 'idle' ? (
        <EmptyState title="No scan has run yet">
          The scheduler starts one every day, and looks for new jobs.
        </EmptyState>
      ) : (
        <Facts>
          {scan.detail && <Fact label="State">{scan.detail}</Fact>}
          <RunTimes run={scan} />
          {result && (
            <>
              <Fact label="New jobs">{formatNumber(result.inserted)}</Fact>
              <Fact label="Changed jobs">{formatNumber(result.changed)}</Fact>
              <Fact label="Job boards that failed">
                {formatNumber(result.sources_failed?.length ?? 0)}
              </Fact>
            </>
          )}
        </Facts>
      )}
    </Card>
  )
}

function LastAgentRun({ run }: { run: Overview['last_agent_run'] }) {
  const { result } = run
  return (
    <Card>
      <Heading title="Last agent run" badge={<RunBadge state={run.state} />} />
      {run.state === 'idle' ? (
        <EmptyState title="The agent has not run yet">
          It picks the best new jobs and drafts an application for each.
        </EmptyState>
      ) : (
        <Facts>
          {run.detail && <Fact label="State">{run.detail}</Fact>}
          <RunTimes run={run} />
          {result && (
            <Fact label="Applications started">{formatNumber(result.dispatched?.length ?? 0)}</Fact>
          )}
        </Facts>
      )}
    </Card>
  )
}

function Health({ ok, error, children }: { ok: boolean; error?: string | null; children: string }) {
  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-2">
      {error ?? children}
      <Badge variant={ok ? 'success' : 'destructive'}>{ok ? 'OK' : 'Problem'}</Badge>
    </span>
  )
}

function System({ overview: { queue, worker, scheduler } }: { overview: Overview }) {
  return (
    <Card>
      <Heading title="System" />
      <Facts>
        <Fact label="Queue">
          <Health ok={queue.ok} error={queue.error}>
            {`${queue.due ?? 0} waiting, ${queue.running ?? 0} running`}
          </Health>
        </Fact>
        {!!queue.lag_s && <Fact label="Longest wait">{formatDuration(queue.lag_s)}</Fact>}
        <Fact label="Worker">
          <Health ok={worker.ok} error={worker.error}>
            {worker.alive ? `${worker.alive} running` : 'Not running'}
          </Health>
        </Fact>
        <Fact label="Scheduler">
          <Health ok={scheduler.ok} error={scheduler.error}>
            {scheduler.leader ? 'Running' : 'Not running'}
          </Health>
        </Fact>
      </Facts>
    </Card>
  )
}

function TokenBudget({ budget }: { budget: Overview['token_budget'] }) {
  const limited = budget.budget !== null && budget.budget !== undefined
  return (
    <Card>
      <Heading
        title="LLM tokens today"
        badge={budget.exhausted && <Badge variant="warning">Used up</Badge>}
      />
      <Facts>
        <Fact label="Used">{formatNumber(budget.used_today ?? 0)}</Fact>
        <Fact label="Daily budget">
          {limited ? formatNumber(budget.budget ?? 0) : 'No limit'}
        </Fact>
        {!!budget.waiting_tasks && (
          <Fact label="Tasks waiting for tomorrow">{formatNumber(budget.waiting_tasks)}</Fact>
        )}
      </Facts>
      {budget.error && <p className="text-sm text-destructive">{budget.error}</p>}
    </Card>
  )
}
