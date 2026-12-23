import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** jsdom has no matchMedia. Returns a way to change the system's theme. The
 * screen is a desktop's, unless `phone`. */
export function stubSystemTheme(initial: 'light' | 'dark', { phone = false } = {}) {
  const query = Object.assign(new EventTarget(), { matches: initial === 'dark' })
  const narrow = Object.assign(new EventTarget(), { matches: phone })
  vi.stubGlobal('matchMedia', (asked: string) =>
    asked.includes('prefers-color-scheme') ? query : narrow,
  )
  return (theme: 'light' | 'dark') => {
    query.matches = theme === 'dark'
    act(() => {
      query.dispatchEvent(new Event('change'))
    })
  }
}
