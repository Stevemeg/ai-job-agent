/** What the agent did last: the drafting run as a sum, and the job boards. */
import { cn } from 'cn'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { AgentRun, Scan, Work } from '@/api/agent'
import { Button, buttonVariants } from '@/components/ui/button'
import { INBOX } from '@/inbox/tabs'
import { formatDayTime, formatNumber } from '@/lib/format'
import { explainError } from '@/lib/words'
import { sumOf, type SumLine } from './sum'
import { MEMORY } from './tabs'
import { explainBoard, troubleOf } from './words'

export const headingOf = (work: Work): string => `last-${work}`

interface SectionProps {
  work: Work
  title: string
  about?: string | undefined
  children?: ReactNode
}

function Section({ work, title, about, children }: SectionProps) {
  return (
    <section aria-labelledby={headingOf(work)} className="flex flex-col gap-2">
      <div>
        <h2 id={headingOf(work)} tabIndex={-1} className="text-lg leading-tight font-semibold">
          {title}
        </h2>
        {about !== undefined && <p className="text-muted-foreground">{about}</p>}
      </div>
      {children}
    </section>
  )
}

const when = (what: string, { started_at, created_at }: AgentRun | Scan): string | undefined => {
  const time = started_at ?? created_at
  return time ? `${what}, ${formatDayTime(time)}` : undefined
}

interface RunProps<Run> {
  run: Run
  noWorker: boolean
  onTryAgain: () => void
}

function Failed({ work, run, onTryAgain }: { work: Work; run: AgentRun | Scan; onTryAgain: () => void }) {
  const [title, what] =
    work === 'reading'
      ? ['The last reading did not finish', 'Reading of the job boards']
      : ['The last drafting run did not finish', 'Drafting run']
  return (
    <Section work={work} title={title} about={when(what, run)}>
      <p className="max-w-prose break-words">{explainError(run.detail)}</p>
      <Button variant="outline" className="self-start" onClick={onTryAgain}>
        Try again
      </Button>
    </Section>
  )
}

interface RunningProps {
  work: Work
  title: string
  run: AgentRun | Scan
  noWorker: boolean
  children: ReactNode
}

function Running({ work, title, run, noWorker, children }: RunningProps) {
  const trouble = troubleOf(run)
  const { started_at, created_at } = run
  const about = started_at
    ? `Started ${formatDayTime(started_at)}`
    : created_at
      ? `Asked for ${formatDayTime(created_at)}, waiting for its turn`
      : undefined
  return (
    <Section work={work} title={title} about={about}>
      <div role="status" className="flex max-w-prose flex-col gap-2">
        {noWorker && (
          <p>
            <strong className="font-semibold">No worker is running.</strong> This waits until one
            starts.
          </p>
        )}
        {trouble !== undefined && <p className="break-words">{trouble}</p>}
        {!noWorker && trouble === undefined && <p>{children}</p>}
      </div>
    </Section>
  )
}

export function LastDrafting({ run, noWorker, onTryAgain }: RunProps<AgentRun>) {
  const { result } = run
  if (run.state === 'running') {
    return (
      <Running work="drafting" title="Choosing jobs and drafting" run={run} noWorker={noWorker}>
        The drafts come to the inbox. You can leave this page.
      </Running>
    )
  }
  if (run.state === 'failed') return <Failed work="drafting" run={run} onTryAgain={onTryAgain} />
  if (!result) {
    return (
      <Section work="drafting" title="Nothing drafted yet">
        <p className="max-w-prose">
          A drafting run takes the best jobs without a draft and writes a resume and a letter for each.
        </p>
      </Section>
    )
  }
  const about = when('Last drafting run', run)
  if (result.skipped) {
    return (
      <Section work="drafting" title="The last run had no profile to draft from" about={about}>
        <p className="max-w-prose">Upload a resume, then it can compare jobs with it.</p>
        <Link
          to="/profile"
          className={cn('self-start', buttonVariants({ variant: 'outline' }))}
        >
          Go to your profile
        </Link>
      </Section>
    )
  }
  const { title, lines, whole } = sumOf(result)
  return (
    <Section work="drafting" title={title} about={about}>
      {lines.length === 0 ? (
        <p>No job without a draft scores high enough.</p>
      ) : (
        <SumTable lines={lines} />
      )}
      {!whole && (
        <p className="max-w-prose text-sm text-muted-foreground">
          Not every number was written down for this run, so this is no complete sum.
        </p>
      )}
    </Section>
  )
}

function SumTable({ lines }: { lines: SumLine[] }) {
  return (
    <table className="self-start">
      <caption className="sr-only">How the run got to its drafts</caption>
      <tbody>
        {lines.map(({ kind, count, text, to }) => {
          const rule = kind === 'total' && 'border-t-2 border-foreground'
          const strong = kind === 'total' || kind === 'start'
          return (
            <tr key={text}>
              <td className={cn('w-7 py-1.5 text-right align-baseline text-muted-foreground', rule)}>
                {kind === 'less' && '−'}
              </td>
              <td
                className={cn(
                  'w-16 py-1.5 text-right align-baseline text-xl leading-normal tabular-nums',
                  rule,
                  strong && 'font-bold',
                )}
              >
                {formatNumber(count)}
              </td>
              <th
                scope="row"
                className={cn(
                  'py-1.5 pl-4.5 text-left align-baseline',
                  kind === 'total' ? 'font-semibold' : 'font-normal',
                )}
              >
                {text}
                {to && (
                  <>
                    {' '}
                    <Link
                      to={to === 'memory' ? MEMORY : INBOX}
                      className="font-semibold text-link underline hover:text-link-hover"
                    >
                      {to === 'memory' ? 'See what it learned' : 'Open the inbox'}
                    </Link>
                  </>
                )}
              </th>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

type ScanResult = NonNullable<Scan['result']>

function newJobs({ inserted, changed, updated }: ScanResult): string {
  const jobs = (count: number, what: string) =>
    `${formatNumber(count)} ${what} ${count === 1 ? 'job' : 'jobs'}`
  const news =
    inserted > 0 && changed > 0
      ? `${jobs(inserted, 'new')} and ${formatNumber(changed)} changed ${changed === 1 ? 'one' : 'ones'}.`
      : inserted > 0
        ? `${jobs(inserted, 'new')}.`
        : changed > 0
          ? `No new jobs, and ${formatNumber(changed)} changed ${changed === 1 ? 'one' : 'ones'}.`
          : 'No new jobs, and none changed.'
  const same = updated - changed
  if (same <= 0 || (inserted === 0 && changed === 0)) return news
  return `${news} The other ${formatNumber(same)} are as before.`
}

export function LastReading({ run, noWorker, onTryAgain }: RunProps<Scan>) {
  const { result } = run
  if (run.state === 'running') {
    return (
      <Running work="reading" title="Reading the job boards" run={run} noWorker={noWorker}>
        This takes several minutes. You can leave this page, and it changes by itself.
      </Running>
    )
  }
  if (run.state === 'failed') return <Failed work="reading" run={run} onTryAgain={onTryAgain} />
  if (!result) {
    return (
      <Section work="reading" title="The job boards were not read yet">
        <p className="max-w-prose">Reading them brings the jobs that you can then rank and browse.</p>
      </Section>
    )
  }
  const failed = result.sources_failed ?? []
  const boards = result.sources_ok + failed.length
  const minutes = Math.round(result.duration_s / 60)
  const took = minutes < 1 ? 'less than a minute' : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
  const about = when('Last reading', run)
  return (
    <Section
      work="reading"
      title={
        failed.length === 0
          ? `All ${formatNumber(boards)} job boards answered`
          : `${formatNumber(result.sources_ok)} of ${formatNumber(boards)} job boards answered`
      }
      about={about && `${about}, ${took}`}
    >
      <p className="max-w-prose">{newJobs(result)}</p>
      {result.rank_skipped && (
        <p className="max-w-prose">They have no score, because there was no profile yet.</p>
      )}
      <FailedBoards failed={failed} />
    </Section>
  )
}

function FailedBoards({ failed }: { failed: NonNullable<ScanResult['sources_failed']> }) {
  const [first, ...others] = failed.map(({ source, slug, company, error }) => ({
    key: `${source}/${slug}`,
    name: company ?? slug,
    why: explainBoard(error),
  }))
  if (!first) return null
  if (others.length === 0) {
    return (
      <p className="max-w-prose break-words">
        <strong className="font-semibold">{first.name} did not answer</strong> ({first.why}). Its jobs
        stay in your list as they were, and it is asked again next time.
      </p>
    )
  }
  return (
    <div className="max-w-prose">
      <p>
        <strong className="font-semibold">These did not answer.</strong> Their jobs stay in your list
        as they were, and they are asked again next time.
      </p>
      <ul className="mt-1 list-disc pl-5">
        {[first, ...others].map(({ key, name, why }) => (
          <li key={key} className="break-words">
            {name} ({why})
          </li>
        ))}
      </ul>
    </div>
  )
}
