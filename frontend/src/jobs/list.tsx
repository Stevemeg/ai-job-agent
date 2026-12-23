/** The ranked jobs, page by page, with what narrows them down. */
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate } from 'react-router'
import { bestJobQuery, jobsQuery, type Job, type JobPage } from '@/api/jobs'
import { PageTitle } from '@/components/page'
import { RankingBar } from '@/components/ranking-bar'
import { formatScore, ScoreBar } from '@/components/score'
import { LIST, LIST_ITEM, LIST_ROW, ListChanged } from '@/components/split'
import { ErrorState, LoadingState } from '@/components/states'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { formatNumber } from '@/lib/format'
import { useInUse, useSteady } from '@/lib/steady'
import { ALL, APPLICATION, PER_PAGE, toRequest, writeFilters, type Filters } from './filters'
import { STATUS } from './status'

interface JobListProps {
  filters: Filters
  /** This page's path: the open job stays open when a filter changes. */
  path: string
}

const layoutOf = (page: JobPage): string => JSON.stringify(page.items.map(({ id }) => id))

export function JobList({ filters, path }: JobListProps) {
  const navigate = useNavigate()
  const request = toRequest(filters)
  const jobs = useQuery(jobsQuery(request))
  const all = useQuery(bestJobQuery).data?.total
  const list = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const { shown, changed, letGo } = useSteady(
    jobs.data,
    layoutOf,
    useInUse(list),
    jobs.isPlaceholderData ? null : JSON.stringify(request),
  )

  // Another page starts at its top.
  const lastPage = useRef(filters.page)
  useEffect(() => {
    if (lastPage.current === filters.page) return
    lastPage.current = filters.page
    title.current?.focus()
  }, [filters.page])

  /** Typing replaces the address: "back" goes to the last page, not through
   * every letter. */
  const change = (changes: Partial<Filters>, replace = false) => {
    void navigate(path + writeFilters({ ...filters, page: 1, ...changes }), { replace })
  }
  const total = shown?.total ?? 0
  return (
    <div className="flex flex-col">
      <div className="px-3">
        <PageTitle ref={title}>Jobs</PageTitle>
        <p className="text-muted-foreground" role="status">
          {shown && shown.ranking.state !== 'none' && (
            <>
              {formatNumber(total)}
              {filters.mine ? ' in your locations' : ' found'}
              {all !== undefined && `, of ${formatNumber(all)} ranked`}
            </>
          )}
        </p>
      </div>
      {shown && shown.ranking.state !== 'current' && (
        <div className="-mx-2 mt-4">
          <RankingBar state={shown.ranking.state} className="px-5" />
        </div>
      )}
      {shown?.ranking.state !== 'none' && <FilterForm filters={filters} onChange={change} />}
      {jobs.isError && (
        <div className="px-3 pt-4">
          <JobsError
            error={
              <ErrorState
                error={jobs.error}
                retrying={jobs.isFetching}
                onRetry={() => {
                  void jobs.refetch()
                }}
              />
            }
            noProfile={jobs.error.status === 404}
          />
        </div>
      )}
      {!shown && jobs.isPending && (
        <div className="px-3 pt-4">
          <LoadingState label="Loading the jobs" />
        </div>
      )}
      <div ref={list} className="flex flex-col gap-3 pt-3">
        <ListChanged changed={changed} onShow={letGo} />
        {shown && shown.items.length > 0 && (
          <ul className={LIST} aria-busy={jobs.isPlaceholderData}>
            {shown.items.map((job) => (
              <li key={job.id} className={LIST_ITEM}>
                <JobRow job={job} query={writeFilters(filters)} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {shown && total > 0 && (
        <Pages
          filters={filters}
          total={total}
          count={shown.items.length}
          to={(page) => path + writeFilters({ ...filters, page })}
        />
      )}
      {shown && total === 0 && shown.ranking.state !== 'none' && (
        <div className="px-3">
          <p className="font-semibold">No job is like that</p>
          <p className="mt-1 text-muted-foreground">Ask for less, or look at everything.</p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => {
              change(ALL)
            }}
          >
            Show all jobs
          </Button>
        </div>
      )}
    </div>
  )
}

function JobsError({ error, noProfile }: { error: ReactNode; noProfile: boolean }) {
  if (!noProfile) return error
  return (
    <div>
      <p className="font-semibold">There is no profile yet</p>
      <p className="mt-1 text-muted-foreground">
        Jobs are scored against your profile, so upload a resume first.
      </p>
      <Link to="/profile" className={cn('mt-4', buttonVariants({ variant: 'outline' }))}>
        Upload a resume
      </Link>
    </div>
  )
}

function JobRow({ job, query }: { job: Job; query: string }) {
  const { id, title, company_display, location, match_score, application_status } = job
  return (
    <NavLink
      to={`/jobs/${id}${query}`}
      className={cn(LIST_ROW, 'flex flex-col gap-2 py-3.5')}
    >
      <span className="flex justify-between gap-3 font-semibold">
        <span className="min-w-0">{title}</span>
        <span className="tabular-nums">
          <span className="sr-only">Match score </span>
          {formatScore(match_score)}
        </span>
      </span>
      <span className="flex justify-between gap-3 text-muted-foreground">
        <span className="min-w-0">{[company_display, location].filter(Boolean).join(', ')}</span>
        {application_status && (
          <span className="whitespace-nowrap">{STATUS[application_status]}</span>
        )}
      </span>
      <ScoreBar breakdown={job.score_breakdown} />
    </NavLink>
  )
}

interface PagesProps {
  filters: Filters
  total: number
  /** Rows on this page. */
  count: number
  to: (page: number) => string
}

function Pages({ filters: { page }, total, count, to }: PagesProps) {
  const first = (page - 1) * PER_PAGE + 1
  const last = Math.ceil(total / PER_PAGE)
  const look = buttonVariants({ variant: 'outline' })
  return (
    <nav
      aria-label="Pages"
      className="flex flex-wrap items-center justify-between gap-3 border-t border-border-strong px-3 pt-4"
    >
      <p className="text-muted-foreground">
        {count > 0
          ? `${formatNumber(first)} to ${formatNumber(first + count - 1)} of ${formatNumber(total)}`
          : `There are only ${formatNumber(last)} pages`}
      </p>
      <div className="flex flex-wrap gap-3">
        {page > 1 && (
          <Link to={to(Math.min(page - 1, last))} className={look}>
            {page > last ? 'Last page' : 'Previous page'}
          </Link>
        )}
        {page < last && (
          <Link to={to(page + 1)} className={look}>
            Next page
          </Link>
        )}
      </div>
    </nav>
  )
}

const TYPING_MS = 350

/** A text field whose value is in the address. It is written there when the
 * typing pauses; an address that changes otherwise, such as with the back
 * button, is written here. */
function useTyped(value: string, commit: (text: string) => void) {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  const [sent, setSent] = useState(value)
  if (value !== seen) {
    setSeen(value)
    if (value !== sent) {
      setText(value)
      setSent(value)
    }
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => {
    clearTimeout(timer.current)
  }, [])
  const latest = useRef(commit)
  useEffect(() => {
    latest.current = commit
  })
  return {
    value: text,
    onChange: (event: { target: { value: string } }) => {
      const typed = event.target.value
      setText(typed)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        setSent(typed)
        latest.current(typed)
      }, TYPING_MS)
    },
  }
}

interface FilterFormProps {
  filters: Filters
  onChange: (changes: Partial<Filters>, replace?: boolean) => void
}

function FilterForm({ filters, onChange }: FilterFormProps) {
  const text = useTyped(filters.text, (typed) => {
    onChange({ text: typed }, true)
  })
  const from = useTyped(String(filters.from), (typed) => {
    const score = Math.round(Number(typed))
    onChange({ from: Math.min(100, Math.max(0, Number.isFinite(score) ? score : 0)) }, true)
  })
  return (
    <search className="flex flex-col gap-3.5 px-3 pt-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="find">Search title, company or place</Label>
        <Input id="find" type="search" maxLength={200} {...text} />
      </div>
      <div className="grid grid-cols-[2fr_3fr] gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="from">Score from</Label>
          <Input id="from" type="number" inputMode="numeric" min={0} max={100} {...from} />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="application">Application</Label>
          <Select
            id="application"
            value={filters.application}
            onChange={(event) => {
              const chosen = APPLICATION.find(({ value }) => value === event.target.value)
              onChange({ application: chosen?.value ?? '' })
            }}
          >
            {APPLICATION.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <Checkbox
        checked={filters.mine}
        onChange={(event) => {
          onChange({ mine: event.target.checked })
        }}
      >
        Only my locations
      </Checkbox>
    </search>
  )
}
