/** The list beside the sheet, or a page of its own on a smaller screen. */
import { cn } from 'cn'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { NavLink } from 'react-router'
import {
  useRetryDecision,
  useRetryDraft,
  type Application,
  type FailedDecision,
} from '@/api/applications'
import { PageTitle } from '@/components/page'
import { formatScore } from '@/components/score'
import { LIST, LIST_ITEM, LIST_ROW, ListChanged } from '@/components/split'
import { Button } from '@/components/ui/button'
import { formatAgo, formatDay, formatDaysAgo } from '@/lib/format'
import { useIsDesk } from '@/lib/hooks'
import { useInUse, useSteady } from '@/lib/steady'
import { explainError } from '@/lib/words'
import { TRACKER } from '@/tracker/jobs'
import { companyOf } from './decision'
import { NothingWaiting } from './empty'
import { GROUPS, groupQueue, stoppedOnly, type Group } from './groups'
import { stageOf } from './stage'
import { tabPath } from './tabs'

const ORDER: Group[] = ['waiting', 'ready', 'followUp', 'drafting', 'unfinished']

export interface Inbox {
  applications: Application[]
  followUps: Application[]
  failed: FailedDecision[]
}

/** Which rows there are and where. A row's own text may change under the
 * pointer; the row may not move. */
function layoutOf({ applications, followUps, failed }: Inbox): string {
  const queue = groupQueue(applications, followUps)
  return JSON.stringify([
    ...ORDER.map((group) => queue[group].map(({ id }) => id)),
    stoppedOnly(failed, applications).map(({ approval_id }) => approval_id),
  ])
}

interface QueueListProps {
  /** undefined: it is not there yet. */
  inbox: Inbox | undefined
  /** What stands there until it is. */
  children: ReactNode
}

export function QueueList({ inbox, children }: QueueListProps) {
  const desk = useIsDesk()
  const list = useRef<HTMLDivElement>(null)
  const { shown, changed, letGo } = useSteady(inbox, layoutOf, useInUse(list))
  const { applications = [], followUps, failed = [] } = shown ?? {}
  const queue = groupQueue(applications, followUps)
  const stopped = stoppedOnly(failed, applications)
  const groups = ORDER.filter(
    (group) => queue[group].length > 0 || (group === 'unfinished' && stopped.length > 0),
  )
  const waiting = queue.waiting.length > 0
  return (
    <div ref={list} className="flex flex-col gap-6">
      <div className="px-3">
        <PageTitle>{waiting ? GROUPS.waiting : 'Inbox'}</PageTitle>
      </div>
      <ListChanged changed={changed} onShow={letGo} />
      {!inbox && <div className="px-3">{children}</div>}
      {inbox && !waiting && !desk && (
        <div className="px-3">
          <NothingWaiting />
        </div>
      )}
      {groups.map((group) => (
        <section key={group} aria-label={GROUPS[group]} className="flex flex-col gap-1">
          {group !== 'waiting' && (
            <h2 className="px-3 text-lg leading-tight font-semibold">{GROUPS[group]}</h2>
          )}
          <ul className={cn(group === 'waiting' && ['-mt-3', LIST])}>
            {queue[group].map((application) => (
              <li key={application.id} className={LIST_ITEM}>
                {group === 'waiting' ? (
                  <WaitingRow application={application} />
                ) : group === 'unfinished' ? (
                  <UnfinishedRow
                    application={application}
                    failed={failed.find((it) => it.application_id === application.id)}
                    onRetried={letGo}
                  />
                ) : group === 'followUp' ? (
                  <Row application={application} to={`${TRACKER}/${application.job_id}`}>
                    <FollowUpLine application={application} />
                  </Row>
                ) : (
                  <Row application={application}>
                    {group === 'ready' ? (
                      <ReadyLine application={application} />
                    ) : (
                      <DraftingLine application={application} />
                    )}
                  </Row>
                )}
              </li>
            ))}
            {group === 'unfinished' &&
              stopped.map((it) => (
                <li key={it.approval_id} className={LIST_ITEM}>
                  <StoppedRow failed={it} onRetried={letGo} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function WaitingRow({ application }: { application: Application }) {
  const { id, title, location, match_score, open_points } = application
  return (
    <NavLink to={tabPath(id, 'letter')} className={cn(LIST_ROW, 'flex gap-3 py-3.5')}>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        <span className="block text-muted-foreground">
          {[companyOf(application), location].filter(Boolean).join(', ')}
        </span>
      </span>
      <span className="flex flex-col items-end font-semibold whitespace-nowrap">
        <span className="tabular-nums">
          <span className="sr-only">Match score </span>
          {formatScore(match_score)}
        </span>
        {open_points > 0 ? (
          <span className="text-destructive">{open_points} to check</span>
        ) : (
          <span className="text-success">All checked</span>
        )}
      </span>
    </NavLink>
  )
}

interface RowProps {
  application: Application
  /** Where the next step is. */
  to?: string
  children: ReactNode
}

/** The other groups: the title and the company in one line, and what is up. */
function Row({ application, to = tabPath(application.id, 'letter'), children }: RowProps) {
  return (
    <TextRow to={to} name={`${application.title}, ${companyOf(application)}`}>
      {children}
    </TextRow>
  )
}

function TextRow({ to, name, children }: { to: string; name: string; children: ReactNode }) {
  return (
    <NavLink to={to} className={cn(LIST_ROW, 'block py-1.5')}>
      <span className="block font-medium">{name}</span>
      <span className="block break-words text-muted-foreground">{children}</span>
    </NavLink>
  )
}

function ReadyLine({ application }: { application: Application }) {
  const { last_decision } = application
  const day = last_decision ? ` ${formatDay(last_decision.decided_at)}` : ''
  return `Approved${day}, ${stageOf(application) === 'building' ? 'building the files' : 'files built'}`
}

function FollowUpLine({ application: { applied_at } }: { application: Application }) {
  return applied_at ? `Applied ${formatDaysAgo(applied_at)}, no reply logged` : 'No reply logged'
}

const MINUTE_MS = 60_000

function DraftingLine({ application }: { application: Application }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, MINUTE_MS)
    return () => {
      clearInterval(timer)
    }
  }, [])
  if (stageOf(application) === 'saving') return 'Checking your changes'
  // The clock may have gone on since the last tick.
  return `Started ${formatAgo(application.created_at, Math.max(now, Date.parse(application.created_at)))}`
}

interface UnfinishedRowProps {
  application: Application
  /** The decision that stopped halfway, if that is what did not finish. */
  failed: FailedDecision | undefined
  onRetried: () => void
}

function UnfinishedRow({ application, failed, onRetried }: UnfinishedRowProps) {
  const retryDraft = useRetryDraft(application.id)
  const retryDecision = useRetryDecision(application.id)
  const decided = stageOf(application) === 'halfway'
  return (
    <Unfinished
      id={application.id}
      name={`${application.title}, ${companyOf(application)}`}
      retry={decided ? retryDecision : retryDraft}
      onRetried={onRetried}
    >
      {decided && failed ? <Halfway failed={failed} /> : explainError(application.error)} Finished
      steps are kept.
    </Unfinished>
  )
}

function StoppedRow({ failed, onRetried }: { failed: FailedDecision; onRetried: () => void }) {
  return (
    <Unfinished
      id={failed.application_id}
      name={`${failed.title}, ${failed.company}`}
      retry={useRetryDecision(failed.application_id)}
      onRetried={onRetried}
    >
      <Halfway failed={failed} />
    </Unfinished>
  )
}

const DECISIONS: Record<string, string> = {
  approve: 'Approving it',
  decline: 'Declining it',
  edit: 'Saving your changes',
  expire: 'Letting it expire',
}

function Halfway({ failed: { decision, error } }: { failed: FailedDecision }) {
  return `${DECISIONS[decision] ?? 'Your decision'} did not finish. ${explainError(error)}`
}

interface UnfinishedProps {
  id: number
  name: string
  retry: ReturnType<typeof useRetryDecision | typeof useRetryDraft>
  onRetried: () => void
  children: ReactNode
}

function Unfinished({ id, name, retry, onRetried, children }: UnfinishedProps) {
  return (
    <div className="pb-2">
      <TextRow to={tabPath(id, 'letter')} name={name}>
        {children}
      </TextRow>
      <div className="mt-1 px-3">
        <Button
          variant="outline"
          size="sm"
          aria-label={`Try again: ${name}`}
          disabled={retry.isPending}
          onClick={() => {
            retry.run(undefined, { onSuccess: onRetried })
          }}
        >
          Try again
        </Button>
        {retry.isError && <p className="mt-2 text-destructive">{retry.error.detail}</p>}
      </div>
    </div>
  )
}
