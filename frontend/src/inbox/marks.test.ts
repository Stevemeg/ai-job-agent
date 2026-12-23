import { describe, expect, test } from 'vitest'
import { point } from '@/test/applications'
import { occurrences, segments, sentenceOf } from './marks'

/** The text with its marks written out: "a [b] c". */
const marked = (text: string, ...points: Parameters<typeof segments>[1]) =>
  segments(text, points)
    .map(({ text: part, tone }) =>
      tone === 'unsupported' ? `[${part}]` : tone === 'posting' ? `<${part}>` : part,
    )
    .join('')

describe('a flag', () => {
  test('is marked wherever it stands', () => {
    expect(marked('Kubernetes, and again Kubernetes.', point())).toBe(
      '[Kubernetes], and again [Kubernetes].',
    )
  })

  test('is not found inside another word', () => {
    expect(marked('A fragment of RAG, not RAGtime', point({ text: 'RAG' }))).toBe(
      'A fragment of [RAG], not RAGtime',
    )
  })

  test('has to be written the same way', () => {
    expect(marked('with spark and Sparks', point({ text: 'Spark' }))).toBe('with spark and Sparks')
  })

  test.each([
    ['C++', 'I write C++ and C.', 'I write [C++] and C.'],
    ['.NET', 'on .NET 8', 'on [.NET] 8'],
    ['Node.js', 'Nodexjs, Node.js', 'Nodexjs, [Node.js]'],
    ['(a+)+$', 'the pattern (a+)+$ itself', 'the pattern [(a+)+$] itself'],
  ])('%s is text, not a pattern', (text, letter, expected) => {
    expect(marked(letter, point({ text }))).toBe(expected)
  })

  test('is a number with or without its separators', () => {
    expect(marked('40,000 users, 40000 more', point({ text: '40000' }))).toBe(
      '[40,000] users, [40000] more',
    )
    expect(marked('from 140,000 to 40,000,000', point({ text: '40000' }))).toBe(
      'from 140,000 to 40,000,000',
    )
    expect(marked('30% of 30', point({ text: '30%' }))).toBe('[30%] of 30')
  })

  test('that is not there, or empty, marks nothing', () => {
    expect(marked('Some text', point({ text: 'Terraform' }), point({ text: '' }))).toBe('Some text')
    expect(occurrences('Some text', '')).toEqual([])
  })
})

describe('a claim', () => {
  const claim = (text: string) => point({ kind: 'claim', text })
  const letter = 'I built the search. At Example Labs I led a team of nine engineers. We shipped it.'

  test('marks the one sentence that holds it', () => {
    expect(marked(letter, claim('Led a team of nine engineers at Example Labs'))).toBe(
      'I built the search. [At Example Labs I led a team of nine engineers.] We shipped it.',
    )
  })

  test('that fits no sentence marks nothing', () => {
    expect(marked(letter, claim('Has ten years of experience in finance'))).toBe(letter)
    expect(marked(letter, claim('Managed people and budgets at Example Labs'))).toBe(letter)
  })

  test('that fits two sentences marks nothing', () => {
    const twice = 'I led a team of nine. Before that I led a team of nine too.'
    expect(marked(twice, claim('Led a team of nine'))).toBe(twice)
  })

  test('with another number marks nothing', () => {
    const text = 'I served 40,000 users every day with one small service.'
    expect(sentenceOf(text, 'Served 50,000 users every day with one small service')).toBeUndefined()
    expect(sentenceOf(text, 'Served 40000 users every day with one small service')).toBeDefined()
  })

  test('of a single word marks nothing', () => {
    expect(marked(letter, claim('Engineers'))).toBe(letter)
  })
})

test('a name from the posting stays one inside a marked sentence', () => {
  expect(
    marked(
      'I ran the Orbit platform for years. Then I left.',
      point({ kind: 'claim', text: 'Ran the Orbit platform for years' }),
      point({ kind: 'posting_name', text: 'Orbit' }),
    ),
  ).toBe('[I ran the ]<Orbit>[ platform for years.] Then I left.')
})

test('the pieces are the text again', () => {
  const text = '  Spaces, “quotes”, ünïcode 🎉 and Kubernetes\u00a0stay.  '
  const pieces = segments(text, [point(), point({ kind: 'claim', text: 'spaces quotes stay' })])
  expect(pieces.map((piece) => piece.text).join('')).toBe(text)
})
