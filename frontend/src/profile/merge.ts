/**
 * My changes and a profile that was saved since I started: what I did not
 * touch is the newer one's, what only I changed stays mine, and what both
 * changed is a question. Entries have no names of their own in the profile, so
 * they are lined up by what they say first.
 */
import type { Skill, StoredProfile } from '@/api/profile'
import { align, whose } from '@/lib/merge'
import type { Answer } from '@/components/two-texts'
import {
  clean,
  contactId,
  entryId,
  fieldId,
  linesOf,
  nextKey,
  startForm,
  type Contact,
  type Entry,
  type Form,
  type Question,
  type Section,
  type Unsaved,
} from './form'

type FieldsOf<E> = Extract<{ [K in keyof E]: E[K] extends string ? K : never }[keyof E], string>

interface Kind<E extends Entry> {
  section: Section
  /** What its fields are called on the page. */
  labels: Record<FieldsOf<E>, string>
  /** What this entry is called. */
  nameOf: (entry: E) => string
}

export const CONTACT: Record<keyof Contact, string> = {
  name: 'Name',
  email: 'Email',
  phone: 'Phone',
  linkedin: 'LinkedIn',
  github: 'GitHub',
}

const KINDS: { [S in Section]: Kind<Form[S][number]> } = {
  education: {
    section: 'education',
    labels: { degree: 'Degree', college: 'College', years: 'Years', cgpa: 'Grade' },
    nameOf: ({ degree, college }) => clean(degree) || clean(college) || 'Education',
  },
  experience: {
    section: 'experience',
    labels: { title: 'Title', company: 'Company', dates: 'Dates', location: 'Place', points: 'What you did' },
    nameOf: ({ title, company }) => [title, company].map(clean).filter(Boolean).join(', ') || 'A job',
  },
  projects: {
    section: 'projects',
    labels: { title: 'Title', duration: 'Dates', points: 'What you did' },
    nameOf: ({ title }) => clean(title) || 'A project',
  },
}

/** Points are the same with other spaces, bullets or empty lines. */
const sameText = (a: string, b: string): boolean => linesOf(a).join('\n') === linesOf(b).join('\n')

const fieldsOf = <E extends Entry>({ labels }: Kind<E>) => Object.keys(labels) as FieldsOf<E>[]
const textOf = <E extends Entry>(entry: E, field: FieldsOf<E>): string => entry[field] as string

const same = <E extends Entry>(kind: Kind<E>, a: E, b: E): boolean =>
  fieldsOf(kind).every((field) => sameText(textOf(a, field), textOf(b, field)))

/** Whether it can be the same entry, rewritten: something in it still is. */
const alike = <E extends Entry>(kind: Kind<E>, a: E, b: E): boolean =>
  fieldsOf(kind).some((field) => {
    const text = clean(textOf(a, field)).toLowerCase()
    return text !== '' && text === clean(textOf(b, field)).toLowerCase()
  })

/** All of it, to compare it with nothing. */
const summary = <E extends Entry>(kind: Kind<E>, entry: E): string =>
  fieldsOf(kind)
    .map((field) => textOf(entry, field).trim())
    .filter(Boolean)
    .join('\n')

/** [an entry of the old profile, what it is in the new one], in the new one's
 * order. One side is missing for what was added or taken out there. */
function pairUp<E extends Entry>(kind: Kind<E>, base: E[], latest: E[]): [E?, E?][] {
  const within = (old: E[], now: E[], is: typeof same<E>, rest: (old: E[], now: E[]) => [E?, E?][]) =>
    align(old, now, (a, b) => is(kind, a, b)).flatMap((run): [E?, E?][] => {
      const [olds, nows] = [run.base.flatMap((i) => old[i] ?? []), run.latest.flatMap((i) => now[i] ?? [])]
      const [first, second] = [olds[0], nows[0]]
      return olds.length === 1 && nows.length === 1 && first && second && is(kind, first, second)
        ? [[first, second]]
        : rest(olds, nows)
    })
  return within(base, latest, same, (olds, nows) =>
    within(olds, nows, alike, (gone, added) => [
      ...gone.map((entry): [E?, E?] => [entry, undefined]),
      ...added.map((entry): [E?, E?] => [undefined, entry]),
    ]),
  )
}

interface Merged<E> {
  entries: E[]
  questions: Question[]
  taken: string[]
}

/** `open`: the ids of what was asked before and never answered. */
function mergeEntries<E extends Entry>(
  kind: Kind<E>,
  open: ReadonlySet<string>,
  [base, mine, latest]: [E[], E[], E[]],
): Merged<E> {
  const { section, labels, nameOf } = kind
  const merged: Merged<E> = { entries: [], questions: [], taken: [] }
  const ask = (entry: E, texts: Pick<Question, 'mine' | 'theirs'>) => {
    merged.questions.push({ id: entryId(section, entry.key), label: nameOf(entry), ...texts })
  }
  let added = nextKey(mine)
  for (const [was, now] of pairUp(kind, base, latest)) {
    const my = was && mine.find(({ key }) => key === was.key)
    if (!was) {
      if (!now) continue
      merged.entries.push(now)
      merged.taken.push(nameOf(now))
    } else if (!now) {
      if (!my) continue
      if (same(kind, my, was)) {
        if (!open.has(entryId(section, my.key))) merged.taken.push(nameOf(was))
        continue
      }
      // Taken out there, rewritten here.
      const kept = { ...my, key: added-- }
      merged.entries.push(kept)
      ask(kept, { mine: summary(kind, my), theirs: '' })
    } else if (!my || open.has(entryId(section, my.key))) {
      if (!my && same(kind, now, was)) continue
      // Taken out here, rewritten there.
      merged.entries.push(now)
      ask(now, { mine: '', theirs: summary(kind, now) })
    } else {
      const entry = { ...now }
      for (const field of fieldsOf(kind)) {
        const texts = [textOf(was, field), textOf(my, field), textOf(now, field)] as const
        const merger = mergeText(...texts, open.has(fieldId(section, my.key, field)))
        Object.assign(entry, { [field]: merger.text })
        if (merger.question) {
          const id = fieldId(section, now.key, field)
          merged.questions.push({ id, label: `${nameOf(now)}: ${labels[field]}`, ...merger.question })
        }
        if (merger.taken) merged.taken.push(nameOf(now))
      }
      merged.entries.push(entry)
    }
  }
  for (const entry of mine) {
    // Mine alone, unless the same one was added there too.
    if (entry.key >= 0 || latest.some((it) => same(kind, it, entry))) continue
    merged.entries.push(entry)
    if (open.has(entryId(section, entry.key))) ask(entry, { mine: summary(kind, entry), theirs: '' })
  }
  return merged
}

/** One field. `open`: it was asked about before, and never answered. */
function mergeText(was: string, mine: string, theirs: string, open: boolean) {
  const answer = open && !sameText(mine, theirs) ? 'ask' : whose(was, mine, theirs, sameText)
  return {
    text: answer === 'theirs' ? theirs : mine,
    question: answer === 'ask' ? { mine, theirs } : undefined,
    taken: sameText(was, mine) && !sameText(was, theirs),
  }
}

const nameOfSkill = ({ skill }: Skill): string => skill.toLowerCase()

/** Skills have no text to disagree about: one is there or it isn't. */
function mergeSkills(base: Skill[], mine: Skill[], latest: Skill[]): Skill[] {
  const [old, kept, now] = [base, mine, latest].map((skills) => new Set(skills.map(nameOfSkill)))
  return [
    ...latest.filter((skill) => !old?.has(nameOfSkill(skill)) || kept?.has(nameOfSkill(skill))),
    ...mine.filter((skill) => !old?.has(nameOfSkill(skill)) && !now?.has(nameOfSkill(skill))),
  ]
}

export function mergeProfile(unsaved: Unsaved, latest: StoredProfile): Unsaved {
  const [was, now] = [startForm(unsaved.base.profile), startForm(latest.profile)]
  const { form } = unsaved
  const open = new Set(unsaved.questions?.map(({ id }) => id))
  const questions: Question[] = []
  const taken: string[] = []

  const contact = { ...now.contact }
  for (const field of Object.keys(CONTACT) as (keyof Contact)[]) {
    const id = contactId(field)
    const texts = [was.contact[field], form.contact[field], now.contact[field]] as const
    const merger = mergeText(...texts, open.has(id))
    contact[field] = merger.text
    if (merger.question) questions.push({ id, label: CONTACT[field], ...merger.question })
    if (merger.taken) taken.push(CONTACT[field])
  }
  const of = <E extends Entry>(kind: Kind<E>, ...entries: [E[], E[], E[]]): E[] => {
    const merged = mergeEntries(kind, open, entries)
    questions.push(...merged.questions)
    taken.push(...merged.taken)
    return merged.entries
  }
  const next: Form = {
    contact,
    education: of(KINDS.education, was.education, form.education, now.education),
    experience: of(KINDS.experience, was.experience, form.experience, now.experience),
    projects: of(KINDS.projects, was.projects, form.projects, now.projects),
    skills: mergeSkills(was.skills, form.skills, now.skills),
    newSkill: form.newSkill,
  }
  const names = (skills: Skill[]) => skills.map(nameOfSkill).sort().join('\n')
  if (names(was.skills) !== names(now.skills)) taken.push('Skills')
  return { base: latest, form: next, questions, taken: [...new Set(taken)] }
}

/** The answer to one question. */
export function answerQuestion(unsaved: Unsaved, id: string, answer: Answer): Unsaved {
  const question = unsaved.questions?.find((it) => it.id === id)
  if (!question) return unsaved
  const questions = unsaved.questions?.filter((it) => it.id !== id)
  const text = question[answer]
  const form = { ...unsaved.form }
  for (const field of Object.keys(CONTACT) as (keyof Contact)[]) {
    if (contactId(field) === id) form.contact = { ...form.contact, [field]: text }
  }
  const change = <E extends Entry>(kind: Kind<E>, entries: E[]): E[] =>
    entries.flatMap((entry) => {
      // The whole entry: it is in the form, and one of the two took it out.
      if (entryId(kind.section, entry.key) === id) return text ? [entry] : []
      const field = fieldsOf(kind).find((it) => fieldId(kind.section, entry.key, it) === id)
      return [field ? { ...entry, [field]: text } : entry]
    })
  form.education = change(KINDS.education, form.education)
  form.experience = change(KINDS.experience, form.experience)
  form.projects = change(KINDS.projects, form.projects)
  return { ...unsaved, form, questions }
}
