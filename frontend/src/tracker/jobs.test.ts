import { describe, expect, test } from 'vitest'
import { daysAgo, due, event, tracked } from '@/test/tracker'
import { followedUpAt, groupOf, groupTracked, nextSteps, say, sinceWhen, summaryOf } from './jobs'

describe('a job is in one group', () => {
  test.each([
    ['offer', 'offers'],
    ['interview', 'interviews'],
    ['applied', 'noReply'],
    ['approved', 'ready'],
    ['save', 'saved'],
    ['rejected', 'closed'],
    ['dismiss', 'closed'],
    ['declined', 'closed'],
    ['expired', 'closed'],
  ])('%s: %s', (status, group) => {
    expect(groupOf(tracked({ status }))).toBe(group)
  })

  test('the reminder goes first, and a closed one has none', () => {
    expect(groupOf(due())).toBe('followUp')
    expect(groupOf(due({ status: 'rejected' }))).toBe('closed')
    const groups = groupTracked([due(), tracked({ job_id: 2 }), tracked({ job_id: 3 })])
    expect(groups.followUp).toHaveLength(1)
    expect(groups.noReply.map(({ job_id }) => job_id)).toEqual([2, 3])
  })

  test('a draft nobody decided on is in the inbox, whatever was saved before', () => {
    const drafted = { status: 'save', history: [event('drafted', { source: 'agent' })] }
    expect(groupOf(tracked({ ...drafted, application_status: 'awaiting_approval' }))).toBeUndefined()
    expect(groupOf(tracked({ ...drafted, application_status: 'failed' }))).toBeUndefined()
    // Applied for by hand while the draft waits: that did happen.
    expect(groupOf(tracked({ application_status: 'awaiting_approval' }))).toBe('noReply')
  })
})

describe('the sentence at the top', () => {
  const applied = event('applied')
  const list = (...others: string[][]) =>
    others.map((types, i) =>
      tracked({ job_id: i, history: [...types.map((type) => event(type)), applied] }),
    )
  test.each([
    [[], 'Nothing applied for yet.'],
    [list([]), 'You applied for 1 job.'],
    [list([], [], [], [], ['interview']), 'You applied for 5 jobs. One led to an interview.'],
    [list(['interview'], ['interview']), 'You applied for 2 jobs. Two led to interviews.'],
    [
      list(['offer', 'interview'], ['interview']),
      'You applied for 2 jobs. Two led to interviews, and one to an offer.',
    ],
    [list(['offer'], []), 'You applied for 2 jobs. One led to an offer.'],
    [list(['rejected']), 'You applied for 1 job.'],
  ])('%#: %s', (jobs, text) => {
    expect(summaryOf(jobs)).toBe(text)
  })

  test('counts neither what is saved nor what is drafted', () => {
    expect(
      summaryOf([
        tracked({ status: 'save', history: [event('save')] }),
        tracked({ status: 'approved', history: [event('approved'), event('drafted')] }),
      ]),
    ).toBe('Nothing applied for yet.')
  })
})

describe('the timeline', () => {
  test.each([
    [event('drafted', { source: 'agent', note: 'Agent drafted … #7' }), ['The agent drafted a resume and a letter']],
    [event('approved', { source: 'user', version: 2 }), ['You approved version 2', undefined]],
    [event('declined', { source: 'user', version: 1, your_note: 'too far' }), ['You declined version 1', 'Your reason: too far']],
    [event('declined', { source: 'expiry', version: 1 }), ['Nobody decided in time, so it expired']],
    [event('applied', { version: 2, your_note: 'Referred.' }), ['You applied', 'With version 2 of the resume and letter. Referred.']],
    [event('applied'), ['You applied', undefined]],
    [event('followed_up', { your_note: 'By email' }), ['You followed up', 'By email']],
    [event('rejected'), ['They said no', undefined]],
    [event('something_new'), ['Something else happened', undefined]],
  ])('%#', (it, [what, more]) => {
    expect(say(it)).toEqual(more === undefined ? { what } : { what, more })
  })

  test('knows when the job got to where it is', () => {
    const at = daysAgo(3)
    const job = tracked({
      status: 'interview',
      history: [event('followed_up'), event('interview', { created_at: at }), event('applied')],
    })
    expect(sinceWhen(job)).toBe(at)
  })

  test('a follow-up belongs to the application after which it came', () => {
    const at = daysAgo(1)
    const wrote = event('followed_up', { created_at: at })
    expect(followedUpAt(tracked({ history: [wrote, event('applied')] }))).toBe(at)
    expect(followedUpAt(tracked({ history: [event('applied'), wrote, event('applied')] }))).toBeUndefined()
    expect(followedUpAt(tracked())).toBeUndefined()
  })
})

test.each([
  [due(), 'followed_up', true],
  [tracked(), 'interview', true],
  [tracked({ status: 'interview' }), 'offer', true],
  [tracked({ status: 'approved' }), 'applied', true],
  [tracked({ status: 'save' }), 'applied', true],
  [tracked({ status: 'expired' }), 'applied', false],
  [tracked({ status: 'rejected' }), 'interview', false],
  [tracked({ status: 'offer' }), 'dismiss', false],
])('the most likely next step comes first: %#', (job, outcome, likely) => {
  const next = nextSteps(job)
  expect(next.steps[0]?.outcome).toBe(outcome)
  expect(next.likely).toBe(likely)
})
