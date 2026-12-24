/** Where a job is in the tracker, and what its timeline says. */
import type { Outcome, TrackedEvent, TrackedJob } from '@/api/tracker'
import { capitalize, inWords } from '@/lib/words'

export const TRACKER = '/tracker'
export const ADD = `${TRACKER}/new`
/** The form, filled in with a job the agent knows. */
export const addPath = (job: number): string => `${ADD}?job=${job}`

export type Group =
  | 'followUp'
  | 'offers'
  | 'interviews'
  | 'noReply'
  | 'ready'
  | 'saved'
  | 'closed'

export const GROUPS: Record<Group, string> = {
  followUp: 'Time to follow up',
  offers: 'Offers',
  interviews: 'Interviews',
  noReply: 'No reply yet',
  ready: 'Ready to apply',
  saved: 'Saved',
  closed: 'Closed',
}

/** From top to bottom. "Closed" is behind a button. */
export const OPEN_GROUPS: Group[] = [
  'followUp',
  'offers',
  'interviews',
  'noReply',
  'ready',
  'saved',
]

const BY_STATUS: Record<string, Group> = {
  offer: 'offers',
  interview: 'interviews',
  applied: 'noReply',
  approved: 'ready',
  save: 'saved',
  rejected: 'closed',
  dismiss: 'closed',
  declined: 'closed',
  expired: 'closed',
}

const DRAFTS = ['queued', 'drafting', 'awaiting_approval', 'failed']
const APPLY_WITH = ['approved', 'ready_to_apply', 'email_drafted']

const isOneOf = (list: string[], status: string | null | undefined): boolean =>
  status != null && list.includes(status)

/** Its draft isn't decided on, and nothing else has happened. */
export const waitsInInbox = (job: TrackedJob): boolean =>
  job.status === 'save' && isOneOf(DRAFTS, job.application_status)

/** The application whose files there are to apply with. */
export const filesOf = (job: TrackedJob): number | undefined =>
  isOneOf(APPLY_WITH, job.application_status) ? (job.application_id ?? undefined) : undefined

/** undefined: it is in the inbox, not here. */
export function groupOf(job: TrackedJob): Group | undefined {
  if (waitsInInbox(job)) return undefined
  const group = BY_STATUS[job.status] ?? 'saved'
  return job.follow_up_due && group !== 'closed' ? 'followUp' : group
}

export function groupTracked(jobs: TrackedJob[]): Record<Group, TrackedJob[]> {
  const groups: Record<Group, TrackedJob[]> = {
    followUp: [],
    offers: [],
    interviews: [],
    noReply: [],
    ready: [],
    saved: [],
    closed: [],
  }
  for (const job of jobs) {
    const group = groupOf(job)
    if (group) groups[group].push(job)
  }
  return groups
}

const has = (job: TrackedJob, type: Outcome): boolean =>
  job.history.some(({ event_type }) => event_type === type)

/** "You applied for 5 jobs. One led to an interview." Counted, not guessed. */
export function summaryOf(jobs: TrackedJob[]): string {
  const applied = jobs.filter((job) => job.applied_at != null)
  if (applied.length === 0) return 'Nothing applied for yet.'
  const start = `You applied for ${applied.length} ${applied.length === 1 ? 'job' : 'jobs'}.`
  const interviews = applied.filter((job) => has(job, 'interview')).length
  const offers = applied.filter((job) => has(job, 'offer')).length
  const led = [
    interviews > 0 && `${inWords(interviews)} led to ${interviews === 1 ? 'an interview' : 'interviews'}`,
    offers > 0 &&
      `${inWords(offers)} ${interviews > 0 ? '' : 'led '}to ${offers === 1 ? 'an offer' : 'offers'}`,
  ].filter((part) => part !== false)
  return led.length > 0 ? `${start} ${capitalize(led.join(', and '))}.` : start
}

/** The API's dates of an event are untyped. */
export const timeOf = (event: TrackedEvent): string => String(event.created_at)

const isExpiry = (event: TrackedEvent): boolean =>
  event.event_type === 'declined' && event.source === 'expiry'

/** When the job got to where it is now. */
export function sinceWhen(job: TrackedJob): string {
  if (job.status === 'applied' && job.applied_at != null) return job.applied_at
  const type = job.status === 'expired' ? 'declined' : job.status
  const event = job.history.find(({ event_type }) => event_type === type) ?? job.history[0]
  return event ? timeOf(event) : String(job.last_activity)
}

/** After applying: when you wrote to them, if you did. */
export function followedUpAt(job: TrackedJob): string | undefined {
  const at = job.history.findIndex(({ event_type }) => event_type === 'followed_up')
  const applied = job.history.findIndex(({ event_type }) => event_type === 'applied')
  const event = job.history[at]
  return event && (applied < 0 || at < applied) ? timeOf(event) : undefined
}

interface Said {
  what: string
  /** More about it, and the person's own words. */
  more?: string | undefined
}

/** An event as a sentence: never its internal name. */
export function say(event: TrackedEvent): Said {
  const { version, your_note } = event
  const own = your_note ?? undefined
  const which = version == null ? 'the draft' : `version ${version}`
  switch (event.event_type) {
    case 'save':
      return { what: 'You saved it', more: own }
    case 'applied':
      return {
        what: 'You applied',
        more:
          [version != null && `With version ${version} of the resume and letter.`, own]
            .filter(Boolean)
            .join(' ') || undefined,
      }
    case 'followed_up':
      return { what: 'You followed up', more: own }
    case 'interview':
      return { what: 'You got an interview', more: own }
    case 'offer':
      return { what: 'You got an offer', more: own }
    case 'rejected':
      return { what: 'They said no', more: own }
    case 'dismiss':
      return { what: 'You passed on it', more: own }
    case 'drafted':
      return { what: 'The agent drafted a resume and a letter' }
    case 'approved':
      return { what: `You approved ${which}`, more: own }
    case 'declined':
      return isExpiry(event)
        ? { what: 'Nobody decided in time, so it expired' }
        : { what: `You declined ${which}`, more: own && `Your reason: ${own}` }
    default:
      return { what: 'Something else happened', more: own }
  }
}

export interface Step {
  outcome: Outcome
  label: string
}

const STEPS: Record<Outcome, string> = {
  save: 'I saved it',
  applied: 'I applied',
  followed_up: 'I followed up',
  interview: 'Got an interview',
  offer: 'Got an offer',
  rejected: 'They said no',
  dismiss: 'I passed on it',
}

/** For a job added by hand, the likely ones first. */
export const OUTCOMES: Step[] = (
  ['applied', 'save', 'interview', 'offer', 'rejected', 'dismiss'] as const
).map((outcome) => ({ outcome, label: STEPS[outcome] }))

const NEXT: Record<Exclude<Group, 'closed'>, Outcome[]> = {
  followUp: ['followed_up', 'interview', 'offer', 'rejected'],
  noReply: ['interview', 'followed_up', 'offer', 'rejected'],
  interviews: ['offer', 'rejected'],
  offers: ['dismiss'],
  ready: ['applied', 'dismiss'],
  saved: ['applied', 'dismiss'],
}

/** What can have happened next. The most likely one is first; `likely` is
 * false where none is. */
export function nextSteps(job: TrackedJob): { steps: Step[]; likely: boolean } {
  const group = groupOf(job) ?? 'saved'
  const outcomes: Outcome[] =
    group === 'closed' ? [job.status === 'rejected' ? 'interview' : 'applied'] : NEXT[group]
  return {
    steps: outcomes.map((outcome) => ({ outcome, label: STEPS[outcome] })),
    likely: group !== 'closed' && group !== 'offers',
  }
}
