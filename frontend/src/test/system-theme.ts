import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** jsdom has no matchMedia. Returns a way to change the system's theme. */
export function stubSystemTheme(initial: 'light' | 'dark') {
  const query = Object.assign(new EventTarget(), { matches: initial === 'dark' })
  vi.stubGlobal('matchMedia', () => query)
  return (theme: 'light' | 'dark') => {
    query.matches = theme === 'dark'
    act(() => {
      query.dispatchEvent(new Event('change'))
    })
  }
}
