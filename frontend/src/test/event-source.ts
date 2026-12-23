import type { ChangeType } from '@/api/query-client'

/** Stands in for the browser's EventSource, which jsdom doesn't have. */
export class FakeEventSource extends EventTarget {
  static opened: FakeEventSource[] = []

  /** The newest one. */
  static get last(): FakeEventSource {
    const source = FakeEventSource.opened.at(-1)
    if (!source) throw new Error('no EventSource was opened')
    return source
  }

  static get open(): FakeEventSource[] {
    return FakeEventSource.opened.filter((source) => !source.closed)
  }

  readonly url: string
  closed = false

  constructor(url: string) {
    super()
    this.url = url
    FakeEventSource.opened.push(this)
  }

  close(): void {
    this.closed = true
  }

  /** As the browser does: nothing is delivered after close(). */
  emit(type: 'open' | 'error' | 'resync' | ChangeType): void {
    if (!this.closed) this.dispatchEvent(new MessageEvent(type, { data: '{}' }))
  }
}
