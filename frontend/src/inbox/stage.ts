/** Where an application is, as the page tells it. */
import type { Application, ApplicationDetail } from '@/api/applications'
import { currentDecision } from './groups'

export type Stage =
  | 'drafting' // the agent is writing
  | 'failed' // it stopped while writing
  | 'deciding' // waiting for a person
  | 'saving' // an edit is being checked, and the files made again
  | 'building' // approved, the files are not there yet
  | 'halfway' // the decision was made, but not all of it was carried out
  | 'ready'
  | 'applied'
  | 'declined'
  | 'expired'

export function stageOf(application: Application | ApplicationDetail): Stage {
  const decision = currentDecision(application)
  if (decision?.state === 'failed') return 'halfway'
  switch (application.status) {
    case 'queued':
    case 'drafting':
      return 'drafting'
    case 'failed':
      return 'failed'
    case 'approved':
      return 'building'
    case 'ready_to_apply':
    case 'email_drafted':
      return application.applied_at ? 'applied' : 'ready'
    case 'declined':
      return 'declined'
    case 'expired':
      return 'expired'
    default:
      if (decision?.state !== 'applying') return 'deciding'
      if (decision.decision === 'approve') return 'building'
      if (decision.decision === 'edit') return 'saving'
      return decision.decision === 'decline' ? 'declined' : 'expired'
  }
}

/** The worker has something to do for it. */
export const isWorking = (stage: Stage): boolean =>
  stage === 'drafting' || stage === 'saving' || stage === 'building'
