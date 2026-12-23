import { HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'
import { problem } from '@/test/server'
import { ApiError, errorFromResponse, retryAfterSeconds } from './errors'

describe('errorFromResponse', () => {
  test('carries everything a problem can say', async () => {
    const error = await errorFromResponse(
      problem(409, 'This job already has an application.', {
        application_id: 7,
        flags: [{ document: 'cover_letter', paragraph: 3, flags: ['Google'] }],
        errors: [{ loc: ['body', 'text'], msg: 'Field required', type: 'missing' }],
        headers: { 'retry-after': '12' },
      }),
    )
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 409,
      title: 'Title 409',
      detail: 'This job already has an application.',
      message: 'This job already has an application.',
      applicationId: 7,
      flags: [{ document: 'cover_letter', paragraph: 3, flags: ['Google'] }],
      errors: [{ loc: ['body', 'text'], msg: 'Field required', type: 'missing' }],
      retryAfterS: 12,
      unreachable: false,
    })
  })

  test('has empty lists when the problem has none', async () => {
    const error = await errorFromResponse(problem(404, 'No such job.'))
    expect(error).toMatchObject({ errors: [], flags: [], applicationId: undefined })
  })

  test('a 5xx that is not a problem comes from a proxy: the API is not there', async () => {
    const error = await errorFromResponse(new HttpResponse('Bad gateway', { status: 502 }))
    expect(error).toMatchObject({ status: 0, unreachable: true })
  })

  test('a 5xx of the API itself keeps its status', async () => {
    const error = await errorFromResponse(problem(503, 'The database is down.'))
    expect(error).toMatchObject({ status: 503, detail: 'The database is down.', unreachable: false })
  })

  test.each(['{"nope": 1}', 'not json'])('survives a broken problem: %s', async (body) => {
    const response = new HttpResponse(body, {
      status: 400,
      headers: { 'content-type': 'application/problem+json' },
    })
    expect(await errorFromResponse(response)).toMatchObject({ status: 400, detail: 'HTTP 400' })
  })
})

describe('retryAfterSeconds', () => {
  const now = Date.parse('2026-12-23T10:00:00Z')

  test.each([
    ['30', 30],
    ['0', 0],
    ['-5', 0],
    ['1.2', 2],
    ['Wed, 23 Dec 2026 10:01:30 GMT', 90],
    ['Wed, 23 Dec 2026 09:00:00 GMT', 0],
    ['soon', undefined],
    ['', undefined],
    [null, undefined],
  ])('%s is %s', (header, seconds) => {
    expect(retryAfterSeconds(header, now)).toBe(seconds)
  })
})
