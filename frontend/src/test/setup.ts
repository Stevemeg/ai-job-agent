import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest'
import { live } from '@/api/live'
import { queryClient } from '@/api/query-client'
import { resetSession } from '@/api/session'
import { FakeEventSource } from './event-source'
import { stubSystemTheme } from './system-theme'
import { server } from './server'

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
})

beforeEach(() => {
  FakeEventSource.opened = []
  vi.stubGlobal('EventSource', FakeEventSource)
  stubSystemTheme('light')
})

afterEach(() => {
  cleanup()
  live.stop()
  vi.useRealTimers()
  server.resetHandlers()
  resetSession()
  queryClient.clear()
  localStorage.clear()
})

afterAll(() => {
  server.close()
})
