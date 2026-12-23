/** The tracked jobs, by where they are. */
import { cn } from 'cn'
import { useRef, type ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import type { TrackedJob } from '@/api/tracker'
import { PageTitle } from '@/components/page'
import { LIST, LIST_ITEM, LIST_ROW, ListChanged } from '@/components/split'
import { Button, buttonVariants } from '@/components/ui/button'
import { INBOX } from '@/inbox/tabs'
import { formatDay } from '@/lib/format'
import { useIsDesk, useIsPhone } from '@/lib/hooks'
import { useInUse, useSteady } from '@/lib/steady'
import { capitalize } from '@/lib/words'
import {
  ADD,
  GROUPS,
  groupOf,
  groupTracked,
  OPEN_GROUPS,
  sinceWhen,
  summaryOf,
  TRACKER,
  type Group,
} from './jobs'

/** Which rows there are and where: a row may not move under the pointer. */
function layoutOf(jobs: TrackedJob[]): string {
  return JSON.stringify(
    Object.values(groupTracked(jobs)).map((group) => group.map(({ job_id }) => job_id)),
  )
}

interface TrackerListProps {
  /** undefined: they are not there yet. */
  jobs: TrackedJob[] | undefined
  showClosed: boolean
  onShowClosed: (show: boolean) => void
  /** What stands there until they are. */
  children: ReactNode
}

export function TrackerList({ jobs, showClosed, onShowClosed, children }: TrackerListProps) {
  const phone = useIsPhone()
  const desk = useIsDesk()
  const list = useRef<HTMLDivElement>(null)
  const { shown, changed, letGo } = useSteady(jobs, layoutOf, useInUse(list))
  const groups = groupTracked(shown ?? [])
  const closed = groups.closed.length
  const empty = shown !== undefined && !shown.some(groupOf)
  const add = shown && (
    <Link to={ADD} className={cn('self-start', buttonVariants({ variant: 'outline' }))}>
      Add a job yourself
    </Link>
  )
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 px-3">
        <div>
          <PageTitle>Tracker</PageTitle>
          {shown && <p className="mt-0.5 text-muted-foreground">{summaryOf(shown)}</p>}
        </div>
        {!phone && add}
      </div>
      {!shown && <div className="px-3">{children}</div>}
      {empty && !desk && (
        <div className="px-3">
          <HowJobsGetHere />
        </div>
      )}
      <div ref={list} className="flex flex-col gap-6 empty:hidden">
        {changed && <ListChanged changed onShow={letGo} />}
        {OPEN_GROUPS.map((group) => (
          <GroupOfJobs key={group} group={group} jobs={groups[group]} />
        ))}
        {closed > 0 && (
          <div className="px-3">
            <Button
              variant="outline"
              aria-expanded={showClosed}
              onClick={() => {
                onShowClosed(!showClosed)
              }}
            >
              {showClosed ? 'Hide the closed ones' : `Show ${closed} closed`}
            </Button>
          </div>
        )}
        {showClosed && <GroupOfJobs group="closed" jobs={groups.closed} />}
      </div>
      {phone && add && <div className="px-3">{add}</div>}
    </div>
  )
}

function GroupOfJobs({ group, jobs }: { group: Group; jobs: TrackedJob[] }) {
  if (jobs.length === 0) return null
  return (
    <section aria-label={GROUPS[group]} className="flex flex-col gap-1">
      <h2 className="px-3 text-lg leading-tight font-semibold">{GROUPS[group]}</h2>
      <ul className={LIST}>
        {jobs.map((job) => (
          <li key={job.job_id} className={LIST_ITEM}>
            <Row job={job} />
          </li>
        ))}
      </ul>
    </section>
  )
}

const CLOSED: Record<string, string> = {
  rejected: 'They said no',
  dismiss: 'Passed on',
  declined: 'Declined',
  expired: 'Expired',
}

/** "Applied Dec 15", "Expired Dec 12", or only the day where the group says it. */
function lastStep(job: TrackedJob): string {
  const day = formatDay(sinceWhen(job))
  const before = CLOSED[job.status] ?? (job.status === 'applied' && 'Applied')
  return before ? `${before} ${day}` : capitalize(day)
}

function Row({ job }: { job: TrackedJob }) {
  return (
    <NavLink to={`${TRACKER}/${job.job_id}`} className={cn(LIST_ROW, 'block py-3')}>
      <span className="block font-semibold">{job.title}</span>
      <span className="flex justify-between gap-3 text-muted-foreground">
        <span className="min-w-0">
          {[job.company_display, job.location].filter(Boolean).join(', ')}
        </span>
        <span className="whitespace-nowrap">{lastStep(job)}</span>
      </span>
    </NavLink>
  )
}

export function HowJobsGetHere() {
  return (
    <div className="max-w-prose">
      <h2 className="text-lg leading-tight font-semibold">Nothing is tracked yet</h2>
      <p className="mt-1">
        A job is listed here once you approve its draft or say that you applied. You can also add one
        that you found yourself.
      </p>
      <Link to={INBOX} className={cn('mt-4', buttonVariants({ variant: 'outline' }))}>
        Go to the inbox
      </Link>
    </div>
  )
}
