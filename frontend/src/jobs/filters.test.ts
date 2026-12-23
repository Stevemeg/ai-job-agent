import { describe, expect, test } from 'vitest'
import { DEFAULTS, readFilters, toRequest, writeFilters, type Filters } from './filters'

const read = (query: string) => readFilters(new URLSearchParams(query))

test('the plain address has the defaults, and the defaults the plain address', () => {
  expect(read('')).toEqual(DEFAULTS)
  expect(writeFilters(DEFAULTS)).toBe('')
})

test('what is written is read again', () => {
  const filters: Filters = {
    text: 'ai & données #1',
    from: 0,
    application: 'none',
    mine: false,
    page: 3,
  }
  expect(read(writeFilters(filters))).toEqual(filters)
})

describe('an address that somebody made up', () => {
  test.each([
    'from=-5&page=0&application=robbed&places=x',
    'from=NaN&page=1e9&application=',
    'from=&page=2.5',
    "from=20'--&page=../../",
  ])('%s has the defaults', (query) => {
    expect(read(query)).toEqual(DEFAULTS)
  })

  test('has limits', () => {
    expect(read('from=999&page=999999')).toMatchObject({ from: 100, page: 100_000 })
    expect(read(`q=${'x'.repeat(5000)}`).text).toHaveLength(200)
  })
})

test('asks the API only for what was set', () => {
  expect(toRequest(DEFAULTS)).toEqual({
    min_score: 20,
    location_eligible: true,
    limit: 8,
    offset: 0,
  })
  expect(
    toRequest({ text: ' ml ', from: 0, application: 'awaiting_approval', mine: false, page: 3 }),
  ).toEqual({ q: 'ml', application_state: 'awaiting_approval', limit: 8, offset: 16 })
})
