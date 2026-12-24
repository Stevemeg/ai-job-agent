import { describe, expect, test } from 'vitest'
import type { Application } from '@/api/applications'
import { decision, detail } from '@/test/applications'
import { groupOf, groupQueue, nextWaiting } from './groups'
import { stageOf } from './stage'

const of = (changes: Partial<Application>) => detail(changes)

describe('an application is', () => {
  test.each<[string, Partial<Application>, string | undefined, string]>([
    ['queued', { status: 'queued' }, 'drafting', 'drafting'],
    ['being drafted', { status: 'drafting' }, 'drafting', 'drafting'],
    ['a failed draft', { status: 'failed' }, 'unfinished', 'failed'],
    ['waiting', {}, 'waiting', 'deciding'],
    ['approved, not applied yet', { last_decision: decision() }, 'ready', 'building'],
    ['edited', { last_decision: decision({ decision: 'edit' }) }, 'drafting', 'saving'],
    [
      'edited before, and waiting again',
      { version: 2, last_decision: decision({ decision: 'edit', state: 'done' }) },
      'waiting',
      'deciding',
    ],
    ['declined, not applied yet', { last_decision: decision({ decision: 'decline' }) }, undefined, 'declined'],
    ['stopped halfway', { last_decision: decision({ state: 'failed' }) }, 'unfinished', 'halfway'],
    ['building', { status: 'approved', last_decision: decision() }, 'ready', 'building'],
    ['ready', { status: 'ready_to_apply', last_decision: decision({ state: 'done' }) }, 'ready', 'ready'],
    [
      'ready, without the email',
      { status: 'ready_to_apply', last_decision: decision({ state: 'failed' }) },
      'unfinished',
      'halfway',
    ],
    ['in the mail drafts', { status: 'email_drafted' }, 'ready', 'ready'],
    [
      'applied for',
      { status: 'ready_to_apply', applied_at: '2026-12-23T10:00:00Z' },
      undefined,
      'applied',
    ],
    ['declined', { status: 'declined' }, undefined, 'declined'],
    ['expired', { status: 'expired' }, undefined, 'expired'],
  ])('%s', (_, changes, group, stage) => {
    expect(groupOf(of(changes))).toBe(group)
    expect(stageOf(of(changes))).toBe(stage)
  })
})

test('waiting keeps the order of the API, the others start with the latest', () => {
  const queue = groupQueue([
    of({ id: 1, created_at: '2026-12-21T08:00:00Z' }),
    of({ id: 2, created_at: '2026-12-23T08:00:00Z' }),
    of({ id: 3, status: 'drafting', created_at: '2026-12-21T08:00:00Z' }),
    of({ id: 4, status: 'drafting', created_at: '2026-12-23T08:00:00Z' }),
  ])
  expect(queue.waiting.map(({ id }) => id)).toEqual([1, 2])
  expect(queue.drafting.map(({ id }) => id)).toEqual([4, 3])
})

test('after one comes the one below it, and after the last the first', () => {
  const queue = groupQueue([of({ id: 1 }), of({ id: 2 }), of({ id: 3 })])
  const after = (id: number) => nextWaiting(queue, id)?.id
  expect([after(1), after(2), after(3), after(9)]).toEqual([2, 3, 1, 1])
  expect(nextWaiting(groupQueue([of({ id: 1 })]), 1)).toBeUndefined()
})
