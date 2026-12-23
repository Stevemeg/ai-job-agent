/** The profile as a form: a text field for each fact, and one line for each
 * point. Unchanged entries go back to the server exactly as they came. */
import type { Education, Experience, Profile, Project, Skill, StoredProfile } from '@/api/profile'
import { keptStore } from '@/lib/kept'

/** Facts about the person, not a list. */
export interface Contact {
  name: string
  email: string
  phone: string
  linkedin: string
  github: string
}

export interface Entry {
  /** Stays the same while entries around it come and go. Its place in the
   * profile that the form was started from; below 0: added in the form. */
  key: number
}
export type EducationEntry = Entry & Education
export interface ExperienceEntry extends Entry {
  title: string
  company: string
  dates: string
  location: string
  points: string
  /** As it came: it can have more than the form shows. */
  source?: Experience
}
export interface ProjectEntry extends Entry {
  title: string
  duration: string
  points: string
  source?: Project
}
export interface Form {
  contact: Contact
  education: EducationEntry[]
  experience: ExperienceEntry[]
  projects: ProjectEntry[]
  skills: Skill[]
  /** In the field for a new skill, and not added yet. */
  newSkill: string
}
export type Section = 'education' | 'experience' | 'projects'

/** The element of a field, to go to it. */
export const fieldId = (section: Section, key: number, field: string): string =>
  `${section}-${key}-${field}`
export const contactId = (field: keyof Contact): string => `contact-${field}`
/** The first field of an entry. */
export const firstField = (section: Section, key: number): string =>
  fieldId(section, key, section === 'education' ? 'degree' : 'title')
/** All of an entry, where it is one question (merge.ts). */
export const entryId = (section: Section, key: number): string => `${section}-${key}`

const BULLET = '•'
export const clean = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The points of a project's description, which has them in one text. */
export const pointsOf = (description: string): string[] =>
  description.split(BULLET).map(clean).filter(Boolean)

export const linesOf = (points: string): string[] =>
  points
    .split('\n')
    .map((line) => clean(line.replace(/^[\s•-]+/, '')))
    .filter(Boolean)

/** The same form as the parser's: " • one • two". */
const describe = (points: string[]): string => points.map((point) => ` ${BULLET} ${point}`).join('')

export function startForm(profile: Profile): Form {
  const { education, experience, projects, skills } = profile
  return {
    contact: {
      name: profile.name,
      email: profile.email,
      phone: profile.phone,
      linkedin: profile.linkedin ?? '',
      github: profile.github ?? '',
    },
    education: (education ?? []).map((entry, key) => ({ ...entry, key })),
    experience: (experience ?? []).map((source, key) => ({
      key,
      title: source.title,
      company: source.company,
      dates: source.dates,
      location: source.location,
      points: (source.bullets ?? []).join('\n'),
      source,
    })),
    projects: (projects ?? []).map((source, key) => ({
      key,
      title: source.title,
      duration: source.duration,
      points: pointsOf(source.description).join('\n'),
      source,
    })),
    skills: skills ?? [],
    newSkill: '',
  }
}

/** What is saved. An entry with nothing in it isn't one. */
export function toProfile(form: Form): Required<Profile> {
  const { contact, education, experience, projects, skills, newSkill } = form
  return {
    name: clean(contact.name),
    email: clean(contact.email),
    phone: clean(contact.phone),
    linkedin: clean(contact.linkedin) || null,
    github: clean(contact.github) || null,
    education: education
      .map(({ college, degree, cgpa, years }) => ({
        college: clean(college),
        degree: clean(degree),
        cgpa: clean(cgpa),
        years: clean(years),
      }))
      .filter((entry) => Object.values(entry).some(Boolean)),
    experience: experience.filter((entry) => !isEmpty(entry)).map(toExperience),
    projects: projects.filter((entry) => !isEmpty(entry)).map(toProject),
    // Whoever types one and saves means it.
    skills: addSkills(skills, newSkill),
  }
}

function toExperience({ title, company, dates, location, points, source }: ExperienceEntry) {
  return {
    ...source,
    title: clean(title),
    company: clean(company),
    dates: clean(dates),
    location: clean(location),
    bullets: linesOf(points),
  }
}

function toProject({ title, duration, points, source }: ProjectEntry): Project {
  const lines = linesOf(points)
  const same = source && JSON.stringify(lines) === JSON.stringify(pointsOf(source.description))
  return {
    title: clean(title),
    duration: clean(duration),
    description: same ? source.description : describe(lines),
  }
}

/** Everything someone could have written in it. */
const textsOf = (entry: ExperienceEntry | ProjectEntry): string[] => [
  entry.title,
  entry.points,
  ...('company' in entry ? [entry.company, entry.dates, entry.location] : [entry.duration]),
]
export const isEmpty = (entry: ExperienceEntry | ProjectEntry): boolean =>
  textsOf(entry).every((text) => text.trim() === '')

const same = (a: Form, b: Form): boolean =>
  JSON.stringify(toProfile(a)) === JSON.stringify(toProfile(b))

/** Whether two profiles say the same in what the form shows. */
export const sameProfile = (a: Profile, b: Profile): boolean => same(startForm(a), startForm(b))

export const isChanged = (form: Form, base: Profile): boolean => !same(form, startForm(base))

export interface Problem {
  /** The field it is in. */
  id: string
  text: string
}

const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/

/** A link that opens a web page, and nothing else (javascript:, data:). */
function isWebLink(text: string): boolean {
  if (!/^https?:\/\//i.test(text)) return false
  try {
    return new URL(text).hostname.includes('.')
  } catch {
    return false
  }
}

/** Only what was changed: a resume can have had something else in it. */
function contactProblem(contact: Contact, base: Profile): Problem | undefined {
  const before = startForm(base).contact
  const changed = (field: keyof Contact): string =>
    clean(contact[field]) === clean(before[field]) ? '' : clean(contact[field])
  const email = changed('email')
  if (email && !EMAIL.test(email)) {
    return { id: contactId('email'), text: 'This is not an email address. One looks like name@example.com.' }
  }
  for (const [field, name] of [['linkedin', 'LinkedIn'], ['github', 'GitHub']] as const) {
    const link = changed(field)
    if (link && !isWebLink(link)) {
      return {
        id: contactId(field),
        text: `The ${name} link is not a web address. Copy all of it from the browser, with https:// at the start.`,
      }
    }
  }
  return undefined
}

/** Why it can't be saved like this. */
export function problemOf(form: Form, base: Profile): Problem | undefined {
  const { experience, projects } = form
  const contact = contactProblem(form.contact, base)
  if (contact) return contact
  const job = experience.find((it) => !isEmpty(it) && !it.title.trim() && !it.company.trim())
  if (job) {
    return {
      id: firstField('experience', job.key),
      text: 'A job needs a title or a company. Add one, or remove the job.',
    }
  }
  const project = projects.find((it) => !isEmpty(it) && !it.title.trim())
  if (project) {
    return {
      id: firstField('projects', project.key),
      text: 'A project needs a title. Add one, or remove the project.',
    }
  }
  return undefined
}

/** For an entry that is added. */
export const nextKey = (entries: Entry[]): number => Math.min(0, ...entries.map(({ key }) => key)) - 1

/** The skills with these added: "SQL, dbt" is two. One that is there already,
 * in any spelling of its letters, isn't added again. */
export function addSkills(skills: Skill[], typed: string): Skill[] {
  const known = new Set(skills.map(({ skill }) => skill.toLowerCase()))
  const added = typed
    .split(',')
    .map(clean)
    .filter((skill) => {
      const name = skill.toLowerCase()
      if (!name || known.has(name)) return false
      known.add(name)
      return true
    })
  // What the API fills in for a skill that it doesn't know.
  return [...skills, ...added.map((skill) => ({ skill, category: 'Other', domain: 'General' }))]
}

/** A field, or a whole entry, that was changed here and in a newer profile. */
export interface Question {
  /** The field's element, or the entry's. */
  id: string
  label: string
  mine: string
  /** Empty, like `mine`: it was taken out there. */
  theirs: string
}

export interface Unsaved {
  /** The profile it was started from. */
  base: StoredProfile
  form: Form
  questions?: Question[]
  /** What the last merge took from the newer profile, by name. */
  taken?: string[]
}

const store = keptStore<'profile', Unsaved>()
export const useUnsavedProfile = (): Unsaved | undefined => store.useKept('profile')
export const keepProfile = (unsaved: Unsaved | undefined): void => {
  store.keep('profile', unsaved)
}

/** Whether there is anything in it to save, or to choose. */
export const hasChanges = (kept: Unsaved | undefined): kept is Unsaved =>
  kept !== undefined &&
  ((kept.questions ?? []).length > 0 || isChanged(kept.form, kept.base.profile))
