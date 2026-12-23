/** One application: its letter, its resume and why it matched, and the
 * decision about it. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { useEffect, useRef, useState } from 'react'
import { NavLink, useNavigate, useParams } from 'react-router'
import { applicationQuery, inboxQuery, useDecide, type ApplicationDetail } from '@/api/applications'
import { useNoWorker } from '@/api/worker'
import { Bar, Panel } from '@/components/panel'
import { formatScore, ScoreExplanation } from '@/components/score'
import {
  ARRIVED,
  BackLink,
  PostingLink,
  Sheet,
  SheetHeader,
  useFocusOnArrival,
  type Back,
} from '@/components/split'
import { ErrorState, LoadingState, NotFoundState } from '@/components/states'
import { Button } from '@/components/ui/button'
import { useDocumentTitle, useIsPhone } from '@/lib/hooks'
import { companyOf, DecisionBar, StagePanel } from './decision'
import { Letter, ResumeChanges } from './documents'
import { editsOf, setDraft, startDraft, useDraft } from './drafts'
import { Editor } from './editor'
import { groupQueue, nextWaiting } from './groups'
import { isWorking, stageOf } from './stage'
import { INBOX, tabFrom, tabPath, TABS, type Tab } from './tabs'

export function ApplicationSheet() {
  const { id = '', tab: param } = useParams()
  const tab = tabFrom(param)
  if (!/^\d{1,9}$/.test(id) || !tab) return <NotFoundState />
  // A new one for each application, so that nothing of the last one stays.
  return <LoadedSheet key={id} id={Number(id)} tab={tab} />
}

function LoadedSheet({ id, tab }: { id: number; tab: Tab }) {
  const application = useQuery(applicationQuery(id))
  if (application.data) return <OpenApplication latest={application.data} tab={tab} />
  if (application.isPending) {
    return (
      <div className="p-5 md:p-8">
        <LoadingState label="Loading the application" />
      </div>
    )
  }
  if (application.error.status === 404) return <NotFoundState />
  return (
    <div className="flex flex-col items-start gap-3 p-5 md:p-8">
      <BackLink {...BACK} />
      <ErrorState
        error={application.error}
        retrying={application.isFetching}
        onRetry={() => {
          void application.refetch()
        }}
      />
    </div>
  )
}

const BACK: Back = { to: INBOX, label: 'Inbox' }

function OpenApplication({ latest, tab }: { latest: ApplicationDetail; tab: Tab }) {
  const { id } = latest
  const navigate = useNavigate()
  const queries = useQueryClient()
  const phone = useIsPhone()
  const title = useFocusOnArrival<HTMLHeadingElement>()
  const panelTitle = useRef<HTMLHeadingElement>(null)
  const decide = useDecide(id)

  // What is on the page is what gets approved. So a version saved elsewhere
  // doesn't replace it by itself; only the one this page is waiting for does.
  const [shown, setShown] = useState(latest)
  const stage = stageOf(shown)
  const newer = latest.version !== shown.version && !isWorking(stage)
  if (latest !== shown && !newer) setShown(latest)

  // A text that was left open without a change is not an edit.
  const draft = useDraft(id)
  const [editing, setEditing] = useState(false)
  const open = draft && (editing || editsOf(draft)) ? draft : undefined

  const noWorker = useNoWorker(isWorking(stage), applicationQuery(id).queryKey)
  useDocumentTitle(`${shown.title}, ${companyOf(shown)}`)

  // After a decision the focus follows it: to what it led to, and after an
  // edit back to the title. Whatever else changes leaves it where it is.
  const following = useRef(false)
  useEffect(() => {
    if (!following.current) return
    if (panelTitle.current) panelTitle.current.focus()
    else if (document.activeElement === document.body) title.current?.focus()
    if (!isWorking(stage)) following.current = false
  }, [stage, shown.version, title])

  const approve = () => {
    following.current = true
    decide.run(
      { action: 'approve', version: shown.version },
      {
        onError: () => {
          following.current = false
        },
      },
    )
  }
  const decline = (reason: string) => {
    const queue = groupQueue(queries.getQueryData(inboxQuery.queryKey) ?? [])
    const next = nextWaiting(queue, id)
    decide.run(
      { action: 'decline', version: shown.version, ...(reason && { reason }) },
      {
        onSuccess: () => {
          void navigate(next ? tabPath(next.id, 'letter') : INBOX, { state: ARRIVED })
        },
      },
    )
  }

  const where = [companyOf(shown), shown.location].filter(Boolean).join(', ')
  const match = (
    <>
      <ScoreExplanation
        score={shown.match_score}
        breakdown={shown.match?.score_breakdown}
        skills={shown.match?.explanation}
      />
      {phone && shown.apply_link && (
        <p>
          <PostingLink href={shown.apply_link} look="link" />
        </p>
      )}
    </>
  )
  return (
    <Sheet>
      <SheetHeader
        back={BACK}
        title={shown.title}
        titleRef={title}
        about={phone ? where : `${where}. Match score ${formatScore(shown.match_score)}.`}
        posting={phone ? undefined : shown.apply_link}
      >
        <nav aria-label="Application" className="mt-2 md:mt-4">
          <ul className="flex flex-wrap gap-x-6">
            {TABS.map(({ tab: other, label, short }) => (
              <li key={other}>
                <NavLink
                  end
                  to={tabPath(id, other)}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex min-h-11 items-center border-b-3',
                      isActive
                        ? 'border-foreground font-semibold'
                        : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
                    )
                  }
                >
                  {phone ? short : label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
      </SheetHeader>
      {open ? (
        <Editor
          application={latest}
          draft={open}
          tab={tab}
          onClose={() => {
            following.current = true
            setEditing(false)
            setShown(latest)
            title.current?.focus()
          }}
        >
          {match}
        </Editor>
      ) : (
        <>
          <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
            {tab === 'letter' && <Letter application={shown} />}
            {tab === 'resume' && <ResumeChanges application={shown} />}
            {tab === 'match' && match}
          </div>
          {newer ? (
            <Bar>
              <Panel
                title="This draft has changed"
                actions={
                  <Button
                    onClick={() => {
                      decide.reset()
                      setShown(latest)
                      title.current?.focus()
                    }}
                  >
                    Show version {latest.version}
                  </Button>
                }
              >
                <p>
                  Version {latest.version} was saved in another tab.
                  {decide.isError && ' Nothing you did here was recorded.'}
                </p>
              </Panel>
            </Bar>
          ) : stage === 'deciding' ? (
            <DecisionBar
              application={shown}
              pending={decide.isPending}
              error={decide.error}
              onApprove={approve}
              onEdit={() => {
                decide.reset()
                setDraft(id, startDraft(shown))
                setEditing(true)
                if (tab === 'match') void navigate(tabPath(id, 'letter'))
              }}
              onDecline={decline}
            />
          ) : (
            <StagePanel
              application={shown}
              noWorker={noWorker}
              conflict={decide.error?.status === 409}
              titleRef={panelTitle}
            />
          )}
        </>
      )}
    </Sheet>
  )
}
