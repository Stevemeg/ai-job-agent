/** A job the agent had no part in: one it knows, from its page in Jobs, or
 * one it never saw. */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { jobQuery, type JobDetail } from '@/api/jobs'
import { trackerQuery, useLogEvent, type Outcome } from '@/api/tracker'
import { LeaveGuard } from '@/components/leave-guard'
import { Failure } from '@/components/panel'
import { ARRIVED, Sheet, SheetHeader } from '@/components/split'
import { LoadingState } from '@/components/states'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { useDocumentTitle, useFocusLater } from '@/lib/hooks'
import { ADD, OUTCOMES, TRACKER } from './jobs'

const FIELDS = [
  { id: 'company', label: 'Company', missing: 'Enter the company.' },
  { id: 'title', label: 'Job title', missing: 'Enter the job title.' },
] as const
type Field = (typeof FIELDS)[number]['id']

export function AddJob() {
  useDocumentTitle('Add a job')
  const [params] = useSearchParams()
  const id = params.get('job') ?? ''
  const known = /^\d{1,9}$/.test(id)
  const job = useQuery({ ...jobQuery(Number(id)), enabled: known })
  if (known && job.isPending) {
    return (
      <div className="p-5 md:p-8">
        <LoadingState label="Loading the job" />
      </div>
    )
  }
  // One that can't be found can still be typed in.
  return <AddForm key={id} job={job.data} />
}

function AddForm({ job: known }: { job: JobDetail | undefined }) {
  const navigate = useNavigate()
  const queries = useQueryClient()
  const log = useLogEvent()
  const focus = useFocusLater()
  const [typed, setTyped] = useState<Record<Field, string>>({
    company: known?.company_display ?? '',
    title: known?.title ?? '',
  })
  const [outcome, setOutcome] = useState<Outcome>('applied')
  const [note, setNote] = useState('')
  const [asked, setAsked] = useState(false)
  const [added, setAdded] = useState(false)
  const missing = FIELDS.find(({ id }) => typed[id].trim() === '')
  const same = known?.company_display === typed.company && known.title === typed.title
  const empty = typed.company.trim() === '' && typed.title.trim() === ''
  const unsaved = !added && (note.trim() !== '' || !(same || empty))

  const add = () => {
    setAsked(true)
    if (missing) {
      focus(missing.id)
      return
    }
    const said = note.trim()
    log.run(
      {
        company: typed.company.trim(),
        title: typed.title.trim(),
        outcome,
        ...(said && { note: said }),
        ...(same &&
          known.match_score != null && {
            score: {
              match_score: known.match_score,
              score_breakdown: known.score_breakdown ?? {},
            },
          }),
      },
      {
        onSuccess: (event) => {
          setAdded(true)
          const job = queries
            .getQueryData(trackerQuery.queryKey)
            ?.find(({ history }) => history.some(({ id }) => id === event))
          // After the guard has heard that there is nothing left to save.
          setTimeout(() => {
            void navigate(job ? `${TRACKER}/${job.job_id}` : TRACKER, { state: ARRIVED })
          })
        },
      },
    )
  }
  return (
    <Sheet>
      <LeaveGuard unsaved={unsaved} within={ADD} />
      <SheetHeader
        back={{ to: TRACKER, label: 'Tracker' }}
        title="Add a job yourself"
        about="One that you found or applied for without the agent. This only writes it down."
        posting={undefined}
      />
      <form
        noValidate
        className="flex max-w-form flex-col gap-4 px-5 py-6 md:px-8"
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        {FIELDS.map(({ id, label, missing: text }) => {
          const wrong = asked && typed[id].trim() === ''
          return (
            <div key={id} className="flex flex-col gap-1.5">
              <Label htmlFor={id}>{label}</Label>
              <Input
                id={id}
                maxLength={200}
                autoComplete="off"
                aria-invalid={wrong}
                {...(wrong && { 'aria-describedby': `${id}-missing` })}
                value={typed[id]}
                onChange={(event) => {
                  setTyped({ ...typed, [id]: event.target.value })
                }}
              />
              {wrong && (
                <p id={`${id}-missing`} className="text-destructive">
                  {text}
                </p>
              )}
            </div>
          )
        })}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="outcome">What happened?</Label>
          <Select
            id="outcome"
            value={outcome}
            onChange={(event) => {
              const chosen = OUTCOMES.find((it) => it.outcome === event.target.value)
              if (chosen) setOutcome(chosen.outcome)
            }}
          >
            {OUTCOMES.map((it) => (
              <option key={it.outcome} value={it.outcome}>
                {it.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="note">Note, if you want one</Label>
          <Input
            id="note"
            maxLength={2000}
            value={note}
            onChange={(event) => {
              setNote(event.target.value)
            }}
          />
        </div>
        {log.isError && <Failure error={log.error} />}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={log.isPending}>
            {log.isPending ? 'Adding…' : 'Add to the tracker'}
          </Button>
          <Link to={TRACKER} className={buttonVariants({ variant: 'outline' })}>
            Cancel
          </Link>
        </div>
      </form>
    </Sheet>
  )
}
