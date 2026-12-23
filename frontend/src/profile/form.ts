/** The profile as a form: a text field for each fact, and one line for each
 * point. Unchanged entries go back to the server exactly as they came. */
import type { Education, Experience, Profile, Project, Skill } from '@/api/profile'
import { keptStore } from '@/lib/kept'

interface Entry {
  /** Stays the same while entries around it come and go. */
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
  education: EducationEntry[]
  experience: ExperienceEntry[]
  projects: ProjectEntry[]
  skills: Skill[]
  /** In the field for a new skill, and not added yet. */
  newSkill: string
}
export type Section = 'education' | 'experience' | 'projects'

const BULLET = '•'
const clean = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** The points of a project's description, which has them in one text. */
export const pointsOf = (description: string): string[] =>
  description.split(BULLET).map(clean).filter(Boolean)

const linesOf = (points: string): string[] =>
  points
    .split('\n')
    .map((line) => clean(line.replace(/^[\s•-]+/, '')))
    .filter(Boolean)

/** The same form as the parser's: " • one • two". */
const describe = (points: string[]): string => points.map((point) => ` ${BULLET} ${point}`).join('')

export function startForm({ education, experience, projects, skills }: Profile): Form {
  return {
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

type Sections = Required<Pick<Profile, 'education' | 'experience' | 'projects' | 'skills'>>

/** What is saved. An entry with nothing in it isn't one. */
export function toSections({ education, experience, projects, skills, newSkill }: Form): Sections {
  return {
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
const isEmpty = (entry: ExperienceEntry | ProjectEntry): boolean =>
  textsOf(entry).every((text) => text.trim() === '')

const same = (a: Form, b: Form): boolean =>
  JSON.stringify(toSections(a)) === JSON.stringify(toSections(b))

/** Whether two profiles say the same in what the form shows. */
export const sameSections = (a: Profile, b: Profile): boolean => same(startForm(a), startForm(b))

export const isChanged = (form: Form, base: Profile): boolean => !same(form, startForm(base))

export interface Problem {
  section: Section
  key: number
  text: string
}

/** Why it can't be saved like this. */
export function problemOf({ experience, projects }: Form): Problem | undefined {
  const job = experience.find((it) => !isEmpty(it) && !it.title.trim() && !it.company.trim())
  if (job) {
    return {
      section: 'experience',
      key: job.key,
      text: 'A job needs a title or a company. Add one, or remove the job.',
    }
  }
  const project = projects.find((it) => !isEmpty(it) && !it.title.trim())
  if (project) {
    return {
      section: 'projects',
      key: project.key,
      text: 'A project needs a title. Add one, or remove the project.',
    }
  }
  return undefined
}

/** One more than the highest there is. */
export const nextKey = (entries: Entry[]): number =>
  Math.max(-1, ...entries.map(({ key }) => key)) + 1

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

interface Unsaved {
  /** The profile it was started from. */
  base: Profile
  form: Form
}

const store = keptStore<'profile', Unsaved>()
export const useUnsavedProfile = (): Unsaved | undefined => store.useKept('profile')
export const keepProfile = (unsaved: Unsaved | undefined): void => {
  store.keep('profile', unsaved)
}
