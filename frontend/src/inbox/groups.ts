/** The inbox's groups, and which application is in which. The follow-ups and the
 * decisions that stopped halfway come from lists of their own: what those are
 * about may not be open any more. */
import type { Application, FailedDecision, LastDecision } from '@/api/applications'

export type Group = 'waiting' | 'ready' | 'followUp' | 'drafting' | 'unfinished'

export const GROUPS: Record<Group, string> = {
  waiting: 'Waiting for you',
  ready: 'Ready to apply',
  followUp: 'Time to follow up',
  drafting: 'Being drafted',
  unfinished: 'Did not finish',
}

export type Queue = Record<Group, Application[]>

/** The decision on the version that is there now. An edit makes a new version,
 * which waits for a decision of its own. */
export function currentDecision(
  application: Pick<Application, 'last_decision' | 'version'>,
): LastDecision | undefined {
  const decision = application.last_decision
  return decision?.version === application.version ? decision : undefined
}

/** undefined: there is nothing left to do. */
export function groupOf(application: Application): Group | undefined {
  const decision = currentDecision(application)
  if (decision?.state === 'failed') return 'unfinished'
  switch (application.status) {
    case 'queued':
    case 'drafting':
      return 'drafting'
    case 'failed':
      return 'unfinished'
    case 'awaiting_approval':
      if (decision?.state !== 'applying') return 'waiting'
      if (decision.decision === 'approve') return 'ready'
      if (decision.decision === 'edit') return 'drafting'
      return undefined
    case 'approved':
    case 'ready_to_apply':
    case 'email_drafted':
      return application.applied_at ? undefined : 'ready'
    default:
      return undefined
  }
}

const latest =
  (when: (application: Application) => string) =>
  (a: Application, b: Application): number =>
    Date.parse(when(b)) - Date.parse(when(a))

/** Waiting: best score first, as the API sorts them. The others: latest first. */
/** A decision that stopped halfway, about an application that isn't open. */
export const stoppedOnly = (failed: FailedDecision[], applications: Application[]) =>
  failed.filter(({ application_id }) => !applications.some(({ id }) => id === application_id))

export function groupQueue(applications: Application[], followUps: Application[] = []): Queue {
  const queue: Queue = {
    waiting: [],
    ready: [],
    followUp: [...followUps],
    drafting: [],
    unfinished: [],
  }
  for (const application of applications) {
    const group = groupOf(application)
    if (group) queue[group].push(application)
  }
  queue.ready.sort(latest((it) => it.last_decision?.decided_at ?? it.updated_at))
  queue.drafting.sort(latest((it) => it.created_at))
  queue.unfinished.sort(latest((it) => it.updated_at))
  return queue
}

/** The application to go to after `id`: the one below it, else the first. */
export function nextWaiting(queue: Queue, id: number): Application | undefined {
  const at = queue.waiting.findIndex((application) => application.id === id)
  const others = queue.waiting.filter((application) => application.id !== id)
  return others[Math.max(at, 0)] ?? others[0]
}
