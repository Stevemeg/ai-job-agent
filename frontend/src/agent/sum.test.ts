import { describe, expect, test } from 'vitest'
import { agentResult, dispatched } from '@/test/fixtures'
import { sumOf, type Sum } from './sum'
import { explainBoard, troubleOf } from './words'

const read = ({ title, lines }: Sum) => [
  title,
  ...lines.map(({ kind, count, text }) => `${kind} ${count} ${text}`),
]

describe('the sum of a run', () => {
  test('adds up, line by line', () => {
    const sum = sumOf(agentResult())
    expect(read(sum)).toEqual([
      'From 937 jobs to 5 drafts',
      'start 937 jobs score 20 or more and have no draft yet',
      'less 911 are not in your locations',
      'less 6 have a title word you rule out, like “senior”',
      'less 2 are ones to avoid',
      'total 18 are left',
      'less 13 wait, because one run starts 5 at most',
      'total 5 drafts were started',
    ])
    expect(sum.whole).toBe(true)
  })

  test('has no line with a zero, and no "left" where nothing follows it', () => {
    expect(
      read(
        sumOf(
          agentResult({
            considered: 4,
            over_cap: 0,
            excluded: { location: 3, title: 0, memory: 0 },
            dispatched: dispatched(1),
          }),
        ),
      ),
    ).toEqual([
      'From 4 jobs to 1 draft',
      'start 4 jobs score 20 or more and have no draft yet',
      'less 3 are not in your locations',
      'total 1 draft was started',
    ])
  })

  test('counts a draft that was there when the run got to it', () => {
    expect(
      read(
        sumOf(
          agentResult({
            considered: 3,
            over_cap: 0,
            excluded: {},
            dispatched: dispatched(2),
            skipped_existing: 1,
          }),
        ),
      ).slice(1),
    ).toEqual([
      'start 3 jobs score 20 or more and have no draft yet',
      'less 1 had a draft already when it got there',
      'total 2 drafts were started',
    ])
  })

  test('nothing to draft', () => {
    const none = { over_cap: 0, dispatched: [] }
    expect(read(sumOf(agentResult({ ...none, considered: 2, excluded: { location: 2 } })))).toEqual([
      'Nothing to draft this time',
      'start 2 jobs score 20 or more and have no draft yet',
      'less 2 are not in your locations',
      'total 0 drafts were started',
    ])
    expect(sumOf(agentResult({ ...none, considered: 0, excluded: {} })).lines).toEqual([])
  })

  test('without a number shows only what is known', () => {
    const older = sumOf(agentResult({ considered: null, over_cap: null }))
    expect(older.whole).toBe(false)
    expect(read(older)).toEqual([
      '5 drafts were started',
      'known 911 are not in your locations',
      'known 6 have a title word you rule out, like “senior”',
      'known 2 are ones to avoid',
      'known 5 drafts were started',
    ])
    // Numbers that don't add up are not shown as a sum either.
    expect(sumOf(agentResult({ considered: 900 })).whole).toBe(false)
  })

  test('without the settings names no limit', () => {
    expect(read(sumOf(agentResult({ settings: null })))).toEqual(
      expect.arrayContaining([
        'start 937 jobs score high enough and have no draft yet',
        'less 6 have a title word you rule out',
        'less 13 wait, because one run starts only so many',
      ]),
    )
  })
})

test.each([
  ['HTTP 404 (board not found -- renamed or removed token?)', 'page not found'],
  ['HTTP 429 (gave up after 3 attempts)', 'too many requests'],
  ['HTTP 403 (gave up after 3 attempts)', 'it refused the request'],
  ['HTTP 503 (gave up after 3 attempts)', 'an error on its side'],
  ['ReadTimeout: … (gave up after 3 attempts)', 'it took too long'],
  ['ConnectionError: … (gave up after 3 attempts)', 'it could not be reached'],
  ["unexpected response: no 'jobs' list", 'its answer could not be read'],
  ['KeyError: title', 'KeyError: title'],
])('why a board did not answer: %s', (error, words) => {
  expect(explainBoard(error)).toBe(words)
})

test('a run that is tried again says why', () => {
  const run = { state: 'running', attempts: 1, max_attempts: 3 }
  expect(troubleOf({ ...run, detail: 'Task #12 running (attempt 1/3).' })).toBeUndefined()
  expect(
    troubleOf({
      ...run,
      detail: 'Task #12 retrying: attempt 1/3 failed (LLMUnavailableError: no (real) answer).',
    }),
  ).toBe('Attempt 1 of 3 did not finish. The language model could not be reached. It is tried again.')
  expect(
    troubleOf({
      ...run,
      detail: 'Task #12 stalled — waiting for a worker to reclaim (attempt 1/3, lease expired).',
    }),
  ).toMatch(/stopped answering/)
})
