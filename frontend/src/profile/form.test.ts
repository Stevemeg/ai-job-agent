import { describe, expect, test } from 'vitest'
import type { Profile } from '@/api/profile'
import { asha } from '@/test/profile'
import {
  addSkills,
  isChanged,
  nextKey,
  problemOf as problemIn,
  startForm,
  toProfile,
  type Contact,
  type Form,
} from './form'

const problemOf = (form: Form) => problemIn(form, asha())
const start = (changes: Partial<Profile> = {}): Form => startForm(asha(changes))

test('a form that nobody touched says what the profile says', () => {
  const profile = asha()
  expect(toProfile(startForm(profile))).toEqual(profile)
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
    expect(toProfile({ ...form, projects: renamed }).projects[0]).toEqual({
      title: 'B',
      duration: '',
      description,
    })
  })

  test('is written as the parser writes it', () => {
    const form = start()
    const projects = form.projects.map((it) => ({ ...it, points: ' - one\n\n• two  words \n' }))
    expect(toProfile({ ...form, projects }).projects[0]?.description).toBe(' • one • two words')
  })
})

test('a job keeps what the form does not show', () => {
  const form = start({
    experience: [
      { title: 'Intern', company: 'Acme', dates: '', location: '', bullets: ['a'], team: 'ML' },
    ],
  })
  const experience = form.experience.map((it) => ({ ...it, points: 'a\nb' }))
  expect(toProfile({ ...form, experience }).experience).toEqual([
    { title: 'Intern', company: 'Acme', dates: '', location: '', bullets: ['a', 'b'], team: 'ML' },
  ])
})

describe('an entry', () => {
  const blank = { key: 9, title: '', company: '', dates: '', location: '', points: '' }

  test('with nothing in it is neither saved nor a change', () => {
    const form = { ...start(), experience: [blank] }
    expect(toProfile(form).experience).toEqual([])
    expect(isChanged(form, asha())).toBe(false)
    expect(problemOf(form)).toBeUndefined()
  })

  test('needs a title', () => {
    expect(problemOf({ ...start(), experience: [{ ...blank, dates: '2025' }] })).toMatchObject({
      id: 'experience-9-title',
    })
    expect(problemOf({ ...start(), experience: [{ ...blank, company: 'Acme' }] })).toBeUndefined()
    expect(
      problemOf({ ...start(), projects: [{ key: 4, title: ' ', duration: '', points: 'x' }] }),
    ).toMatchObject({ id: 'projects-4-title' })
  })

  test('that is added gets a key that no other one has, and none of the profile’s', () => {
    expect(nextKey([])).toBe(-1)
    expect(nextKey([{ key: 3 }, { key: -1 }, { key: 1 }])).toBe(-2)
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
    expect(toProfile(form).skills.map(({ skill }) => skill)).toEqual(['Python', 'dbt'])
  })
})

describe('the contact', () => {
  const withContact = (contact: Partial<Contact>): Form => {
    const form = start()
    return { ...form, contact: { ...form.contact, ...contact } }
  }

  test('is saved without spaces around it, and an empty link is none', () => {
    const form = withContact({ email: ' new@example.com ', linkedin: '  ', phone: '+49  30 1' })
    expect(toProfile(form)).toMatchObject({
      name: 'Asha Example',
      email: 'new@example.com',
      phone: '+49 30 1',
      linkedin: null,
    })
  })

  test.each(['asha', 'asha@', 'asha@example', 'a b@example.com', '@example.com', 'a@b@example.com', 'a@example..com'])(
    '%s is no email address',
    (email) => {
      expect(problemOf(withContact({ email }))).toMatchObject({ id: 'contact-email' })
    },
  )

  test.each(['', 'asha@example.com', 'asha.e+jobs@mail.example.co.in'])('%s is a good email', (email) => {
    expect(problemOf(withContact({ email }))).toBeUndefined()
  })

  test.each([
    'javascript:alert(1)',
    'data:text/html,hi',
    'mailto:asha@example.com',
    'ftp://example.com/asha',
    'linkedin.com/in/asha',
    'https://',
    'https://asha',
    'https:/linkedin.com',
  ])('%s is no web address', (link) => {
    expect(problemOf(withContact({ linkedin: link }))).toMatchObject({ id: 'contact-linkedin' })
    expect(problemOf(withContact({ github: link }))).toMatchObject({ id: 'contact-github' })
  })

  test.each(['', 'https://github.com/asha', 'http://asha.example.com/me?x=1'])('%s is a good link', (github) => {
    expect(problemOf(withContact({ github }))).toBeUndefined()
  })

  test('that came from the resume like this does not stop another change', () => {
    const base = asha({ linkedin: 'linkedin.com/in/asha', email: 'asha at example' })
    expect(problemIn({ ...startForm(base), newSkill: 'Go' }, base)).toBeUndefined()
  })
})
