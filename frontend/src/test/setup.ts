import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { live } from '@/api/live'
import { queryClient } from '@/api/query-client'
import { resetSession } from '@/api/session'
import { forgetDrafts } from '@/inbox/drafts'
import { FakeEventSource } from './event-source'
import { stubSystemTheme } from './system-theme'
import { server } from './server'

// A busy machine is slow, not wrong.
configure({ asyncUtilTimeout: 5000 })

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
})

beforeEach(() => {
  FakeEventSource.opened = []
  vi.stubGlobal('EventSource', FakeEventSource)
  stubSystemTheme('light')
  // jsdom has no layout, and no modal dialogs.
  vi.stubGlobal('scrollTo', () => undefined)
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
  }
})

afterEach(() => {
  cleanup()
  live.stop()
  vi.useRealTimers()
  server.resetHandlers()
  resetSession()
  forgetDrafts()
  queryClient.clear()
  localStorage.clear()
})

afterAll(() => {
  server.close()
})
