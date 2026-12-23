import { describe, expect, test } from 'vitest'
import type { Profile } from '@/api/profile'
import { asha } from '@/test/profile'
import { isChanged, startForm, toProfile, type Form, type Unsaved } from './form'
import { answerQuestion, mergeProfile } from './merge'

const skill = (name: string) => ({ skill: name, category: 'Other', domain: 'General' })
const job = (title: string, changes = {}) => ({
  title,
  company: 'Acme',
  dates: '2025',
  location: 'Pune',
  bullets: [`Did ${title}`],
  ...changes,
})
const project = (title: string, ...points: string[]) => ({
  title,
  duration: '2026',
  description: points.map((point) => ` • ${point}`).join(''),
})

const base = (changes: Partial<Profile> = {}): Profile =>
  asha({
    experience: [job('Intern'), job('Assistant', { company: 'Beta' })],
    projects: [project('Clinic Notes', 'Hybrid search'), project('Planner', 'Plans')],
    ...changes,
  })

/** What the form has after `edit`, on the profile that it was started from. */
const edited = (edit: (form: Form) => Partial<Form>, from = base()): Unsaved => {
  const form = startForm(from)
  return { base: { profile: from, version: '"1"' }, form: { ...form, ...edit(form) } }
}
const merge = (mine: Unsaved, latest: Profile, version = '"2"') =>
  mergeProfile(mine, { profile: latest, version })
const asked = ({ questions = [] }: Unsaved) =>
  questions.map(({ id, mine, theirs }) => [id, mine, theirs])

test('a field that I did not touch has the newer text, and mine stays', () => {
  const mine = edited(({ contact, projects }) => ({
    contact: { ...contact, phone: '123' },
    projects: projects.map((it) => (it.key === 1 ? { ...it, points: 'Plans\nMore' } : it)),
  }))
  const latest = base({
    email: 'new@example.com',
    projects: [project('Clinic Notes', 'Cited sources'), { ...project('Planner', 'Plans'), duration: '2027' }],
  })
  const merged = merge(mine, latest)
  expect(asked(merged)).toEqual([])
  expect(merged.base).toEqual({ profile: latest, version: '"2"' })
  expect(merged.taken).toEqual(['Email', 'Clinic Notes', 'Planner'])
  expect(toProfile(merged.form)).toEqual({
    ...latest,
    phone: '123',
    projects: [project('Clinic Notes', 'Cited sources'), { ...project('Planner', 'Plans', 'More'), duration: '2027' }],
  })
})

test('a field that both changed is asked about, in every section', () => {
  const change = <E extends { key: number }>(entries: E[], changes: Partial<E>) =>
    entries.map((it) => (it.key === 0 ? { ...it, ...changes } : it))
  const mine = edited((form) => ({
    contact: { ...form.contact, email: 'mine@example.com' },
    education: change(form.education, { cgpa: '9' }),
    experience: change(form.experience, { points: 'Mine' }),
    projects: change(form.projects, { duration: 'Mine' }),
  }))
  const latest = base({
    email: 'theirs@example.com',
    education: [{ ...asha().education?.[0], cgpa: '7' } as never],
    experience: [job('Intern', { bullets: ['Theirs'] }), job('Assistant', { company: 'Beta' })],
    projects: [{ ...project('Clinic Notes', 'Hybrid search'), duration: 'Theirs' }, project('Planner', 'Plans')],
  })
  const merged = merge(mine, latest)
  expect(asked(merged)).toEqual([
    ['contact-email', 'mine@example.com', 'theirs@example.com'],
    ['education-0-cgpa', '9', '7'],
    ['experience-0-points', 'Mine', 'Theirs'],
    ['projects-0-duration', 'Mine', 'Theirs'],
  ])
  expect(merged.questions?.[2]?.label).toBe('Intern, Acme: What you did')
  expect(merged.taken).toEqual([])

  const theirs = asked(merged).reduce((it, [id = '']) => answerQuestion(it, id, 'theirs'), merged)
  expect(asked(theirs)).toEqual([])
  expect(isChanged(theirs.form, latest)).toBe(false)
  const kept = asked(merged).reduce((it, [id = '']) => answerQuestion(it, id, 'mine'), merged)
  expect(toProfile(kept.form)).toEqual(toProfile(mine.form))
})

test('the same change in both is no question', () => {
  const mine = edited(({ contact }) => ({ contact: { ...contact, phone: '1 2' } }))
  const merged = merge(mine, base({ phone: ' 1  2 ' }))
  expect([asked(merged), merged.taken]).toEqual([[], []])
})

describe('an entry', () => {
  const rename = (title: string) => (form: Form) => ({
    projects: form.projects.map((it) => (it.key === 1 ? { ...it, title } : it)),
  })

  test('that was added there moves mine, and does not take its place', () => {
    const merged = merge(
      edited(rename('My Planner')),
      base({ projects: [project('New', 'x'), ...(base().projects ?? [])] }),
    )
    expect(asked(merged)).toEqual([])
    expect(merged.taken).toEqual(['New'])
    expect(merged.form.projects.map(({ title }) => title)).toEqual(['New', 'Clinic Notes', 'My Planner'])
  })

  test('that I added stays, once, also when it was added there too', () => {
    const add = (title: string) =>
      edited(({ projects }) => ({
        projects: [...projects, { key: -1, title, duration: '2026', points: 'x' }],
      }))
    const latest = base({ projects: [...(base().projects ?? []), project('New', 'x')] })
    const titles = (mine: Unsaved) => merge(mine, latest).form.projects.map(({ title }) => title)
    expect(titles(add('Mine'))).toEqual(['Clinic Notes', 'Planner', 'New', 'Mine'])
    expect(titles(add('New'))).toEqual(['Clinic Notes', 'Planner', 'New'])
  })

  test('that was taken out there goes, unless I changed it: then it asks', () => {
    const latest = base({ projects: [project('Clinic Notes', 'Hybrid search')] })
    const untouched = merge(edited(({ contact }) => ({ contact: { ...contact, phone: '1' } })), latest)
    expect(untouched.form.projects.map(({ title }) => title)).toEqual(['Clinic Notes'])
    expect(untouched.taken).toEqual(['Planner'])

    const merged = merge(edited(rename('My Planner')), latest)
    const [[id = '', mine, theirs] = []] = asked(merged)
    expect([mine, theirs]).toEqual(['My Planner\n2026\nPlans', ''])
    expect(answerQuestion(merged, id, 'mine').form.projects).toHaveLength(2)
    expect(isChanged(answerQuestion(merged, id, 'theirs').form, latest)).toBe(false)
  })

  test('that I took out stays out, unless it was changed there: then it asks', () => {
    const without = edited(({ projects }) => ({ projects: projects.filter(({ key }) => key !== 1) }))
    expect(merge(without, base({ phone: '1' })).form.projects).toHaveLength(1)

    const latest = base({ projects: [project('Clinic Notes', 'Hybrid search'), project('Planner', 'Plans better')] })
    const merged = merge(without, latest)
    expect(asked(merged)).toEqual([['projects-1', '', 'Planner\n2026\nPlans better']])
    expect(answerQuestion(merged, 'projects-1', 'mine').form.projects).toHaveLength(1)
    expect(isChanged(answerQuestion(merged, 'projects-1', 'theirs').form, latest)).toBe(false)
  })

  test('that is another one there does not mix with mine', () => {
    const latest = base({ projects: [project('Clinic Notes', 'Hybrid search'), { title: 'Other', duration: '', description: ' • y' }] })
    const merged = merge(edited(rename('My Planner')), latest)
    expect(merged.form.projects.map(({ title }) => title)).toEqual(['Clinic Notes', 'My Planner', 'Other'])
    expect(asked(merged).map(([, , theirs]) => theirs)).toEqual([''])
  })

  test('keeps what the form does not show, from the newer one', () => {
    const latest = base({ experience: [job('Intern', { team: 'ML' }), job('Assistant', { company: 'Beta' })] })
    const mine = edited((form) => ({
      experience: form.experience.map((it) => (it.key === 0 ? { ...it, dates: '2024' } : it)),
    }))
    expect(toProfile(merge(mine, latest).form).experience[0]).toEqual(job('Intern', { dates: '2024', team: 'ML' }))
  })
})

test('skills: what each added or took out', () => {
  const from = base({ skills: ['Python', 'Go', 'SQL'].map(skill) })
  const mine = edited(() => ({ skills: ['Python', 'SQL', 'Rust', 'dbt'].map(skill) }), from)
  const merged = merge(mine, base({ skills: ['Go', 'SQL', 'dbt', 'Kafka'].map(skill) }))
  expect(merged.form.skills.map((it) => it.skill)).toEqual(['SQL', 'dbt', 'Kafka', 'Rust'])
  expect(merged.taken).toEqual(['Skills'])
})

test('a question without an answer is asked again after a third version', () => {
  const mine = edited(({ contact, projects }) => ({
    contact: { ...contact, email: 'mine@example.com' },
    projects: projects.map((it) => (it.key === 1 ? { ...it, title: 'Mine', duration: '1' } : it)),
  }))
  const clinic = project('Clinic Notes', 'Hybrid search')
  const second = merge(
    mine,
    base({ email: 'theirs@example.com', projects: [clinic, { ...project('Theirs', 'Plans'), duration: '2' }] }),
  )
  expect(asked(second).map(([id]) => id)).toEqual(['contact-email', 'projects-1-title', 'projects-1-duration'])
  // Nothing about these is new, but there is one more project before them.
  const third = merge(
    second,
    base({
      email: 'theirs@example.com',
      projects: [project('New', 'x'), clinic, { ...project('Theirs', 'Plans'), duration: '2' }],
    }),
    '"3"',
  )
  expect(asked(third)).toEqual([
    ['contact-email', 'mine@example.com', 'theirs@example.com'],
    ['projects-2-title', 'Mine', 'Theirs'],
    ['projects-2-duration', '1', '2'],
  ])

  // Whole entries too.
  const gone = merge(mine, base({ projects: [clinic] }))
  expect(asked(merge(gone, base({ phone: '1', projects: [clinic] }), '"3"'))).toEqual(asked(gone))
})
