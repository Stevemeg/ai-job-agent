/** The parts of the profile that can be edited. */
import { cn } from 'cn'
import { X } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useFocusLater } from '@/lib/hooks'
import {
  addSkills,
  nextKey,
  type EducationEntry,
  type Form,
  type Problem,
  type Section as SectionName,
} from './form'

interface SectionProps {
  title: string
  id: string
  children: ReactNode
}

function Section({ title, id, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="flex flex-col items-start gap-4">
      <h2 id={id} tabIndex={-1} className="text-lg leading-tight font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

interface FieldProps {
  id?: string
  label: string
  value: string
  onChange: (value: string) => void
  /** Several lines, one for each point. */
  lines?: boolean
  invalid?: boolean
}

function Field({ id, label, value, onChange, lines = false, invalid = false }: FieldProps) {
  const own = useId()
  const field = {
    id: id ?? own,
    value,
    'aria-invalid': invalid,
    onChange: (event: { target: { value: string } }) => {
      onChange(event.target.value)
    },
  }
  return (
    <div className={cn('flex flex-col gap-1.5', lines && 'sm:col-span-2')}>
      <Label htmlFor={field.id}>{label}</Label>
      {lines ? (
        <>
          <p id={`${field.id}-hint`} className="text-sm text-muted-foreground">
            One point on each line
          </p>
          <Textarea {...field} rows={4} aria-describedby={`${field.id}-hint`} />
        </>
      ) : (
        <Input {...field} className="scroll-mb-40" />
      )}
    </div>
  )
}

const FIELDS = 'grid w-full gap-4 sm:grid-cols-2'

export interface EditorProps {
  form: Form
  onChange: (form: Form) => void
  /** Why it could not be saved. */
  problem: Problem | undefined
}

export function EducationSection({ form, onChange }: EditorProps) {
  const { education } = form
  const focusLater = useFocusLater()
  const set = (entries: EducationEntry[]) => {
    onChange({ ...form, education: entries })
  }
  return (
    <Section title="Education" id="education">
      {education.map((entry, i) => {
        const change = (changes: Partial<EducationEntry>) => {
          set(education.map((it) => (it.key === entry.key ? { ...it, ...changes } : it)))
        }
        return (
          <fieldset key={entry.key} className="flex w-full flex-col items-start gap-2">
            <legend className="sr-only">Education {i + 1}</legend>
            <div className={FIELDS}>
              <Field
                id={`education-${entry.key}`}
                label="Degree"
                value={entry.degree}
                onChange={(degree) => {
                  change({ degree })
                }}
              />
              <Field
                label="College"
                value={entry.college}
                onChange={(college) => {
                  change({ college })
                }}
              />
              <Field
                label="Years"
                value={entry.years}
                onChange={(years) => {
                  change({ years })
                }}
              />
              <Field
                label="Grade"
                value={entry.cgpa}
                onChange={(cgpa) => {
                  change({ cgpa })
                }}
              />
            </div>
            {education.length > 1 && (
              <Button
                variant="danger"
                size="inline"
                onClick={() => {
                  set(education.filter(({ key }) => key !== entry.key))
                  focusLater('education')
                }}
              >
                Remove <span className="sr-only">education {i + 1}</span>
              </Button>
            )}
          </fieldset>
        )
      })}
      <Button
        variant={education.length > 0 ? 'link' : 'outline'}
        size={education.length > 0 ? 'inline' : 'default'}
        onClick={() => {
          const key = nextKey(education)
          set([...education, { key, degree: '', college: '', years: '', cgpa: '' }])
          focusLater(`education-${key}`)
        }}
      >
        {education.length > 0 ? 'Add another degree' : 'Add a degree'}
      </Button>
    </Section>
  )
}

interface EntryView {
  key: number
  title: string
  dates: string
  /** What it says when it is closed. */
  text: string
}

interface EntryListProps {
  section: SectionName
  /** "job" or "project". */
  noun: string
  entries: EntryView[]
  problem: Problem | undefined
  add: string
  onAdd: (key: number) => void
  /** The fields of the open one. The first has this id. */
  fields: (key: number, firstField: string) => ReactNode
  onRemove: (key: number) => void
}

const fieldId = (section: SectionName, key: number) => `${section}-${key}`
const editId = (section: SectionName, key: number) => `${section}-${key}-edit`

/** Jobs or projects: a line for each, with its fields when it is being
 * edited. */
function EntryList(props: EntryListProps) {
  const { section, noun, entries, problem, add, onAdd, fields, onRemove } = props
  const [open, setOpen] = useState<number[]>([])
  const focusLater = useFocusLater()
  return (
    <>
    <ul className="w-full divide-y border-t empty:hidden">
      {entries.map(({ key, title, dates, text }) => {
        const refused = problem?.section === section && problem.key === key
        const editing = open.includes(key) || refused
        const name = title || `this ${noun}`
        return (
          <li key={key} className="py-4">
            {editing ? (
              <div role="group" aria-label={name} className="flex flex-col gap-4">
                <div className={FIELDS}>{fields(key, fieldId(section, key))}</div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!title}
                    onClick={() => {
                      setOpen(open.filter((it) => it !== key))
                      focusLater(editId(section, key))
                    }}
                  >
                    Done <span className="sr-only">with {name}</span>
                  </Button>
                  <Button
                    variant="danger"
                    size="inline"
                    onClick={() => {
                      onRemove(key)
                      focusLater(section)
                    }}
                  >
                    Remove <span className="sr-only">{name}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-4">
                <div className="max-w-prose min-w-0 break-words">
                  <h3 className="font-semibold">{title}</h3>
                  {dates && <p className="text-muted-foreground">{dates}</p>}
                  {text && <p className="mt-1">{text}</p>}
                </div>
                <Button
                  id={editId(section, key)}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setOpen([...open, key])
                    focusLater(fieldId(section, key))
                  }}
                >
                  Edit <span className="sr-only">{name}</span>
                </Button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
    <Button
      variant="outline"
      onClick={() => {
        const key = nextKey(entries)
        onAdd(key)
        setOpen([...open, key])
        focusLater(fieldId(section, key))
      }}
    >
      {add}
    </Button>
    </>
  )
}

/** Points as the sentences of one paragraph. */
const inOneText = (points: string): string =>
  points
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/[.!?]$/.test(line) ? line : `${line}.`))
    .join(' ')

export function ExperienceSection({ form, onChange, problem }: EditorProps) {
  const { experience } = form
  return (
    <Section title="Experience" id="experience">
      {experience.length === 0 && (
        <p className="text-muted-foreground">
          None added. Letters and resumes leave this section out, and never mention that it is
          empty.
        </p>
      )}
      <EntryList
        section="experience"
        noun="job"
        problem={problem}
        entries={experience.map(({ key, title, company, dates, location, points }) => ({
          key,
          title: [title, company].filter((text) => text.trim()).join(', '),
          dates: [dates, location].filter((text) => text.trim()).join(', '),
          text: inOneText(points),
        }))}
        add="Add a job or internship"
        onAdd={(key) => {
          const entry = { key, title: '', company: '', dates: '', location: '', points: '' }
          onChange({ ...form, experience: [...experience, entry] })
        }}
        onRemove={(key) => {
          onChange({ ...form, experience: experience.filter((it) => it.key !== key) })
        }}
        fields={(key, firstField) => {
          const entry = experience.find((it) => it.key === key)
          if (!entry) return null
          const set = (changes: Partial<typeof entry>) => {
            onChange({
              ...form,
              experience: experience.map((it) => (it.key === key ? { ...it, ...changes } : it)),
            })
          }
          return (
            <>
              <Field
                id={firstField}
                label="Title"
                value={entry.title}
                invalid={problem?.section === 'experience' && problem.key === key}
                onChange={(title) => {
                  set({ title })
                }}
              />
              <Field
                label="Company"
                value={entry.company}
                onChange={(company) => {
                  set({ company })
                }}
              />
              <Field
                label="Dates"
                value={entry.dates}
                onChange={(dates) => {
                  set({ dates })
                }}
              />
              <Field
                label="Place"
                value={entry.location}
                onChange={(location) => {
                  set({ location })
                }}
              />
              <Field
                lines
                label="What you did"
                value={entry.points}
                onChange={(points) => {
                  set({ points })
                }}
              />
            </>
          )
        }}
      />
    </Section>
  )
}

export function ProjectsSection({ form, onChange, problem }: EditorProps) {
  const { projects } = form
  return (
    <Section title="Projects" id="projects">
      <EntryList
        section="projects"
        noun="project"
        problem={problem}
        entries={projects.map(({ key, title, duration, points }) => ({
          key,
          title: title.trim(),
          dates: duration,
          text: inOneText(points),
        }))}
        add="Add a project"
        onAdd={(key) => {
          onChange({ ...form, projects: [...projects, { key, title: '', duration: '', points: '' }] })
        }}
        onRemove={(key) => {
          onChange({ ...form, projects: projects.filter((it) => it.key !== key) })
        }}
        fields={(key, firstField) => {
          const entry = projects.find((it) => it.key === key)
          if (!entry) return null
          const set = (changes: Partial<typeof entry>) => {
            onChange({
              ...form,
              projects: projects.map((it) => (it.key === key ? { ...it, ...changes } : it)),
            })
          }
          return (
            <>
              <Field
                id={firstField}
                label="Title"
                value={entry.title}
                invalid={problem?.section === 'projects' && problem.key === key}
                onChange={(title) => {
                  set({ title })
                }}
              />
              <Field
                label="Dates"
                value={entry.duration}
                onChange={(duration) => {
                  set({ duration })
                }}
              />
              <Field
                lines
                label="What you did"
                value={entry.points}
                onChange={(points) => {
                  set({ points })
                }}
              />
            </>
          )
        }}
      />
    </Section>
  )
}

const ADD_SKILL = 'add-skill'

export function SkillsSection({ form, onChange }: EditorProps) {
  const { skills, newSkill } = form
  const [known, setKnown] = useState<string>()
  const focusLater = useFocusLater()
  return (
    <Section title="Skills" id="skills">
      {skills.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {skills.map(({ skill }, i) => (
            <li key={skill} className="flex items-center rounded-sm bg-muted pl-3">
              {skill}
              <button
                type="button"
                aria-label={`Remove ${skill}`}
                className="flex min-h-11 min-w-11 items-center justify-center rounded-sm hover:bg-accent"
                onClick={() => {
                  onChange({ ...form, skills: skills.filter((_, at) => at !== i) })
                  focusLater(ADD_SKILL)
                }}
              >
                <X aria-hidden className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex w-full max-w-form flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (!newSkill.trim()) return
          const next = addSkills(skills, newSkill)
          if (next.length === skills.length) setKnown(newSkill.trim())
          else onChange({ ...form, skills: next, newSkill: '' })
        }}
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <Label htmlFor={ADD_SKILL}>Add a skill</Label>
          <Input
            id={ADD_SKILL}
            value={newSkill}
            autoComplete="off"
            className="scroll-mb-40"
            onChange={(event) => {
              onChange({ ...form, newSkill: event.target.value })
              setKnown(undefined)
            }}
          />
        </div>
        <Button type="submit" variant="outline">
          Add
        </Button>
        <p role="status" className="basis-full text-sm text-muted-foreground empty:hidden">
          {known && `${known} is there already.`}
        </p>
      </form>
    </Section>
  )
}
