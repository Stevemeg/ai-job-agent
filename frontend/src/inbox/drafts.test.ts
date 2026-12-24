import { describe, expect, test } from 'vitest'
import { detail, PARAGRAPHS } from '@/test/applications'
import { editField, editsOf, keepField, keepsAll, moveDraft, problemOf, refuse, startDraft } from './drafts'

const [FIRST = '', SECOND = ''] = PARAGRAPHS
const draft = () => startDraft(detail())

test('there is a field for every paragraph and every project', () => {
  expect(draft().fields.map(({ label }) => label)).toEqual([
    'Paragraph 1',
    'Paragraph 2',
    'Search Service',
    'Data Pipeline',
  ])
  expect(draft().fields[2]?.text).toBe('Built search with Python\nCut latency by 30%')
})

describe('the edits', () => {
  test('are nothing when nothing changed, also when only spaces did', () => {
    expect(editsOf(draft())).toBeUndefined()
    expect(editsOf(editField(draft(), 0, `  ${FIRST.replace(' ', '\n')} \n`))).toBeUndefined()
  })

  test('are the whole letter, or only the projects that changed', () => {
    expect(editsOf(editField(draft(), 1, 'New end.'))).toEqual({
      cover_letter_paragraphs: [FIRST, 'New end.'],
    })
    expect(editsOf(editField(draft(), 2, 'One\n\n Two  words '))).toEqual({
      resume_bullets: { 'Search Service': ['One', 'Two words'] },
    })
  })

  test('split a paragraph at an empty line, and drop an empty one', () => {
    expect(editsOf(editField(draft(), 0, 'One\nline.\n\nTwo.'))).toEqual({
      cover_letter_paragraphs: ['One line.', 'Two.', SECOND],
    })
    expect(editsOf(editField(draft(), 0, ' '))).toEqual({ cover_letter_paragraphs: [SECOND] })
  })
})

test.each([
  [0, 'a\n\nb\n\nc\n\nd\n\ne\n\nf\n\ng\n\nh', 'A letter has at most 8 paragraphs.'],
  [2, '  ', 'Search Service needs at least one point.'],
  [2, Array.from({ length: 13 }, (_, i) => `${i}`).join('\n'), 'Search Service has more than 12 points.'],
  [1, 'x'.repeat(2001), 'Paragraph 2 has more than 2000 characters in one piece.'],
])('what the server would refuse is said before (%#)', (at, text, problem) => {
  expect(problemOf(draft())).toBeUndefined()
  expect(problemOf(editField(draft(), at, text))).toBe(problem)
})

test('a letter needs a paragraph', () => {
  expect(problemOf(editField(editField(draft(), 0, ''), 1, ''))).toBe(
    'The letter needs at least one paragraph.',
  )
})

describe('a refusal', () => {
  const flag = (paragraph: number, ...flags: string[]) => ({
    document: 'cover_letter' as const,
    paragraph,
    flags,
  })

  test('goes to the field that the paragraph came from', () => {
    // The first field was split in two, so the third paragraph is the second field.
    const split = editField(editField(draft(), 0, 'One.\n\nTwo with Go.'), 1, 'Three with Rust.')
    const refused = refuse(split, [flag(2, 'Go'), flag(3, 'Rust')])
    expect(refused.fields.map(({ flags }) => flags)).toEqual([['Go'], ['Rust'], [], []])
  })

  test('of a resume point goes to its project', () => {
    const refused = refuse(draft(), [{ document: 'resume', project: 'Data Pipeline', flags: ['Go'] }])
    expect(refused.fields[3]?.flags).toEqual(['Go'])
  })

  test('is over when its word is gone', () => {
    const refused = refuse(editField(draft(), 0, 'Go and Rust.'), [flag(1, 'Go', 'Rust')])
    expect(editField(refused, 0, 'Go only.').fields[0]?.flags).toEqual(['Go'])
  })

  test('is accepted only for the words the author has seen', () => {
    const refused = refuse(editField(draft(), 0, 'Go.'), [flag(1, 'Go')])
    expect(keepsAll(refused, [flag(1, 'Go')])).toBe(false)
    const kept = keepField(refused, 0, true)
    expect(keepsAll(kept, [flag(1, 'Go')])).toBe(true)
    expect(keepsAll(kept, [flag(1, 'Go', 'Rust')])).toBe(false)
    expect(keepsAll(kept, [flag(1, 'Go'), flag(2, 'Zig')])).toBe(false)
    // Something new beside it asks again.
    expect(refuse(kept, [flag(1, 'Go', 'Rust')]).fields[0]?.kept).toBe(false)
    expect(refuse(kept, [flag(1, 'Go')]).fields[0]?.kept).toBe(true)
  })
})

test('goes on from a newer version with the same text', () => {
  const edited = editField(draft(), 0, 'Mine.')
  const latest = detail({
    version: 2,
    documents: { cover_letter_paragraphs: ['Theirs.', SECOND], resume_projects: [] },
  })
  const moved = moveDraft(edited, latest)
  expect(moved.version).toBe(2)
  expect(editsOf(moved)?.cover_letter_paragraphs).toEqual(['Mine.', SECOND])
})
