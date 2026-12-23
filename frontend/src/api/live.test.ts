import { QueryClient, QueryObserver, type QueryMeta } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { FakeEventSource } from '@/test/event-source'
import { ApiError } from './errors'
import { LiveUpdates } from './live'
import type { SessionState } from './session'

const ACTIVE: SessionState = { status: 'active' }
const ENDED: SessionState = { status: 'none', reason: 'ended' }

let queries: QueryClient
let live: LiveUpdates
const checkSession = vi.fn<() => Promise<SessionState>>()
const unsubscribe: (() => void)[] = []

/** A query on screen; the result counts its fetches. */
function onScreen(name: string, meta: QueryMeta = {}) {
  const fetches = vi.fn(() => Promise.resolve(name))
  const observer = new QueryObserver(queries, { queryKey: [name], queryFn: fetches, meta })
  unsubscribe.push(observer.subscribe(() => undefined))
  return fetches
}

const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0) // the longest pause
  checkSession.mockReset().mockResolvedValue(ACTIVE)
  queries = new QueryClient()
  live = new LiveUpdates(queries, checkSession)
})

afterEach(() => {
  live.stop()
  for (const stop of unsubscribe.splice(0)) stop()
  queries.clear()
})

describe('events', () => {
  test('each refetches what depends on it, many at a time as one', async () => {
    const jobs = onScreen('jobs', { refreshOn: ['application'] })
    const scans = onScreen('scans', { refreshOn: ['task'] })
    const profile = onScreen('profile')
    live.start()
    expect(FakeEventSource.last.url).toBe('/api/v1/events')
    FakeEventSource.last.emit('open')
    await settle()
    for (const fetches of [jobs, scans, profile]) fetches.mockClear()

    for (let i = 0; i < 200; i++) FakeEventSource.last.emit('application')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(jobs).toHaveBeenCalledTimes(1)
    expect(scans).not.toHaveBeenCalled()

    FakeEventSource.last.emit('task')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(jobs).toHaveBeenCalledTimes(1)
    expect(scans).toHaveBeenCalledTimes(1)
    expect(profile).not.toHaveBeenCalled()
  })

  test.each(['open', 'resync'] as const)('%s refetches everything on screen', async (event) => {
    const jobs = onScreen('jobs', { refreshOn: ['application'] })
    const profile = onScreen('profile')
    live.start()
    await settle()
    jobs.mockClear()
    profile.mockClear()
    FakeEventSource.last.emit(event)
    await settle()
    expect(jobs).toHaveBeenCalledTimes(1)
    expect(profile).toHaveBeenCalledTimes(1)
  })
})

describe('a stream that fails', () => {
  test('goes no further when the session is gone', async () => {
    live.start()
    FakeEventSource.last.emit('open')
    checkSession.mockResolvedValue(ENDED)
    FakeEventSource.last.emit('error')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(checkSession).toHaveBeenCalledTimes(1)
    expect(FakeEventSource.opened).toHaveLength(1)
    expect(FakeEventSource.open).toHaveLength(0)
  })

  test('is opened again when the session is alive, and then refetches', async () => {
    const jobs = onScreen('jobs')
    live.start()
    FakeEventSource.last.emit('open')
    expect(live.getState()).toBe('live')
    FakeEventSource.last.emit('error')
    expect(live.getState()).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(999)
    expect(FakeEventSource.opened).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(FakeEventSource.opened).toHaveLength(2)
    expect(FakeEventSource.open).toHaveLength(1)
    expect(live.getState()).toBe('reconnecting')
    jobs.mockClear()
    FakeEventSource.last.emit('open')
    await settle()
    expect(live.getState()).toBe('live')
    expect(jobs).toHaveBeenCalledTimes(1)
  })

  test('is tried less and less often, at most every 30 s, while the server is away', async () => {
    const error = ApiError.unreachable()
    checkSession.mockResolvedValue({ status: 'failed', error })
    live.start()
    const pauses: number[] = []
    for (let i = 0; i < 7; i++) {
      const before = Date.now()
      const opened = FakeEventSource.opened.length
      FakeEventSource.last.emit('error')
      while (FakeEventSource.opened.length === opened) await vi.advanceTimersByTimeAsync(500)
      pauses.push((Date.now() - before) / 1000)
    }
    expect(pauses).toEqual([1, 2, 4, 8, 16, 30, 30])
  })

  test('starts over with short pauses once a stream has held', async () => {
    live.start()
    for (let i = 0; i < 4; i++) {
      FakeEventSource.last.emit('error')
      await vi.advanceTimersByTimeAsync(30_000)
    }
    FakeEventSource.last.emit('open')
    await vi.advanceTimersByTimeAsync(10_000)
    const opened = FakeEventSource.opened.length
    FakeEventSource.last.emit('error')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(FakeEventSource.opened).toHaveLength(opened + 1)
  })
})

describe('start and stop', () => {
  test('there is one stream, however often it is started', () => {
    live.start()
    live.start()
    expect(FakeEventSource.open).toHaveLength(1)
  })

  test('stop during a pause cancels the next try', async () => {
    live.start()
    FakeEventSource.last.emit('error')
    await settle()
    live.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeEventSource.opened).toHaveLength(1)
  })

  test('stop while the session is being checked cancels it too', async () => {
    let answer: (state: SessionState) => void = () => undefined
    checkSession.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    live.start()
    FakeEventSource.last.emit('error')
    live.stop()
    live.start()
    answer(ACTIVE)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(FakeEventSource.opened).toHaveLength(2)
    expect(FakeEventSource.open).toHaveLength(1)
  })
})
