/** One tracked job: what happened so far, and what happened next. */
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { useRef, useState, type ReactNode, type Ref } from 'react'
import { Link, useParams } from 'react-router'
import { trackerQuery, useLogEvent, type Outcome, type TrackedJob } from '@/api/tracker'
import { Bar, Failure } from '@/components/panel'
import { formatScore } from '@/components/score'
import {
  BackLink,
  Sheet,
  SheetHeader,
  useFocusOnArrival,
  type Back,
} from '@/components/split'
import { ErrorState, LoadingState, NotFoundState } from '@/components/states'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { tabPath } from '@/inbox/tabs'
import { JOBS } from '@/jobs/filters'
import { formatDay, formatDaysAgo, formatMoment } from '@/lib/format'
import { useDocumentTitle, useIsDesk } from '@/lib/hooks'
import {
  filesOf,
  followedUpAt,
  groupOf,
  nextSteps,
  say,
  timeOf,
  TRACKER,
  waitsInInbox,
} from './jobs'

const BACK: Back = { to: TRACKER, label: 'Tracker' }

export function TrackedJobSheet() {
  const { id = '' } = useParams()
  const desk = useIsDesk()
  const tracker = useQuery(trackerQuery)
  const job = tracker.data?.find(({ job_id }) => job_id === Number(id))
  if (job) return <OpenJob key={job.job_id} job={job} />
  if (tracker.data || !/^\d{1,9}$/.test(id)) return <NotFoundState />
  // On the desk the list beside it says what is wrong.
  return (
    <div className="flex flex-col items-start gap-3 p-5 md:p-8">
      <BackLink {...BACK} />
      {tracker.isPending && <LoadingState label="Loading the job" />}
      {tracker.isError && !desk && (
        <ErrorState
          error={tracker.error}
          retrying={tracker.isFetching}
          onRetry={() => {
            void tracker.refetch()
          }}
        />
      )}
    </div>
  )
}

function OpenJob({ job }: { job: TrackedJob }) {
  const title = useFocusOnArrival<HTMLHeadingElement>()
  const situation = useRef<HTMLParagraphElement>(null)
  const { company_display, location, match_score, posting_link } = job
  const where = [company_display, location].filter(Boolean).join(', ')
  useDocumentTitle(`${job.title}, ${company_display}`)
  return (
    <Sheet>
      <SheetHeader
        back={BACK}
        title={job.title}
        titleRef={title}
        about={match_score == null ? where : `${where}. Match score ${formatScore(match_score)}.`}
        posting={posting_link}
        links={<OtherPages job={job} />}
      />
      <div className="flex flex-col gap-6 px-5 py-6 md:px-8">
        <p
          ref={situation}
          tabIndex={-1}
          role="status"
          className="max-w-prose text-lg leading-normal"
        >
          <Situation job={job} />
        </p>
        <Timeline job={job} />
      </div>
      <NextStep
        job={job}
        onLogged={() => {
          // The button that was pressed may be gone.
          situation.current?.focus()
        }}
      />
    </Sheet>
  )
}

const LINK = buttonVariants({ variant: 'link', size: 'inline' })

function OtherPages({ job }: { job: TrackedJob }) {
  if (job.application_id != null) {
    return (
      <Link to={tabPath(job.application_id, 'letter')} className={LINK}>
        {job.applied_at != null && filesOf(job) !== undefined
          ? 'What you sent'
          : 'Open the application'}
      </Link>
    )
  }
  // A job added by hand is not on any board the agent reads.
  if (job.posting_link == null) return null
  return (
    <Link to={`${JOBS}/${job.job_id}`} className={LINK}>
      Open it in Jobs
    </Link>
  )
}

const GMAIL_DRAFTS = 'https://mail.google.com/mail/#drafts'

/** The email that was drafted when the reminder came. Never sent from here. */
function EmailDraft({ job }: { job: TrackedJob }) {
  switch (job.follow_up_draft?.status) {
    case 'done':
      return (
        <>
          {' '}
          There is a draft of one in your Gmail, which was not sent.{' '}
          <a href={GMAIL_DRAFTS} target="_blank" rel="noreferrer" className="text-link underline">
            Open your Gmail drafts
          </a>
        </>
      )
    case 'pending':
      return ' A draft of one is being put into your Gmail.'
    case 'failed':
      return ' Its draft could not be put into your Gmail, so write it yourself.'
    default:
      return ' There is no draft of one: the posting has no email address, or Gmail is not connected.'
  }
}

/** Where things stand, in a sentence or two. */
function Situation({ job }: { job: TrackedJob }): ReactNode {
  const strong = (text: string) => <strong className="font-semibold">{text}</strong>
  if (waitsInInbox(job)) {
    return <>{strong('Its draft is in the inbox.')} It is listed here once you decide about it.</>
  }
  const ago = job.applied_at == null ? '' : formatDaysAgo(job.applied_at)
  if (groupOf(job) === 'followUp') {
    return (
      <>
        {strong(`You applied ${ago}, and have not logged a reply.`)} A short, polite email is normal
        now.
        <EmailDraft job={job} />
      </>
    )
  }
  switch (job.status) {
    case 'applied': {
      const wrote = followedUpAt(job)
      const reminder = job.follow_up_at != null && Date.parse(job.follow_up_at) > Date.now()
      return (
        <>
          {strong(
            wrote === undefined
              ? `You applied ${ago}.`
              : `You applied ${ago}, and followed up ${formatDaysAgo(wrote)}.`,
          )}{' '}
          No reply is logged yet.
          {wrote === undefined && reminder && job.follow_up_at != null
            ? ` You get a reminder ${formatDay(job.follow_up_at)}.`
            : ''}
        </>
      )
    }
    case 'interview':
      return <>{strong('You got an interview.')} Say here what comes of it.</>
    case 'offer':
      return <>{strong('You got an offer.')} Congratulations.</>
    case 'approved':
      return job.application_status === 'approved' ? (
        <>{strong('You approved it.')} Your files are being built.</>
      ) : (
        <>
          {strong('Your files are ready.')} Apply on {job.company_display}’s page, then come back and
          say so.
        </>
      )
    case 'rejected':
      return <>{strong('They said no.')} The agent won’t draft for this job again.</>
    case 'dismiss':
      return <>{strong('You passed on it.')} The agent won’t draft for this job.</>
    case 'declined':
      return <>{strong('You declined the draft.')} The agent won’t draft for this job again.</>
    case 'expired':
      return (
        <>
          {strong('Nobody decided in time, so the draft expired.')} The agent won’t draft for this job
          again.
        </>
      )
    default:
      return <>{strong('You saved it.')} Nothing is applied for yet.</>
  }
}

interface EntryProps {
  what: string
  more?: string | undefined
  when: string | undefined
  newest: boolean
}

function Entry({ what, more, when, newest }: EntryProps) {
  return (
    <li className="group relative flex gap-4 pb-6 last:pb-0">
      {/* The line down to the next one. */}
      <span
        aria-hidden
        className="absolute top-6 bottom-0 left-1.25 w-0.5 bg-border-strong group-last:hidden"
      />
      <span
        aria-hidden
        className={cn(
          'mt-1.5 size-3 shrink-0 rounded-full border-2',
          newest ? 'border-foreground bg-foreground' : 'border-input',
        )}
      />
      <div className="min-w-0 max-w-prose">
        <p className="font-medium">{what}</p>
        {more !== undefined && (
          <p className="break-words whitespace-pre-line text-muted-foreground">{more}</p>
        )}
        {when !== undefined && <p className="text-sm text-muted-foreground">{when}</p>}
      </div>
    </li>
  )
}

function Timeline({ job }: { job: TrackedJob }) {
  const due = groupOf(job) === 'followUp'
  return (
    <ol aria-label="What happened, newest first">
      {due && (
        <Entry
          newest
          what="Time to follow up"
          when={job.follow_up_at == null ? undefined : formatMoment(job.follow_up_at, 'day')}
        />
      )}
      {job.history.map((event, i) => (
        <Entry
          key={event.id}
          newest={i === 0 && !due}
          {...say(event)}
          when={formatMoment(timeOf(event))}
        />
      ))}
    </ol>
  )
}

const MAX_NOTE = 2000

function NextStep({ job, onLogged }: { job: TrackedJob; onLogged: () => void }) {
  const log = useLogEvent()
  const [note, setNote] = useState('')
  const input = useRef<HTMLInputElement>(null)
  if (waitsInInbox(job)) return null
  const { steps, likely } = nextSteps(job)
  const happened = (outcome: Outcome) => {
    const files = outcome === 'applied' ? filesOf(job) : undefined
    const said = note.trim()
    log.run(
      {
        company: job.company,
        title: job.title,
        outcome,
        ...(said && { note: said }),
        ...(files !== undefined && { application: files }),
      },
      {
        onSuccess: () => {
          setNote('')
          onLogged()
        },
      },
    )
  }
  return (
    <Bar>
      {log.isError && <Failure error={log.error} />}
      <NoteField ref={input} value={note} onChange={setNote} />
      <div className="flex flex-wrap gap-3">
        {steps.map(({ outcome, label }, i) => {
          const sending = log.isPending && log.variables.outcome === outcome
          return (
            <Button
              key={outcome}
              variant={likely && i === 0 ? 'default' : 'outline'}
              className="max-md:flex-auto"
              disabled={log.isPending}
              onClick={() => {
                happened(outcome)
              }}
            >
              {sending ? 'Logging…' : label}
            </Button>
          )
        })}
      </div>
    </Bar>
  )
}

interface NoteFieldProps {
  value: string
  onChange: (note: string) => void
  ref: Ref<HTMLInputElement>
}

function NoteField({ value, onChange, ref }: NoteFieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <p>
        <Label htmlFor="note">What happened?</Label>{' '}
        <span id="note-hint" className="text-muted-foreground">
          A note is optional
        </span>
      </p>
      <Input
        id="note"
        ref={ref}
        aria-describedby="note-hint"
        maxLength={MAX_NOTE}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        className="max-w-form"
      />
    </div>
  )
}
