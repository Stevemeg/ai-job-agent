import { beforeEach, describe, expect, test, vi } from 'vitest'
import { stubSystemTheme } from '@/test/system-theme'
import { applyTheme, chooseTheme, followSystemTheme, storedTheme } from './theme'

const files = import.meta.glob<string>('../../public/theme.js', {
  query: '?raw',
  import: 'default',
  eager: true,
})
const script = files['../../public/theme.js'] ?? ''
const shown = () => document.documentElement.dataset.theme

beforeEach(() => {
  delete document.documentElement.dataset.theme
})

describe('public/theme.js, which runs before the app', () => {
  test.each([
    [null, 'light', 'light'],
    [null, 'dark', 'dark'],
    ['system', 'dark', 'dark'],
    ['light', 'dark', 'light'],
    ['dark', 'light', 'dark'],
    ['purple', 'dark', 'dark'],
  ] as const)('stored %s on a %s system is %s, as in the app', (stored, system, expected) => {
    stubSystemTheme(system)
    if (stored !== null) localStorage.setItem('theme', stored)

    window.eval(script)
    expect(shown()).toBe(expected)

    delete document.documentElement.dataset.theme
    applyTheme(storedTheme())
    expect(shown()).toBe(expected)
  })
})

test('follows the system only while nothing was chosen', () => {
  const changeSystem = stubSystemTheme('light')
  const stop = followSystemTheme()
  changeSystem('dark')
  expect(shown()).toBe('dark')
  chooseTheme('light')
  changeSystem('dark')
  expect(shown()).toBe('light')
  chooseTheme('system')
  expect(shown()).toBe('dark')
  stop()
  changeSystem('light')
  expect(shown()).toBe('dark')
})

test('works without storage, until the reload', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError')
  })
  expect(storedTheme()).toBe('system')
  chooseTheme('dark')
  expect(shown()).toBe('dark')
})
