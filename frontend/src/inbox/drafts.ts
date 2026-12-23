/** Edits of an application that are not saved yet (src/lib/kept.ts). */
import type { ApplicationDetail, Edits, FlaggedText } from '@/api/applications'
import { keptStore } from '@/lib/kept'
import { align, whose, type Run } from '@/lib/merge'
import { occurrences } from './marks'

/** One text area: a paragraph of the letter, or a project with its points. */
export interface Field {
  kind: 'paragraph' | 'project'
  label: string
  text: string
  /** What the server refused in it, and whether the author says it is true. */
  flags: string[]
  kept: boolean
  /** The text of a newer version, which changed this one too. The author has
   * to choose. Empty: it was taken out there. */
  theirs?: string
}

export interface Draft {
  /** The version it was started from, which the server compares. */
  version: number
  fields: Field[]
  /** The fields' texts at the start. */
  original: string[]
  /** What the last merge took from the newer version, by label. */
  taken?: string[]
}

const store = keptStore<number, Draft>()
export const useDraft = store.useKept
export const setDraft = store.keep

export function startDraft(application: ApplicationDetail): Draft {
  const { documents } = application
  const fields = [
    ...(documents?.cover_letter_paragraphs ?? []).map((text, i) => ({
      kind: 'paragraph' as const,
      label: `Paragraph ${i + 1}`,
      text,
    })),
    ...(documents?.resume_projects ?? []).map(({ title, bullets }) => ({
      kind: 'project' as const,
      label: title,
      text: bullets.join('\n'),
    })),
  ]
  return {
    version: application.version,
    fields: fields.map((field) => ({ ...field, flags: [], kept: false })),
    original: fields.map(({ text }) => text),
  }
}

/** Whether two texts are the same to the server. */
const sameText = (kind: Field['kind'], a: string, b: string): boolean =>
  JSON.stringify(piecesOf({ kind }, a)) === JSON.stringify(piecesOf({ kind }, b))

/** Texts as one: paragraphs have an empty line between them. */
const joined = (fields: Pick<Field, 'text'>[]): string => fields.map(({ text }) => text).join('\n\n')

interface Moved {
  field: Field
  original: string
  taken: boolean
}

/** Fields that belong together: mine, what they said at the start, and what
 * the newer version has in their place. Usually one of each. */
function moveFields(mine: Field[], base: string[], theirs: Field[]): Moved[] {
  const [first] = mine
  const [latest] = theirs
  const take = theirs.map((field) => ({ field, original: field.text, taken: true }))
  if (!first) return take
  const same = (a: string, b: string) => sameText(first.kind, a, b)
  const [text, before, after] = [joined(mine), base.join('\n\n'), joined(theirs)]
  // One that was never answered is still a question.
  const open = mine.some((field) => field.theirs !== undefined) && !same(text, after)
  const answer = open ? 'ask' : whose(before, text, after, same)
  if (answer === 'theirs') {
    const taken = same(before, text) && !same(before, after)
    return take.map((it) => ({ ...it, taken }))
  }
  const field = { ...first, text, label: latest?.label ?? first.label, theirs: undefined }
  return [{ field: answer === 'ask' ? { ...field, theirs: after } : field, original: after, taken: false }]
}

/** One paragraph in the place of one other is that one, rewritten. */
const inPairs = (run: Run): Run[] =>
  run.base.length === run.latest.length
    ? run.base.map((at, i) => ({ base: [at], latest: run.latest.slice(i, i + 1) }))
    : [run]

/**
 * The same edits, on the version that is there now: what I did not change has
 * its text, what only I changed keeps mine, and what both changed asks.
 * Paragraphs have no names, and one can be split or taken out, so they are
 * lined up by their texts first. A project is found by its title.
 */
export function moveDraft(draft: Draft, latest: ApplicationDetail): Draft {
  const next = startDraft(latest)
  const only = (fields: Field[], kind: Field['kind']) => fields.filter((field) => field.kind === kind)
  const mine = draft.fields.map((field, i) => ({ field, base: draft.original[i] ?? '' }))
  const move = (from: typeof mine, to: Field[]) =>
    moveFields(
      from.map(({ field }) => field),
      from.map(({ base }) => base),
      to,
    )

  const letter = mine.filter(({ field }) => field.kind === 'paragraph')
  const newLetter = only(next.fields, 'paragraph')
  const paragraphs = align(
    letter.map(({ base }) => base),
    newLetter.map(({ text }) => text),
    (a, b) => sameText('paragraph', a, b),
  )
    .flatMap(inPairs)
    .flatMap(({ base, latest: at }) =>
      move(letter.filter((_, i) => base.includes(i)), newLetter.filter((_, i) => at.includes(i))),
    )
  const projects = only(next.fields, 'project').flatMap((project) =>
    move(
      mine.filter(({ field }) => field.kind === 'project' && field.label === project.label),
      [project],
    ),
  )

  const moved = [
    ...paragraphs.map((it, i) => ({ ...it, field: { ...it.field, label: `Paragraph ${i + 1}` } })),
    ...projects,
  ]
  return {
    version: latest.version,
    fields: moved.map(({ field }) => field),
    original: moved.map(({ original }) => original),
    taken: moved.filter(({ taken }) => taken).map(({ field }) => field.label),
  }
}

/** The first field that has two texts. -1: none does. */
export const openQuestion = (draft: Draft): number =>
  draft.fields.findIndex((field) => field.theirs !== undefined)

/** The answer to a field that both changed. It can be edited after that. */
export const chooseField = (draft: Draft, at: number, answer: 'mine' | 'theirs'): Draft => ({
  ...draft,
  fields: draft.fields.map((field, i) => {
    if (i !== at || field.theirs === undefined) return field
    const { theirs, ...rest } = field
    return answer === 'mine' ? rest : { ...rest, text: theirs, flags: [], kept: false }
  }),
})

/** A flag goes away with the word it is about. */
export function editField(draft: Draft, at: number, text: string): Draft {
  return {
    ...draft,
    fields: draft.fields.map((field, i) => {
      if (i !== at) return field
      const flags = field.flags.filter((flag) => occurrences(text, flag).length > 0)
      return { ...field, text, flags, kept: field.kept && flags.length > 0 }
    }),
  }
}

export const keepField = (draft: Draft, at: number, kept: boolean): Draft => ({
  ...draft,
  fields: draft.fields.map((field, i) => (i === at ? { ...field, kept } : field)),
})

/** The server joins what is on several lines (agent/edits.py). */
const oneLine = (text: string): string => text.split(/\s+/).filter(Boolean).join(' ')

/** What the text area holds: paragraphs with an empty line between them, or
 * a project's points, one on each line. */
const piecesOf = ({ kind }: Pick<Field, 'kind'>, text: string): string[] =>
  text
    .split(kind === 'paragraph' ? /\n\s*\n/ : /\n/)
    .map(oneLine)
    .filter(Boolean)

interface Letter {
  /** Its paragraphs, each with the index of its field. */
  paragraphs: { text: string; field: number }[]
  changed: boolean
}

function letterOf({ fields, original }: Draft): Letter {
  const read = (textOf: (field: Field, i: number) => string) =>
    fields.flatMap((field, i) =>
      field.kind === 'paragraph'
        ? piecesOf(field, textOf(field, i)).map((text) => ({ text, field: i }))
        : [],
    )
  const paragraphs = read((field) => field.text)
  const before = read((_, i) => original[i] ?? '')
  const texts = (from: typeof before) => JSON.stringify(from.map(({ text }) => text))
  return { paragraphs, changed: texts(paragraphs) !== texts(before) }
}

function changedProjects({ fields, original }: Draft): { title: string; bullets: string[] }[] {
  return fields.flatMap((field, i) => {
    if (field.kind !== 'project') return []
    const bullets = piecesOf(field, field.text)
    if (JSON.stringify(bullets) === JSON.stringify(piecesOf(field, original[i] ?? ''))) return []
    return [{ title: field.label, bullets }]
  })
}

/** Only what changed. undefined: nothing did. */
export function editsOf(draft: Draft): Edits | undefined {
  const letter = letterOf(draft)
  const projects = changedProjects(draft)
  if (!letter.changed && projects.length === 0) return undefined
  return {
    ...(letter.changed && { cover_letter_paragraphs: letter.paragraphs.map(({ text }) => text) }),
    ...(projects.length > 0 && {
      resume_bullets: Object.fromEntries(projects.map(({ title, bullets }) => [title, bullets])),
    }),
  }
}

const MAX_PARAGRAPHS = 8
const MAX_BULLETS = 12
const MAX_CHARS = 2000

/** What the server would refuse for its form, said about the field it is in. */
export function problemOf(draft: Draft): string | undefined {
  const open = draft.fields[openQuestion(draft)]
  if (open) return `${open.label} has two texts. Choose one of them first.`
  const { paragraphs } = letterOf(draft)
  if (paragraphs.length === 0) return 'The letter needs at least one paragraph.'
  if (paragraphs.length > MAX_PARAGRAPHS) return `A letter has at most ${MAX_PARAGRAPHS} paragraphs.`
  for (const field of draft.fields) {
    const pieces = piecesOf(field, field.text)
    if (field.kind === 'project' && pieces.length === 0) return `${field.label} needs at least one point.`
    if (field.kind === 'project' && pieces.length > MAX_BULLETS) {
      return `${field.label} has more than ${MAX_BULLETS} points.`
    }
    if (pieces.some((piece) => piece.length > MAX_CHARS)) {
      return `${field.label} has more than ${MAX_CHARS} characters in one piece.`
    }
  }
  return undefined
}

/** [index of the field, its flags]. The API counts the paragraphs that were
 * sent, which can be more or fewer than the fields. */
function placeFlags(draft: Draft, flagged: FlaggedText[]): [number, string[]][] {
  const { paragraphs } = letterOf(draft)
  return flagged.map(({ document, paragraph, project, flags }) => [
    document === 'cover_letter'
      ? (paragraphs[(paragraph ?? 0) - 1]?.field ?? -1)
      : draft.fields.findIndex((field) => field.kind === 'project' && field.label === project),
    flags,
  ])
}

/** The draft with what the server refused. What the author keeps stays kept,
 * unless there is something new beside it. */
export function refuse(draft: Draft, flagged: FlaggedText[]): Draft {
  const placed = placeFlags(draft, flagged)
  return {
    ...draft,
    fields: draft.fields.map((field, i) => {
      const flags = [...new Set(placed.flatMap(([at, found]) => (at === i ? found : [])))]
      const known = flags.every((flag) => field.flags.includes(flag))
      return { ...field, flags, kept: field.kept && known && flags.length > 0 }
    }),
  }
}

/** Whether the author has said of every one of these that it is true. */
export const keepsAll = (draft: Draft, flagged: FlaggedText[]): boolean =>
  placeFlags(draft, flagged).every(([at, flags]) => {
    const field = draft.fields[at]
    return field?.kept === true && flags.every((flag) => field.flags.includes(flag))
  })
