import { describe, expect, test } from 'vitest'
import type { Profile } from '@/api/profile'
import { asha } from '@/test/profile'
import { addSkills, isChanged, nextKey, problemOf, startForm, toSections, type Form } from './form'

const start = (changes: Partial<Profile> = {}): Form => startForm(asha(changes))

test('a form that nobody touched says what the profile says', () => {
  const profile = asha()
  const { education, experience, projects, skills } = profile
  expect(toSections(startForm(profile))).toEqual({ education, experience, projects, skills })
  expect(isChanged(startForm(profile), profile)).toBe(false)
})

describe('a project', () => {
  test('has one line for each point', () => {
    expect(start().projects[0]?.points).toBe('Hybrid search\nCited sources')
  })

  test('keeps its description until its points change', () => {
    // Not how it would be written here, but nobody changed it.
    const description = '•  Hybrid search   • Cited sources •'
    const form = start({ projects: [{ title: 'A', duration: '', description }] })
    const renamed = form.projects.map((it) => ({ ...it, title: 'B' }))
    expect(toSections({ ...form, projects: renamed }).projects[0]).toEqual({
      title: 'B',
      duration: '',
      description,
    })
  })

  test('is written as the parser writes it', () => {
    const form = start()
    const projects = form.projects.map((it) => ({ ...it, points: ' - one\n\n• two  words \n' }))
    expect(toSections({ ...form, projects }).projects[0]?.description).toBe(' • one • two words')
  })
})

test('a job keeps what the form does not show', () => {
  const form = start({
    experience: [
      { title: 'Intern', company: 'Acme', dates: '', location: '', bullets: ['a'], team: 'ML' },
    ],
  })
  const experience = form.experience.map((it) => ({ ...it, points: 'a\nb' }))
  expect(toSections({ ...form, experience }).experience).toEqual([
    { title: 'Intern', company: 'Acme', dates: '', location: '', bullets: ['a', 'b'], team: 'ML' },
  ])
})

describe('an entry', () => {
  const blank = { key: 9, title: '', company: '', dates: '', location: '', points: '' }

  test('with nothing in it is neither saved nor a change', () => {
    const form = { ...start(), experience: [blank] }
    expect(toSections(form).experience).toEqual([])
    expect(isChanged(form, asha())).toBe(false)
    expect(problemOf(form)).toBeUndefined()
  })

  test('needs a title', () => {
    expect(problemOf({ ...start(), experience: [{ ...blank, dates: '2025' }] })).toMatchObject({
      section: 'experience',
      key: 9,
    })
    expect(problemOf({ ...start(), experience: [{ ...blank, company: 'Acme' }] })).toBeUndefined()
    expect(
      problemOf({ ...start(), projects: [{ key: 4, title: ' ', duration: '', points: 'x' }] }),
    ).toMatchObject({ section: 'projects', key: 4 })
  })

  test('gets a key that no other one has', () => {
    expect(nextKey([])).toBe(0)
    expect(nextKey([{ key: 3 }, { key: 1 }])).toBe(4)
  })
})

describe('skills', () => {
  const known = [{ skill: 'Python', category: 'Languages', domain: 'AI' }]

  test('are added once, and the others keep their category', () => {
    expect(addSkills(known, 'dbt,  python, Spark ,dbt,')).toEqual([
      ...known,
      { skill: 'dbt', category: 'Other', domain: 'General' },
      { skill: 'Spark', category: 'Other', domain: 'General' },
    ])
  })

  test('typed but not added are saved too', () => {
    const form = { ...start({ skills: known }), newSkill: 'dbt' }
    expect(toSections(form).skills.map(({ skill }) => skill)).toEqual(['Python', 'dbt'])
  })
})
