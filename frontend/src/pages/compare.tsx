/** How you compare (docs/design/u4/screens/ProfileCompare.png). The findings
 * and suggestions are the server's words, as plain text. */
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import {
  careersQuery,
  gapsQuery,
  healthQuery,
  suggestionsQuery,
  type CareerFit,
  type Health,
  type SkillGap,
  type Suggestion,
} from '@/api/compare'
import { profileQuery, type Skill } from '@/api/profile'
import { AGENT } from '@/agent/tabs'
import { BarLine } from '@/components/bar-line'
import { LeaveGuard } from '@/components/leave-guard'
import { PageHeader } from '@/components/page-header'
import { ErrorState, LoadingState, NoProfile } from '@/components/states'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { useDocumentTitle } from '@/lib/hooks'
import { capitalize } from '@/lib/words'
import { hasChanges, keepProfile, useUnsavedProfile } from '@/profile/form'
import { PROFILE, PROFILE_TABS } from '@/profile/tabs'

export function ComparePage() {
  useDocumentTitle('How you compare')
  const health = useQuery(healthQuery)
  const gaps = useQuery(gapsQuery)
  const suggestions = useQuery(suggestionsQuery)
  const careers = useQuery(careersQuery)
  const profile = useQuery(profileQuery)
  const total = gaps.data?.[0]?.total_jobs
  const unsaved = hasChanges(useUnsavedProfile())
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      {/* What was changed under "Details" is still there, and not saved. */}
      <LeaveGuard
        unsaved={unsaved}
        within={PROFILE}
        onDiscard={() => {
          keepProfile(undefined)
        }}
      />
      <PageHeader
        title="Profile"
        about={`How your resume reads next to the ${total == null ? '' : `${formatNumber(total)} `}jobs the agent knows.`}
        tabs={PROFILE_TABS}
      />
      {health.error?.status === 404 ? (
        <div className="px-5 py-6 md:px-8">
          <NoProfile>There is nothing to compare with the jobs.</NoProfile>
        </div>
      ) : (
        <div className="flex max-w-page flex-wrap gap-x-12 gap-y-10 px-5 py-6 md:px-8">
          <div className="flex min-w-0 flex-3 basis-110 flex-col gap-10 max-md:basis-full">
            {unsaved && (
              <p className="max-w-prose">
                <strong className="font-semibold">You have changes that are not saved.</strong> This
                is about your profile as it was saved last.
              </p>
            )}
            <Section
              title={(health) => `Resume check: ${formatNumber(Math.round(health.score))} of 100, grade ${health.grade}`}
              loading="Resume check"
              query={health}
            >
              {(health) => <ResumeCheck health={health} />}
            </Section>
            <Section title="What would help most" query={suggestions}>
              {(suggestions) => <Suggestions suggestions={suggestions} />}
            </Section>
          </div>
          <div className="flex min-w-0 flex-2 basis-70 flex-col gap-10 max-md:basis-full">
            <Section title="Skills jobs ask for" query={gaps}>
              {(gaps) => <Gaps gaps={gaps} />}
            </Section>
            <Section title="Roles that fit" query={careers}>
              {(careers) => <Careers careers={careers} />}
            </Section>
            <Section title="Your skills by kind" query={profile}>
              {({ profile }) => <Skills skills={profile.skills ?? []} domains={health.data?.domains} />}
            </Section>
          </div>
        </div>
      )}
    </div>
  )
}

interface SectionProps<Data> {
  title: string | ((data: Data) => string)
  /** The title while there is no data to say it with. */
  loading?: string
  query: UseQueryResult<Data>
  children: (data: Data) => ReactNode
}

function Section<Data>({ title, loading, query, children }: SectionProps<Data>) {
  const { data } = query
  const name = typeof title === 'string' ? title : data === undefined ? loading : title(data)
  return (
    <section aria-label={name}>
      <h2 className="mb-3 text-lg leading-tight font-semibold">{name}</h2>
      {data !== undefined ? (
        children(data)
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          retrying={query.isFetching}
          onRetry={() => {
            void query.refetch()
          }}
        />
      ) : (
        <LoadingState label={`Loading: ${name}`} />
      )}
    </section>
  )
}

function ResumeCheck({ health: { breakdown } }: { health: Health }) {
  const [how, setHow] = useState(false)
  const parts = Object.entries(breakdown)
  const largest = Math.max(...parts.map(([, { max }]) => max))
  return (
    <>
      <dl className="divide-y border-y">
        {parts.map(([part, { score, max, findings, how: rule }]) => (
          <div key={part} className="flex flex-wrap items-start gap-x-4 gap-y-1.5 py-3.5">
            <dt className="min-w-0 flex-2 basis-48">
              {part}
              {[...findings, ...(how && rule ? [`Scored by: ${rule}`] : [])].map((text) => (
                <span key={text} className="block break-words text-muted-foreground">
                  {text}
                </span>
              ))}
            </dt>
            <dd aria-hidden className="mt-1.5 flex-2 basis-40 max-md:order-last max-md:basis-full">
              <BarLine share={score / max} width={max / largest} />
            </dd>
            <dd className="w-24 text-right">
              {score.toFixed(1)} of {max}
            </dd>
          </div>
        ))}
      </dl>
      <Button
        variant="link"
        size="inline"
        aria-expanded={how}
        onClick={() => {
          setHow(!how)
        }}
      >
        {how ? 'Hide how each part is scored' : 'Show how each part is scored'}
      </Button>
    </>
  )
}

function Suggestions({ suggestions }: { suggestions: Suggestion[] }) {
  if (suggestions.length === 0) return <p>No major issues found.</p>
  return (
    <ul className="divide-y border-y">
      {suggestions.map(({ title, detail, severity, category }) => (
        <li key={`${title} ${detail}`} className="py-3.5 break-words">
          <p className="font-medium">{title}</p>
          <p className="max-w-prose text-muted-foreground">{detail}</p>
          <p className="text-sm text-muted-foreground">
            {category}, {severity} priority
          </p>
        </li>
      ))}
    </ul>
  )
}

const percentOf = (value: number) => `${Math.round(value)}%`

function Gaps({ gaps }: { gaps: SkillGap[] }) {
  if (gaps.length === 0) {
    return (
      <>
        <p>
          Nothing to show: either there are no jobs yet, or your profile has every skill they often ask
          for.
        </p>
        <Link to={AGENT} className={buttonVariants({ variant: 'link', size: 'inline' })}>
          See what the agent has read
        </Link>
      </>
    )
  }
  return (
    <>
      <p className="mb-3 text-muted-foreground">
        None of these is in your profile. Add one only if you have really used it.
      </p>
      <dl className="divide-y border-y">
        {gaps.map((gap) => (
          <div key={gap.skill} className="py-3.5">
            <div className="flex justify-between gap-4">
              <dt className="min-w-0 break-words">{gap.skill}</dt>
              <dd className="text-right text-muted-foreground">
                {formatNumber(gap.jobs_mentioning)} {gap.jobs_mentioning === 1 ? 'job' : 'jobs'},{' '}
                {percentOf(gap.demand_pct)}
              </dd>
            </div>
            <dd className="text-sm text-muted-foreground">
              {gap.priority} priority
              {gap.role_weighted &&
                `, ${percentOf(gap.role_demand_pct)} of the ${formatNumber(gap.role_jobs)} jobs in roles that fit`}
            </dd>
          </div>
        ))}
      </dl>
    </>
  )
}

function Careers({ careers }: { careers: CareerFit[] }) {
  if (careers.length === 0) {
    return <p>Your profile does not say enough yet to name a role.</p>
  }
  return (
    <dl className="divide-y border-y">
      {careers.map(({ role, fit_pct, evidence, missing }) => (
        <div key={role} className="flex flex-col gap-1.5 py-3.5">
          <div className="flex justify-between gap-4">
            <dt>{role}</dt>
            <dd>{fit_pct}%</dd>
          </div>
          <dd aria-hidden>
            <BarLine share={fit_pct / 100} />
          </dd>
          <dd className="text-muted-foreground">You have: {evidence.slice(0, 8).join(', ')}</dd>
          {missing.length > 0 && (
            <dd className="text-muted-foreground">Would add to it: {missing.slice(0, 5).join(', ')}</dd>
          )}
        </div>
      ))}
    </dl>
  )
}

function Skills({ skills, domains }: { skills: Skill[]; domains: string[] | undefined }) {
  const kinds = new Map<string, string[]>()
  for (const { skill, category } of skills) {
    const kind = category || 'Other'
    kinds.set(kind, [...(kinds.get(kind) ?? []), skill])
  }
  const sorted = [...kinds].sort(([a], [b]) => a.localeCompare(b))
  return (
    <>
      {domains && (
        <p className="mb-3 text-muted-foreground">
          {domains.length > 0
            ? `Fields it sees in your profile: ${domains.join(', ')}.`
            : 'It sees no particular field in your profile.'}
        </p>
      )}
      {sorted.length === 0 ? (
        <p>There are no skills in your profile.</p>
      ) : (
        <dl className="divide-y border-y">
          {sorted.map(([kind, names]) => (
            <div key={kind} className="py-3.5">
              <dt>{capitalize(kind)}</dt>
              <dd className="break-words text-muted-foreground">
                {names.toSorted((a, b) => a.localeCompare(b)).join(', ')}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  )
}
