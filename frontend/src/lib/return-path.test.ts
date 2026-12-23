import { describe, expect, test } from 'vitest'
import { HOME, loginPath, safeReturnPath } from './return-path'

const ORIGIN = 'https://localhost'

const HOSTILE = [
  '//evil.example',
  '//evil.example/status',
  '///evil.example',
  '/\\evil.example',
  '\\\\evil.example',
  '/\t/evil.example',
  '/\n/evil.example',
  '\t//evil.example',
  ' //evil.example',
  '/.//evil.example',
  '/..//evil.example',
  '/status/..//evil.example',
  '/%2e//evil.example',
  'https://evil.example',
  'https:evil.example',
  'https:/evil.example',
  'http://localhost/status',
  'https://localhost@evil.example/',
  'https://localhost.evil.example/',
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  ' javascript:alert(1)',
  'java\nscript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'blob:https://localhost/x',
  '//',
  'http://',
  'status',
  '?next=/status',
  '',
]

describe('safeReturnPath', () => {
  test.each(HOSTILE)('refuses %j', (next) => {
    expect(safeReturnPath(next, ORIGIN)).toBe(HOME)
  })

  test('without a value goes home', () => {
    expect(safeReturnPath(null, ORIGIN)).toBe(HOME)
  })

  test.each(['/login', '/login?next=/login', '/x/../login'])('not back to the login: %s', (next) => {
    expect(safeReturnPath(next, ORIGIN)).toBe(HOME)
  })

  test.each([
    ['/', '/'],
    ['/status', '/status'],
    ['/jobs/7?tab=letter#top', '/jobs/7?tab=letter#top'],
    ['/jobs?q=https://example.com//x', '/jobs?q=https://example.com//x'],
    ['/a/../status', '/status'],
  ])('keeps %s', (next, path) => {
    expect(safeReturnPath(next, ORIGIN)).toBe(path)
  })

  test('whatever it returns stays on this origin when read again', () => {
    for (const next of HOSTILE) {
      const path = safeReturnPath(next, ORIGIN)
      expect(path).toMatch(/^\/(?!\/)/)
      expect(new URL(path, ORIGIN).origin).toBe(ORIGIN)
    }
  })
})

describe('loginPath', () => {
  test('carries the page, encoded', () => {
    expect(loginPath({ pathname: '/jobs/7', search: '?a=1&b=2', hash: '#c' })).toBe(
      '/login?next=%2Fjobs%2F7%3Fa%3D1%26b%3D2%23c',
    )
  })

  test('says nothing about the page one lands on anyway', () => {
    expect(loginPath({ pathname: '/status', search: '', hash: '' })).toBe('/login')
  })
})
