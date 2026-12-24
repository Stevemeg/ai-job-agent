/** The bar while an application waits, and the panels after each step. */
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { Link } from 'react-router'
import {
  fileUrl,
  useMarkApplied,
  useRetryDecision,
  useRetryDraft,
  type ApplicationDetail,
} from '@/api/applications'
import type { ApiError } from '@/api/errors'
import { Actions, Bar, Failure, Panel } from '@/components/panel'
import { PostingLink } from '@/components/split'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { JOBS } from '@/jobs/filters'
import { formatDay } from '@/lib/format'
import { useIsPhone } from '@/lib/hooks'
import { capitalize, explainError } from '@/lib/words'
import { currentDecision } from './groups'
import { stageOf } from './stage'

export const companyOf = (application: { company: string; company_display?: string | null }) =>
  application.company_display ?? application.company

interface DecisionBarProps {
  application: ApplicationDetail
  pending: boolean
  error: ApiError | null
  onApprove: () => void
  onEdit: () => void
  onDecline: (reason: string) => void
}

export function DecisionBar(props: DecisionBarProps) {
  const { application, pending, error, onApprove, onEdit, onDecline } = props
  const phone = useIsPhone()
  const [declining, setDeclining] = useState(false)
  // Cancel gives the focus back to the button that opened the question.
  const decline = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (asked.current && !declining) decline.current?.focus()
    asked.current = declining
  }, [declining])
  const open = application.open_points
  return (
    <Bar>
      {application.error && !error && (
        <p role="status" className="max-w-prose">
          <strong className="font-semibold">Your last decision was not carried out.</strong> Nothing
          was built or changed, so decide again.
        </p>
      )}
      {error && error.status !== 409 && <Failure error={error} />}
      {declining ? (
        <DeclineForm
          pending={pending}
          onDecline={onDecline}
          onCancel={() => {
            setDeclining(false)
          }}
        />
      ) : (
        <Actions
          hint={
            phone
              ? 'Nothing is sent. You apply yourself.'
              : 'Approving builds your files. Nothing is sent: you apply on the company’s own page.'
          }
        >
          <Button className="max-md:w-full" disabled={pending} onClick={onApprove}>
            {pending
              ? 'Approving…'
              : open === 0
                ? 'Approve'
                : `Approve with ${open} open ${open === 1 ? 'point' : 'points'}`}
          </Button>
          <Button variant="outline" className="max-md:flex-1" disabled={pending} onClick={onEdit}>
            Edit
          </Button>
          <Button
            ref={decline}
            variant="danger"
            className="max-md:flex-1"
            disabled={pending}
            onClick={() => {
              setDeclining(true)
            }}
          >
            Decline
          </Button>
        </Actions>
      )}
    </Bar>
  )
}

const MAX_REASON = 2000

interface DeclineFormProps {
  pending: boolean
  onDecline: (reason: string) => void
  onCancel: () => void
}

function DeclineForm({ pending, onDecline, onCancel }: DeclineFormProps) {
  const [reason, setReason] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        onDecline(reason.trim())
      }}
    >
      <div className="max-w-prose">
        <label htmlFor="reason" className="text-lg leading-tight font-semibold">
          Why not this one?
        </label>
        <p id="reason-hint" className="mt-1">
          The agent learns from what you decline. A reason is kept with your decision, and is
          optional. Nothing is sent to the company.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Input
          id="reason"
          ref={input}
          aria-describedby="reason-hint"
          placeholder="For example: too senior"
          maxLength={MAX_REASON}
          value={reason}
          onChange={(event) => {
            setReason(event.target.value)
          }}
          className="min-w-0 flex-1 basis-60"
        />
        <Button type="submit" variant="outline" disabled={pending}>
          {pending ? 'Declining…' : 'Decline'}
        </Button>
        <Button variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

interface StagePanelProps {
  application: ApplicationDetail
  /** There is work to do, and nobody to do it. */
  noWorker: boolean
  /** The user decided something here, and it had been decided elsewhere. */
  conflict: boolean
  titleRef: Ref<HTMLHeadingElement>
}

const NO_WORKER =
  'No worker is running, so this waits until one starts. Your decision is kept, and it then goes on by itself.'

/** What the decision's failure left undone. */
function halfway(application: ApplicationDetail): string {
  switch (currentDecision(application)?.decision) {
    case 'edit':
      return 'Your changes are saved, but the files were not made'
    case 'decline':
      return 'The decline was not finished'
    case 'approve':
      return application.status === 'ready_to_apply'
        ? 'Approved, but the email draft was not made'
        : 'Approved, but the files were not built'
    default:
      return 'This was not finished'
  }
}

/** Everything but "deciding", which has the DecisionBar. */
export function StagePanel({ application, noWorker, conflict, titleRef }: StagePanelProps) {
  const stage = stageOf(application)
  const working = (title: string, text: string) => (
    <Panel ref={titleRef} title={title}>
      <p>{noWorker ? NO_WORKER : text}</p>
    </Panel>
  )
  const panels: Record<Exclude<typeof stage, 'deciding'>, () => ReactNode> = {
    drafting: () =>
      working(
        'Being drafted',
        'The agent is writing the letter and checking every claim. This takes a few minutes, and it appears here by itself.',
      ),
    saving: () =>
      working(
        'Checking your changes',
        'The text is checked again, and the files are made again. This takes a few seconds.',
      ),
    building: () =>
      working('Building your files', 'This takes a few seconds. You can leave this page.'),
    failed: () => <FailedDraft application={application} titleRef={titleRef} />,
    halfway: () => <Halfway application={application} titleRef={titleRef} />,
    ready: () => <Ready application={application} titleRef={titleRef} />,
    applied: () => <Ready application={application} titleRef={titleRef} />,
    declined: () => {
      const reason = application.approvals?.find((it) => it.decision === 'decline')?.reason
      return (
        <Panel ref={titleRef} title="You declined this one">
          <p>{reason ? `Your reason: ${reason}` : 'You gave no reason.'}</p>
        </Panel>
      )
    },
    expired: () => {
      const reason = application.approvals?.find((it) => it.decision === 'expire')?.reason
      return (
        <Panel
          ref={titleRef}
          title="This draft expired"
          actions={
            <Link
              to={`${JOBS}/${application.job_id}`}
              className={buttonVariants({ variant: 'outline' })}
            >
              Open the job
            </Link>
          }
        >
          <p>It was closed because nobody decided about it. {reason}</p>
        </Panel>
      )
    },
  }
  if (stage === 'deciding') return null
  return (
    <Bar>
      {conflict && (
        <p role="alert" className="max-w-prose rounded-md bg-muted px-4 py-3">
          <strong className="font-semibold">This was decided in another tab.</strong> Nothing you did
          here was recorded.
        </p>
      )}
      {panels[stage]()}
    </Bar>
  )
}

interface PanelOfProps {
  application: ApplicationDetail
  titleRef: Ref<HTMLHeadingElement>
}

function FailedDraft({ application, titleRef }: PanelOfProps) {
  const retry = useRetryDraft(application.id)
  return (
    <>
      <Panel
        ref={titleRef}
        title="This draft did not finish"
        actions={
          <Button
            disabled={retry.isPending}
            onClick={() => {
              retry.run(undefined)
            }}
          >
            {retry.isPending ? 'Trying again…' : 'Try again'}
          </Button>
        }
      >
        <p>{explainError(application.error)} Finished steps are kept.</p>
      </Panel>
      {retry.isError && retry.error.status !== 409 && <Failure error={retry.error} />}
    </>
  )
}

function Halfway({ application, titleRef }: PanelOfProps) {
  const retry = useRetryDecision(application.id)
  const ready = application.status === 'ready_to_apply'
  return (
    <>
      <Panel
        ref={titleRef}
        title={halfway(application)}
        actions={
          <Button
            disabled={retry.isPending}
            onClick={() => {
              retry.run(undefined)
            }}
          >
            {retry.isPending ? 'Trying again…' : 'Try again'}
          </Button>
        }
      >
        <p>
          {explainError(application.error)} Trying again continues where it stopped, and nothing is
          done twice.
          {ready && ' Your files are ready all the same.'}
        </p>
      </Panel>
      {retry.isError && retry.error.status !== 409 && <Failure error={retry.error} />}
      {ready && <Files application={application} main="outline" />}
    </>
  )
}

const FILES = [
  { kind: 'resume_docx', label: 'Resume, .docx' },
  { kind: 'cover_letter_docx', label: 'Cover letter, .docx' },
]

/** The posting, both files, and "I have applied" until it was said. */
function Files({ application, main }: { application: ApplicationDetail; main: 'default' | 'outline' }) {
  const applied = useMarkApplied(application.id)
  return (
    <>
      <Actions>
        {application.apply_link && <PostingLink href={application.apply_link} look={main} />}
        {FILES.map(({ kind, label }) => {
          const url = fileUrl(application, kind)
          return (
            url && (
              <a key={kind} href={url} download className={buttonVariants({ variant: 'outline' })}>
                {label}
              </a>
            )
          )
        })}
        {!application.applied_at && (
          <Button
            variant="outline"
            disabled={applied.isPending}
            onClick={() => {
              applied.run(undefined)
            }}
          >
            I have applied
          </Button>
        )}
      </Actions>
      {applied.isError && <Failure error={applied.error} />}
    </>
  )
}

function Ready({ application, titleRef }: PanelOfProps) {
  const { applied_at, follow_up_days, follow_up_due, status } = application
  const days = `${follow_up_days} ${follow_up_days === 1 ? 'day' : 'days'}`
  return (
    <>
      <Panel
        ref={titleRef}
        title={applied_at ? `You applied ${formatDay(applied_at)}` : 'Ready to apply'}
      >
        {applied_at ? (
          <p>
            {follow_up_due
              ? `${capitalize(days)} without a reply: this is a good time to ask.`
              : `You get a reminder after ${days} without a reply.`}
          </p>
        ) : (
          <p>
            Download both files, apply on {companyOf(application)}’s page, then come back and say so.
            You get a reminder after {days} without a reply.
            {status === 'email_drafted' &&
              ' There is also an email with both files in your Gmail drafts. It was not sent.'}
          </p>
        )}
      </Panel>
      <Files application={application} main="default" />
    </>
  )
}
