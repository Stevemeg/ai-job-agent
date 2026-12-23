/** Edits of an application that are not saved yet (src/lib/kept.ts). */
import type { ApplicationDetail, Edits, FlaggedText } from '@/api/applications'
import { keptStore } from '@/lib/kept'
import { occurrences } from './marks'

/** One text area: a paragraph of the letter, or a project with its points. */
export interface Field {
  kind: 'paragraph' | 'project'
  label: string
  text: string
  /** What the server refused in it, and whether the author says it is true. */
  flags: string[]
  kept: boolean
}

export interface Draft {
  /** The version it was started from, which the server compares. */
  version: number
  fields: Field[]
  /** The fields' texts at the start. */
  original: string[]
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

/** The same edits, on the version that is there now. */
export const moveDraft = (draft: Draft, latest: ApplicationDetail): Draft => ({
  ...draft,
  version: latest.version,
  original: startDraft(latest).original,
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
