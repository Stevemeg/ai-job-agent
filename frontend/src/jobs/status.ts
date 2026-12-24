import type { Job } from '@/api/jobs'

/** What the inbox calls it (src/inbox/groups.ts), in a word or two. */
export const STATUS: Record<NonNullable<Job['application_status']>, string> = {
  queued: 'Being drafted',
  drafting: 'Being drafted',
  awaiting_approval: 'Waiting for you',
  approved: 'Building files',
  ready_to_apply: 'Ready to apply',
  email_drafted: 'Ready to apply',
  declined: 'Declined',
  expired: 'Expired',
  failed: 'Did not finish',
}
