/** One job: why it scored what it did, what it says, and a draft for it. */
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { bestJobQuery, jobQuery, useDraftApplication, type JobDetail } from '@/api/jobs'
import { trackerQuery } from '@/api/tracker'
import { Actions, Bar, Failure } from '@/components/panel'
import { formatScore, ScoreExplanation } from '@/components/score'
import { ARRIVED, BackLink, Sheet, SheetHeader, type Back } from '@/components/split'
import { ErrorState, LoadingState, NotFoundState } from '@/components/states'
import { Button, buttonVariants } from '@/components/ui/button'
import { tabPath } from '@/inbox/tabs'
import { formatDay } from '@/lib/format'
import { useDocumentTitle, useIsPhone } from '@/lib/hooks'
import { addPath, groupOf, TRACKER } from '@/tracker/jobs'
import { JOBS, readFilters, writeFilters } from './filters'
import { STATUS } from './status'

export function JobSheet() {
  const { id = '' } = useParams()
  if (!/^\d{1,9}$/.test(id)) return <NotFoundState />
  return <LoadedJob key={id} id={Number(id)} />
}

function LoadedJob({ id }: { id: number }) {
  const [params] = useSearchParams()
  const back: Back = { to: JOBS + writeFilters(readFilters(params)), label: 'Jobs' }
  const job = useQuery(jobQuery(id))
  if (job.data) return <OpenJob job={job.data} back={back} />
  if (job.isPending) {
    return (
      <div className="p-5 md:p-8">
        <LoadingState label="Loading the job" />
      </div>
    )
  }
  if (job.error.status === 404) return <NotFoundState />
  return (
    <div className="flex flex-col items-start gap-3 p-5 md:p-8">
      <BackLink {...back} />
      <ErrorState
        error={job.error}
        retrying={job.isFetching}
        onRetry={() => {
          void job.refetch()
        }}
      />
    </div>
  )
}

/** "First seen Dec 21, still open today." When the scan last found it: the
 * boards' own dates are not known. */
function seen({ first_seen_at, last_seen_at }: JobDetail): string {
  if (!first_seen_at || !last_seen_at) return ''
  const last = formatDay(last_seen_at)
  return ` First seen ${formatDay(first_seen_at)}, ${last === 'today' ? 'still open today' : `last seen ${last}`}.`
}

function OpenJob({ job, back }: { job: JobDetail; back: Back }) {
  const phone = useIsPhone()
  const where = [job.company_display, job.location].filter(Boolean).join(', ')
  useDocumentTitle(`${job.title}, ${job.company_display}`)
  return (
    <Sheet>
      <SheetHeader
        back={back}
        title={job.title}
        about={phone ? where : `${where}.${seen(job)}`}
        posting={job.apply_link}
        links={<TrackerLink job={job} />}
      />
      <div className="flex flex-col gap-8 px-5 py-6 md:px-8">
        {job.match_score == null ? (
          <p className="max-w-prose">
            <strong className="font-semibold">There is no current score for this job.</strong>{' '}
            {job.passed === false
              ? 'It asks for something that rules it out for your profile, such as many more years of experience.'
              : 'It has not been ranked for your profile as it is now.'}
          </p>
        ) : (
          <ScoreExplanation score={job.match_score} breakdown={job.score_breakdown} skills={job}>
            <Strict score={job.match_score} />
          </ScoreExplanation>
        )}
        <Description text={job.description} />
      </div>
      <DraftBar job={job} />
    </Sheet>
  )
}

/** One found here can be applied for without the agent. */
function TrackerLink({ job }: { job: JobDetail }) {
  const tracked = useQuery(trackerQuery).data?.find(({ job_id }) => job_id === job.id)
  const look = buttonVariants({ variant: 'link', size: 'inline' })
  if (tracked && groupOf(tracked)) {
    return (
      <Link to={`${TRACKER}/${job.id}`} className={look}>
        Open it in the tracker
      </Link>
    )
  }
  if (job.application_id != null) return null
  return (
    <Link to={addPath(job.id)} className={look}>
      Add it to the tracker
    </Link>
  )
}

function Strict({ score }: { score: number }) {
  const best = useQuery(bestJobQuery).data
  const top = best?.items[0]?.match_score
  if (top === undefined || best?.ranking.state !== 'current') return null
  return (
    <p className="text-muted-foreground">
      {score >= top
        ? 'Scoring is strict: this is your best match today.'
        : `Scoring is strict: your best match today is ${formatScore(top)}.`}
    </p>
  )
}

/** Somebody else wrote it, so it is only ever text: React escapes it, and
 * nothing in it is made a link or a heading. */
function Description({ text }: { text: string | null | undefined }) {
  const paragraphs = (text ?? '').split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== '')
  return (
    <section className="flex max-w-prose flex-col gap-3">
      <h3 className="text-lg leading-tight font-semibold">Job description</h3>
      {paragraphs.length === 0 && (
        <p className="text-muted-foreground">The posting had no description.</p>
      )}
      {paragraphs.map((paragraph, i) => (
        <p key={i} className="break-words whitespace-pre-line">
          {paragraph.trim()}
        </p>
      ))}
    </section>
  )
}

function DraftBar({ job }: { job: JobDetail }) {
  const navigate = useNavigate()
  const phone = useIsPhone()
  const draft = useDraftApplication(job.id)
  const { application_id, application_status } = job
  if (application_id != null) {
    const drafting = application_status === 'queued' || application_status === 'drafting'
    return (
      <Bar>
        <div role="status">
          <Actions
            hint={
              drafting
                ? 'It takes a few minutes, gets the same checks as any other, and waits in the inbox.'
                : 'This job has an application already.'
            }
          >
            {application_status && (
              <strong className="text-lg leading-tight font-semibold">
                {STATUS[application_status]}
              </strong>
            )}
            <Link
              to={tabPath(application_id, 'letter')}
              className={buttonVariants({ variant: 'outline' })}
            >
              Open the application
            </Link>
          </Actions>
        </div>
      </Bar>
    )
  }
  if (job.passed === false) return null
  if (!job.score_is_current) {
    return (
      <Bar>
        <Actions hint="A draft needs a score for your profile and this posting as they are now. Rank the jobs again first.">
          <Button disabled>Draft an application</Button>
        </Actions>
      </Bar>
    )
  }
  return (
    <Bar>
      {draft.isError && <Failure error={draft.error} />}
      <Actions
        {...(!phone && {
          hint: 'The agent did not pick this one. Your draft gets the same checks and waits in the inbox. Nothing is sent.',
        })}
      >
        <Button
          className="max-md:w-full"
          disabled={draft.isPending}
          onClick={() => {
            draft.run({
              onError: ({ applicationId }) => {
                // Started somewhere else in the meantime: here it is.
                if (applicationId !== undefined) {
                  void navigate(tabPath(applicationId, 'letter'), { state: ARRIVED })
                }
              },
            })
          }}
        >
          {draft.isPending ? 'Starting…' : 'Draft an application'}
        </Button>
      </Actions>
    </Bar>
  )
}
