import { act } from '@testing-library/react'
import { vi } from 'vitest'

/** jsdom has no matchMedia. Returns a way to change the system's theme. The
 * screen is a desktop's, unless `phone`. */
export function stubSystemTheme(initial: 'light' | 'dark', { phone = false } = {}) {
  const query = Object.assign(new EventTarget(), { matches: initial === 'dark' })
  const width = phone ? 24 : 90
  vi.stubGlobal('matchMedia', (asked: string) => {
    if (asked.includes('prefers-color-scheme')) return query
    const [, operator, rem] = /width (<|>=) ([\d.]+)rem/.exec(asked) ?? []
    if (!operator) throw new Error(`the stub doesn't know ${asked}`)
    const matches = operator === '<' ? width < Number(rem) : width >= Number(rem)
    return Object.assign(new EventTarget(), { matches })
  })
  return (theme: 'light' | 'dark') => {
    query.matches = theme === 'dark'
    act(() => {
      query.dispatchEvent(new Event('change'))
    })
  }
}
