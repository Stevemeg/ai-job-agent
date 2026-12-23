/** What runs, what waits, and how much is left for today. */
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Overview } from '@/api/queries'
import { INBOX } from '@/inbox/tabs'
import { JOBS } from '@/jobs/filters'
import {
  formatDateTime,
  formatDayTime,
  formatDuration,
  formatMoment,
  formatNumber,
} from '@/lib/format'

interface FactProps {
  label: string
  value: string
  /** A bar or a line below it. */
  children?: ReactNode
}

function Fact({ label, value, children }: FactProps) {
  return (
    <div className="flex flex-col gap-1.5 py-3.5">
      <div className="flex justify-between gap-4">
        <dt>{label}</dt>
        <dd className="text-right font-semibold break-words">{value}</dd>
      </div>
      {children}
    </div>
  )
}

const Note = ({ children }: { children: ReactNode }) => (
  <dd className="text-sm break-words text-muted-foreground">{children}</dd>
)

const LINK = 'font-semibold text-link underline hover:text-link-hover'

export function RightNow({ overview }: { overview: Overview }) {
  const { worker, scheduler, queue, ranking, token_budget } = overview
  return (
    <section aria-labelledby="right-now">
      <h2 id="right-now" className="text-lg leading-tight font-semibold">
        Right now
      </h2>
      <dl className="mt-3 divide-y border-y">
        <Worker worker={worker} />
        <NextReading scheduler={scheduler} />
        <Waiting queue={queue} />
        <Ranking ranking={ranking} />
        <Tokens budget={token_budget} />
      </dl>
    </section>
  )
}

/** The API could not find out. */
const unknown = (label: string, error: string) => (
  <Fact label={label} value="Unknown">
    <Note>{error}</Note>
  </Fact>
)

function Worker({ worker: { ok, error, alive } }: { worker: Overview['worker'] }) {
  if (error) return unknown('Worker', error)
  if (!ok) {
    return (
      <Fact label="Worker" value="Not running">
        <Note>Drafts and decisions wait until a worker starts.</Note>
      </Fact>
    )
  }
  return <Fact label="Worker" value={(alive ?? 1) > 1 ? `${alive} running` : 'Running'} />
}

function NextReading({ scheduler }: { scheduler: Overview['scheduler'] }) {
  const { ok, error, next_scan_at } = scheduler
  if (error) return unknown('Next reading', error)
  if (!ok) {
    return (
      <Fact label="Next reading" value="Not planned">
        <Note>
          The scheduler is not running. Until it starts, job boards are only read when you ask for it.
        </Note>
      </Fact>
    )
  }
  return (
    <Fact label="Next reading" value={next_scan_at ? formatMoment(next_scan_at) : 'Not known yet'} />
  )
}

function Waiting({ queue: { ok, error, due, running, lag_s } }: { queue: Overview['queue'] }) {
  if (error) return unknown('Waiting to be done', error)
  const now = running ? `, ${formatNumber(running)} being done` : ''
  return (
    <Fact label="Waiting to be done" value={`${due ? formatNumber(due) : 'Nothing'}${now}`}>
      {!!due && !!lag_s && (
        <Note>
          The longest wait is {formatDuration(lag_s)}
          {ok ? '' : ', which is longer than it should be'}.
        </Note>
      )}
    </Fact>
  )
}

const RANKINGS = { current: 'Up to date', outdated: 'Outdated', none: 'None yet' }

function Ranking({ ranking: { state, ranked_at } }: { ranking: Overview['ranking'] }) {
  return (
    <Fact label="Job ranking" value={RANKINGS[state]}>
      <Note>
        {state === 'none' ? 'Jobs are listed once they are ranked for your profile.' : ''}
        {state === 'outdated' ? 'Your profile changed after it. ' : ''}
        {ranked_at ? `Ranked ${formatDateTime(ranked_at)}.` : ''}
        {state !== 'current' && (
          <>
            {' '}
            <Link to={JOBS} className={LINK}>
              Go to the jobs
            </Link>
          </>
        )}
      </Note>
    </Fact>
  )
}

const isMidnight = (time: Date) => time.getHours() === 0 && time.getMinutes() === 0

function Tokens({ budget }: { budget: Overview['token_budget'] }) {
  const { error, used_today, budget: limit, exhausted, waiting_tasks, resets_at } = budget
  const label = 'Language model today'
  if (error) return unknown(label, error)
  const used = used_today ?? 0
  if (limit == null) {
    return (
      <Fact label={label} value={formatNumber(used)}>
        <Note>Tokens. There is no daily limit.</Note>
      </Fact>
    )
  }
  // The server's midnight, which may be another time here.
  const again =
    !resets_at || isMidnight(new Date(resets_at)) ? 'at midnight' : formatDayTime(resets_at)
  return (
    <Fact label={label} value={`${formatNumber(used)} of ${formatNumber(limit)}`}>
      <dd aria-hidden>
        <svg width="100%" height="10" className="block">
          <rect width="100%" height="10" rx="2" className="fill-track" />
          <rect
            width={`${limit > 0 ? Math.min(100, (used / limit) * 100).toFixed(2) : 100}%`}
            height="10"
            rx="2"
            className="fill-primary"
          />
        </svg>
      </dd>
      <Note>
        Tokens. {exhausted && <strong className="font-semibold text-foreground">Used up. </strong>}
        Starts again {again}; until then, drafts over the limit wait.
        {!!waiting_tasks && ` ${formatNumber(waiting_tasks)} waiting for that now.`}
      </Note>
    </Fact>
  )
}

type Status = keyof Overview['applications']

const STATUSES: Record<Status, string> = {
  queued: 'Waiting to be drafted',
  drafting: 'Being drafted',
  awaiting_approval: 'Waiting for a decision',
  approved: 'Approved, building the files',
  ready_to_apply: 'Ready to apply',
  email_drafted: 'Email drafted in Gmail',
  declined: 'Declined',
  expired: 'Expired',
  failed: 'Did not finish',
}

export function AllApplications({ overview }: { overview: Overview }) {
  const { applications, waiting_for_you: waiting } = overview
  const total = Object.values(applications).reduce((sum, count) => sum + count, 0)
  return (
    <section aria-labelledby="applications" className="flex max-w-form flex-col gap-2">
      <div>
        <h2 id="applications" className="text-lg leading-tight font-semibold">
          {total === 0
            ? 'No applications yet'
            : `${formatNumber(total)} ${total === 1 ? 'application' : 'applications'} so far`}
        </h2>
        {waiting > 0 && (
          <p>
            {formatNumber(waiting)} waiting for you{' '}
            <Link to={INBOX} className={LINK}>
              Open the inbox
            </Link>
          </p>
        )}
      </div>
      {total > 0 && (
        <dl>
          {Object.entries(STATUSES).map(([status, label]) => (
            <div key={status} className="flex justify-between gap-4 py-0.5">
              <dt>{label}</dt>
              <dd className="tabular-nums">{formatNumber(applications[status] ?? 0)}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}
