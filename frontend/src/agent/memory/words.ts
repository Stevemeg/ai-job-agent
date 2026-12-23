/** A memory as a sentence, and why it is there. */
import type { Memory, MemoryKind } from '@/api/memory'
import { formatDay } from '@/lib/format'
import { quoted } from '@/lib/words'

export const KINDS: { kind: MemoryKind; label: string; field: string }[] = [
  { kind: 'company_avoid', label: 'Avoid a company', field: 'Company' },
  { kind: 'title_avoid', label: 'Avoid a word in titles', field: 'Word' },
  { kind: 'company_prefer', label: 'Prefer a company', field: 'Company' },
  { kind: 'title_prefer', label: 'Prefer a word in titles', field: 'Word' },
  { kind: 'location_prefer', label: 'Prefer a place', field: 'Place' },
  { kind: 'note', label: 'Keep a note', field: 'Note' },
]

export const isPreference = (kind: string): boolean => kind.endsWith('_prefer')

/** What to show and to type: a company's name, not the slug it is stored by. */
export const valueOf = (memory: Memory): string => memory.display_value ?? memory.value

export function sentenceOf(memory: Memory): string {
  const value = valueOf(memory)
  switch (memory.kind) {
    case 'company_avoid':
      return `Avoid ${value}`
    case 'title_avoid':
      return `Avoid titles with ${quoted(value)}`
    case 'company_prefer':
      return `Prefer jobs at ${value}`
    case 'title_prefer':
      return `Prefer titles with ${quoted(value)}`
    case 'location_prefer':
      return value.toLowerCase() === 'remote' ? 'Prefer remote jobs' : `Prefer jobs in ${value}`
    default:
      return value
  }
}

/** One of the user's decisions, as the server wrote it down. */
export interface Decision {
  key: string
  approved: boolean
  application: number | undefined
  title: string
  company: string
  reason: string | undefined
  day: string | undefined
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined
const number = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined

function decisionsIn(evidence: Memory['evidence'], side: 'approved' | 'declined'): Decision[] {
  const list: unknown = evidence?.[side]
  if (!Array.isArray(list)) return []
  return list.map((item: unknown, i) => {
    const it = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>
    const decided = text(it.decided_at)
    return {
      key: `${side}-${number(it.approval_id) ?? i}`,
      approved: side === 'approved',
      application: number(it.application_id),
      title: text(it.title) ?? 'A job',
      company: text(it.company_display) ?? text(it.company) ?? '',
      reason: text(it.reason),
      day: decided && formatDay(decided),
    }
  })
}

/** Those behind a memory: the ones that count for it first. */
export function decisionsOf({ kind, evidence }: Memory): Decision[] {
  const declined = decisionsIn(evidence, 'declined')
  const approved = decisionsIn(evidence, 'approved')
  return isPreference(kind) ? [...approved, ...declined] : [...declined, ...approved]
}

/** "You declined 2 of its drafts and approved none" */
export function countsOf(memory: Memory): string {
  const decisions = decisionsOf(memory)
  const approved = decisions.filter((it) => it.approved).length
  const declined = decisions.length - approved
  const of = memory.kind.startsWith('company_') ? ' of its drafts' : ''
  const said = (count: number) => (count === 0 ? 'none' : String(count))
  return isPreference(memory.kind)
    ? `You approved ${said(approved)}${of} and declined ${said(declined)}`
    : `You declined ${said(declined)}${of} and approved ${said(approved)}`
}
