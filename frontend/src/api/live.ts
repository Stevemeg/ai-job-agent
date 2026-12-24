/**
 * Live updates: one EventSource per tab on GET /v1/events. An event says only
 * which row changed, so the queries that depend on it are fetched again.
 *
 * Nothing is kept for a client that is away, so whatever is on screen is
 * refetched each time the stream opens, and on `resync`.
 *
 * EventSource hides the HTTP status, and gives up for good after anything but
 * a 200. So this doesn't rely on its reconnecting: on any error it closes the
 * stream, asks whether the session is still there (if not, the session store
 * sends the user to the login), and opens a new one after a pause.
 *
 * None of it counts as activity in the session (refetchInBackground).
 */
import type { QueryClient } from '@tanstack/react-query'
import { queryClient, refetchInBackground, type ChangeType } from './query-client'
import type { paths } from './schema'
import { checkSession, type SessionState } from './session'

export type LiveState = 'connecting' | 'live' | 'reconnecting'

const EVENTS = '/v1/events' satisfies keyof paths
const CHANGES: readonly ChangeType[] = ['task', 'application', 'tracker', 'memory']
/** One statement can change hundreds of rows: collect before refetching. */
const COLLECT_MS = 250
const FIRST_DELAY_MS = 1_000
const MAX_DELAY_MS = 30_000
/** A stream that ends sooner than this counts as another failure. */
const STABLE_MS = 10_000

export class LiveUpdates {
  private readonly queries: QueryClient
  private readonly checkSession: () => Promise<SessionState>
  private readonly listeners = new Set<() => void>()
  private state: LiveState = 'connecting'
  private source: EventSource | undefined
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private collectTimer: ReturnType<typeof setTimeout> | undefined
  private readonly changed = new Set<ChangeType>()
  private failures = 0
  private openedAt: number | undefined

  constructor(queries: QueryClient, checkSession: () => Promise<SessionState>) {
    this.queries = queries
    this.checkSession = checkSession
  }

  readonly getState = (): LiveState => this.state

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  start(): void {
    if (this.source || this.reconnectTimer) return
    this.failures = 0
    this.set('connecting')
    this.connect()
  }

  stop(): void {
    this.close()
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    clearTimeout(this.collectTimer)
    this.collectTimer = undefined
    this.changed.clear()
  }

  private set(state: LiveState): void {
    if (state === this.state) return
    this.state = state
    for (const listener of this.listeners) listener()
  }

  private close(): void {
    this.source?.close()
    this.source = undefined
  }

  private connect(): void {
    this.reconnectTimer = undefined
    const source = new EventSource(`/api${EVENTS}`)
    this.source = source
    source.addEventListener('open', () => {
      this.openedAt = Date.now()
      this.set('live')
      this.refetchAll()
    })
    source.addEventListener('resync', () => {
      this.refetchAll()
    })
    for (const type of CHANGES) {
      source.addEventListener(type, () => {
        this.refetchFor(type)
      })
    }
    source.addEventListener('error', () => {
      void this.recover(source)
    })
  }

  private async recover(failed: EventSource): Promise<void> {
    if (this.source !== failed) return // stopped, or already being replaced
    failed.close()
    if (this.openedAt !== undefined && Date.now() - this.openedAt >= STABLE_MS) this.failures = 0
    this.openedAt = undefined
    this.set('reconnecting')
    const session = await this.checkSession()
    if (this.source !== failed) return
    this.source = undefined
    if (session.status === 'none') return // the login page takes over
    const longest = Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** this.failures)
    this.failures += 1
    // Up to half of it at random, so that tabs don't all return at once.
    this.reconnectTimer = setTimeout(
      () => {
        this.connect()
      },
      longest * (1 - Math.random() / 2),
    )
  }

  private refetchAll(): void {
    refetchInBackground(this.queries)
  }

  private refetchFor(type: ChangeType): void {
    this.changed.add(type)
    this.collectTimer ??= setTimeout(() => {
      this.collectTimer = undefined
      const changed = new Set(this.changed)
      this.changed.clear()
      refetchInBackground(
        this.queries,
        (query) => query.meta?.refreshOn?.some((on) => changed.has(on)) ?? false,
      )
    }, COLLECT_MS)
  }
}

/** This tab's stream. The app shell starts and stops it. */
export const live = new LiveUpdates(queryClient, () => checkSession({ background: true }))
