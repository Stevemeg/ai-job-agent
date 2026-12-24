import { describe, expect, test } from 'vitest'

const styles = import.meta.glob<string>('./*.css', { query: '?raw', import: 'default', eager: true })
const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.*', '!../api/schema.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

const tokens = styles['./tokens.css'] ?? ''
const mapping = styles['./index.css'] ?? ''
const [light = '', dark = ''] = tokens.split(":root[data-theme='dark']")
const names = (css: string) => [...css.matchAll(/^\s*(--[\w-]+):/gm)].map((match) => match[1])

/** What only tokens.css may decide. */
const LITERALS: [string, RegExp][] = [
  ['a color', /#[0-9a-f]{3,8}\b(?!["'`]?>)|\b(?:rgba?|hsla?|oklch|oklab)\(/i],
  ['an arbitrary length', /\[[^\]\s]*\d(?:px|rem|em)\b[^\]]*\]/],
  ['a theme (a dark: variant)', /\bdark:[a-z[]/],
  ['an inline style, which the CSP blocks', /\bstyle=\{/],
]

describe('design tokens', () => {
  test('the dark theme redefines every color and nothing else', () => {
    const colors = light.slice(light.indexOf('color, light'))
    expect(names(colors).length).toBeGreaterThan(10)
    expect(names(dark)).toEqual(names(colors))
  })

  test('the Tailwind theme only points at tokens that exist', () => {
    const used = [...mapping.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1])
    expect(used.length).toBeGreaterThan(30)
    expect(names(tokens)).toEqual(expect.arrayContaining(used))
    expect(mapping).not.toMatch(/oklch|#[0-9a-f]{3}/i)
  })

  test.each(LITERALS)('no component sets %s itself', (_, literal) => {
    expect(Object.keys(sources).length).toBeGreaterThan(5)
    const offenders = Object.entries(sources).flatMap(([file, code]) => {
      const found = literal.exec(code)
      return found ? [`${file}: ${found[0]}`] : []
    })
    expect(offenders).toEqual([])
  })
})
