import { describe, expect, test } from 'vitest'
import { detail } from '@/test/applications'
import { chooseField, editField, editsOf, moveDraft, problemOf, refuse, startDraft } from './drafts'

const P1 = 'I built a search service in Python.'
const P2 = 'It answers in under a second.'
const P3 = 'I also ran it on Kubernetes for two years.'
const P4 = 'I would like to talk about it.'
const PROJECTS = [
  { title: 'Search Service', bullets: ['Built search with Python', 'Cut latency by 30%'] },
  { title: 'Data Pipeline', bullets: ['Loaded data nightly'] },
]

const version = (n: number, paragraphs: string[], projects = PROJECTS) =>
  detail({
    version: n,
    documents: { cover_letter_paragraphs: paragraphs, resume_projects: projects },
  })
const first = version(1, [P1, P2, P3, P4])
const texts = (draft: ReturnType<typeof startDraft>) => draft.fields.map(({ text }) => text)
const asks = (draft: ReturnType<typeof startDraft>) =>
  draft.fields.flatMap(({ label, theirs }) => (theirs === undefined ? [] : [[label, theirs]]))

test('a claim taken out in another tab stays out when I go on with my text', () => {
  const mine = editField(startDraft(first), 0, 'I built a search service in Python and FastAPI.')
  // Meanwhile tab A took the unsupported claim out, and saved.
  const moved = moveDraft(mine, version(2, [P1, P2, 'I also ran it for two years.', P4]))
  expect(moved.version).toBe(2)
  expect(editsOf(moved)).toEqual({
    cover_letter_paragraphs: [
      'I built a search service in Python and FastAPI.',
      P2,
      'I also ran it for two years.',
      P4,
    ],
  })
  expect(asks(moved)).toEqual([])
  expect(moved.taken).toEqual(['Paragraph 3'])
})

describe('a paragraph that both changed', () => {
  const mine = editField(startDraft(first), 2, 'I ran it on Kubernetes at university.')
  const moved = moveDraft(mine, version(2, ['Hello.', P2, 'I also ran it for two years.', P4]))

  test('asks, with both texts, and is not saved before the answer', () => {
    expect(asks(moved)).toEqual([['Paragraph 3', 'I also ran it for two years.']])
    expect(texts(moved).slice(0, 4)).toEqual([
      'Hello.',
      P2,
      'I ran it on Kubernetes at university.',
      P4,
    ])
    expect(problemOf(moved)).toBe('Paragraph 3 has two texts. Choose one of them first.')
  })

  test('is the one that was chosen', () => {
    const kept = chooseField(moved, 2, 'mine')
    expect(problemOf(kept)).toBeUndefined()
    expect(texts(kept)[2]).toBe('I ran it on Kubernetes at university.')
    const taken = chooseField(moved, 2, 'theirs')
    expect(texts(taken)[2]).toBe('I also ran it for two years.')
    expect(editsOf(taken)).toBeUndefined()
  })

  test('still asks after a third version', () => {
    const again = moveDraft(moved, version(3, ['Hello.', P2, 'I also ran it for two years.', 'Bye.']))
    expect(asks(again)).toEqual([['Paragraph 3', 'I also ran it for two years.']])
    expect(texts(again)[3]).toBe('Bye.')
  })

  test('does not ask when both wrote the same', () => {
    const same = moveDraft(mine, version(2, [P1, P2, 'I ran it on  Kubernetes at university.', P4]))
    expect(asks(same)).toEqual([])
    expect(editsOf(same)).toBeUndefined()
  })
})

describe('paragraphs that were added, split or taken out in the newer version', () => {
  const mine = editField(startDraft(first), 3, 'Let us talk.')

  test.each([
    ['split', [P1, 'It answers.', 'In under a second.', P3, P4], [P1, 'It answers.', 'In under a second.', P3, 'Let us talk.']],
    ['taken out', [P1, P3, P4], [P1, P3, 'Let us talk.']],
    ['added', ['Dear team,', P1, P2, P3, P4], ['Dear team,', P1, P2, P3, 'Let us talk.']],
  ])('%s: mine stays the paragraph that I changed', (_, theirs, expected) => {
    const moved = moveDraft(mine, version(2, theirs))
    expect(asks(moved)).toEqual([])
    expect(texts(moved).slice(0, expected.length)).toEqual(expected)
    expect(editsOf(moved)).toEqual({ cover_letter_paragraphs: expected })
  })

  test('taken out: the one that I changed asks, and can stay out', () => {
    const moved = moveDraft(mine, version(2, [P1, P2, P3]))
    expect(asks(moved)).toEqual([['Paragraph 4', '']])
    expect(editsOf(chooseField(moved, 3, 'theirs'))).toBeUndefined()
    expect(editsOf(chooseField(moved, 3, 'mine'))).toEqual({
      cover_letter_paragraphs: [P1, P2, P3, 'Let us talk.'],
    })
  })

  test('split: the one that I changed asks, with all of it', () => {
    const edited = editField(startDraft(first), 1, 'It answers at once.')
    const moved = moveDraft(edited, version(2, [P1, 'It answers.', 'In under a second.', P3, P4]))
    expect(asks(moved)).toEqual([['Paragraph 2', 'It answers.\n\nIn under a second.']])
    expect(texts(moved).slice(0, 4)).toEqual([P1, 'It answers at once.', P3, P4])
    expect(editsOf(chooseField(moved, 1, 'theirs'))).toBeUndefined()
  })

  test('one that I took out stays out', () => {
    const without = editField(startDraft(first), 1, '')
    const moved = moveDraft(without, version(2, ['Hello.', P2, P3, P4]))
    expect(editsOf(moved)).toEqual({ cover_letter_paragraphs: ['Hello.', P3, P4] })
  })
})

test('the points of a resume are merged project by project', () => {
  const theirs = [
    { title: 'Search Service', bullets: ['Built search with Python', 'Cut latency by 20%'] },
    { title: 'Data Pipeline', bullets: ['Loaded data every night'] },
  ]
  // The first project is only theirs, the second is both.
  const mine = editField(startDraft(first), 5, 'Loaded data nightly with Airflow')
  const moved = moveDraft(mine, version(2, [P1, P2, P3, P4], theirs))
  expect(moved.taken).toEqual(['Search Service'])
  expect(asks(moved)).toEqual([['Data Pipeline', 'Loaded data every night']])
  expect(editsOf(chooseField(moved, 5, 'mine'))).toEqual({
    resume_bullets: { 'Data Pipeline': ['Loaded data nightly with Airflow'] },
  })
})

test('what the server refused stays with my text, and goes with theirs', () => {
  const refused = refuse(editField(startDraft(first), 0, 'Go.'), [
    { document: 'cover_letter', paragraph: 1, flags: ['Go'] },
  ])
  expect(moveDraft(refused, version(2, [P1, P2, 'New.', P4])).fields[0]?.flags).toEqual(['Go'])
  const asked = moveDraft(refused, version(2, ['Rust.', P2, P3, P4]))
  expect(chooseField(asked, 0, 'mine').fields[0]?.flags).toEqual(['Go'])
  expect(chooseField(asked, 0, 'theirs').fields[0]?.flags).toEqual([])
})
