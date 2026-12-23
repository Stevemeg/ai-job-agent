import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, vi } from 'vitest'
import { queryClient } from '@/api/query-client'
import { resetSession } from '@/api/session'
import { server } from './server'

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  server.resetHandlers()
  resetSession()
  queryClient.clear()
  localStorage.clear()
})

afterAll(() => {
  server.close()
})
