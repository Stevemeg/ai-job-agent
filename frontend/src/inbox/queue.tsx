/** The list beside the sheet, or a page of its own on a smaller screen. */
import { cn } from 'cn'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { NavLink } from 'react-router'
import { useRetryDecision, useRetryDraft, type Application } from '@/api/applications'
import { PageTitle } from '@/components/page'
import { formatScore } from '@/components/score'
import { Button } from '@/components/ui/button'
import { formatAgo, formatDay } from '@/lib/format'
import { useIsDesk } from '@/lib/hooks'
import { explainError } from '@/lib/words'
import { companyOf } from './decision'
import { NothingWaiting } from './empty'
import { GROUPS, groupQueue, type Group, type Queue } from './groups'
import { stageOf } from './stage'
import { tabPath } from './tabs'

const ORDER: Group[] = ['waiting', 'ready', 'drafting', 'unfinished']

/** Which rows there are and where. A row's own text may change under the
 * pointer; the row may not move. */
const layoutOf = (queue: Queue): string =>
  JSON.stringify(ORDER.map((group) => queue[group].map(({ id }) => id)))

/** Whether the pointer or the keyboard is in the list. */
function useInUse(list: RefObject<HTMLElement | null>): boolean {
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    const element = list.current
    if (!element) return
    const listening = new AbortController()
    const on = <Type extends keyof HTMLElementEventMap>(
      type: Type,
      listener: (event: HTMLElementEventMap[Type]) => void,
    ) => {
      element.addEventListener(type, listener, { signal: listening.signal })
    }
    on('pointerenter', (event) => {
      // A finger has left when it is lifted, which not every browser says.
      setPointed(event.pointerType !== 'touch')
    })
    on('pointerleave', () => {
      setPointed(false)
    })
    // Only the keyboard's: a click also leaves the focus here, for good.
    on('focusin', ({ target }) => {
      setFocused(target instanceof Element && target.matches(':focus-visible'))
    })
    on('focusout', () => {
      setFocused(false)
    })
    return () => {
      listening.abort()
    }
  }, [list])
  return pointed || focused
}

/** The queue as it was, while someone is in it and the rows would move. */
function useSteadyQueue(applications: Application[] | undefined, busy: boolean) {
  const [shown, setShown] = useState(applications)
  /** What the user did here may move the rows. */
  const [letGo, setLetGo] = useState(false)
  const queue = groupQueue(shown ?? [])
  const moved =
    shown !== undefined && layoutOf(groupQueue(applications ?? [])) !== layoutOf(queue)
  if (applications !== shown && (!moved || !busy || letGo)) {
    setShown(applications)
    if (moved && letGo) setLetGo(false)
  }
  return {
    queue,
    changed: moved && busy && !letGo,
    letGo: () => {
      setLetGo(true)
    },
  }
}

interface QueueListProps {
  /** undefined: they are not there yet. */
  applications: Application[] | undefined
  /** What stands there until they are. */
  children: ReactNode
}

export function QueueList({ applications, children }: QueueListProps) {
  const desk = useIsDesk()
  const list = useRef<HTMLDivElement>(null)
  const { queue, changed, letGo } = useSteadyQueue(applications, useInUse(list))
  const groups = ORDER.filter((group) => queue[group].length > 0)
  const waiting = queue.waiting.length > 0
  return (
    <div
      ref={list}
      className="flex flex-col gap-6"
    >
      <div className="px-3">
        <PageTitle>{waiting ? GROUPS.waiting : 'Inbox'}</PageTitle>
      </div>
      <div role="status" className={cn(!changed && 'sr-only')}>
        {changed && (
          <div className="mx-3 flex flex-wrap items-center justify-between gap-x-3 rounded-md bg-muted px-3 py-1">
            The list has changed.
            <Button variant="link" size="inline" onClick={letGo}>
              Show it
            </Button>
          </div>
        )}
      </div>
      {!applications && <div className="px-3">{children}</div>}
      {applications && !waiting && !desk && (
        <div className="px-3">
          <NothingWaiting />
        </div>
      )}
      {groups.map((group) => (
        <section key={group} aria-label={GROUPS[group]} className="flex flex-col gap-1">
          {group !== 'waiting' && (
            <h2 className="px-3 text-lg leading-tight font-semibold">{GROUPS[group]}</h2>
          )}
          <ul className={cn(group === 'waiting' && '-mt-3 divide-y divide-border-strong')}>
            {queue[group].map((application) => (
              <li key={application.id} className="has-aria-[current=page]:border-transparent">
                {group === 'waiting' ? (
                  <WaitingRow application={application} />
                ) : group === 'unfinished' ? (
                  <UnfinishedRow application={application} onRetried={letGo} />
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
          </ul>
        </section>
      ))}
    </div>
  )
}

const ROW = 'rounded-md px-3 aria-[current=page]:bg-card hover:bg-accent'

function WaitingRow({ application }: { application: Application }) {
  const { id, title, location, match_score, open_points } = application
  return (
    <NavLink to={tabPath(id, 'letter')} className={cn(ROW, 'flex gap-3 py-3.5')}>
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

/** The other groups: the title and the company in one line, and what is up. */
function Row({ application, children }: { application: Application; children: ReactNode }) {
  return (
    <NavLink to={tabPath(application.id, 'letter')} className={cn(ROW, 'block py-1.5')}>
      <span className="block font-medium">
        {application.title}, {companyOf(application)}
      </span>
      <span className="block text-muted-foreground">{children}</span>
    </NavLink>
  )
}

function ReadyLine({ application }: { application: Application }) {
  const { last_decision } = application
  const day = last_decision ? ` ${formatDay(last_decision.decided_at)}` : ''
  return `Approved${day}, ${stageOf(application) === 'building' ? 'building the files' : 'files built'}`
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
  onRetried: () => void
}

function UnfinishedRow({ application, onRetried }: UnfinishedRowProps) {
  const drafted = stageOf(application) === 'halfway'
  const retryDraft = useRetryDraft(application.id)
  const retryDecision = useRetryDecision(application.id)
  const retry = drafted ? retryDecision : retryDraft
  return (
    <div className="pb-2">
      <Row application={application}>
        {explainError(application.error)} Finished steps are kept.
      </Row>
      <div className="mt-1 px-3">
        <Button
          variant="outline"
          size="sm"
          aria-label={`Try again: ${application.title}, ${companyOf(application)}`}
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
