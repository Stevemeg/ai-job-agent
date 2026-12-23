/** The match score and its parts (docs/design/u3/DESIGN.md, "Score bars"). */
import type { ReactNode } from 'react'

export type Breakdown = Record<string, number>

/** The score is these four, each from 0 to 1, times their weight
 * (backend/config.py, WEIGHTS; docs/API.md). */
const PARTS = [
  { key: 'skill_overlap', label: 'Skills you share', weight: 40 },
  { key: 'semantic', label: 'Fit with the description', weight: 30 },
  { key: 'role', label: 'Role', weight: 20 },
  { key: 'seniority', label: 'Seniority', weight: 10 },
] as const
const HEAVIEST = PARTS[0].weight

export const formatScore = (score: number | null | undefined): string =>
  score === null || score === undefined ? '–' : String(Math.round(score))

const share = (breakdown: Breakdown, key: string) =>
  Math.min(1, Math.max(0, breakdown[key] ?? 0))
const percent = (value: number) => `${value.toFixed(2)}%`

/** In percent of the whole bar: the four segments with a gap between them. */
const GAP = 1
const SEGMENTS = PARTS.map(({ key, weight }, i) => {
  const scale = (100 - GAP * (PARTS.length - 1)) / 100
  const before = PARTS.slice(0, i).reduce((sum, part) => sum + part.weight * scale + GAP, 0)
  return { key, x: before, width: weight * scale }
})

/** The whole score in one line: segments as wide as their weights. Only for
 * the eye: the numbers stand next to it. */
export function ScoreBar({ breakdown }: { breakdown: Breakdown }) {
  return (
    <svg aria-hidden width="100%" height="5" className="block">
      {SEGMENTS.map(({ key, x, width }) => (
        <g key={key}>
          <rect x={percent(x)} width={percent(width)} height="5" rx="1" className="fill-track" />
          <rect
            x={percent(x)}
            width={percent(width * share(breakdown, key))}
            height="5"
            rx="1"
            className="fill-primary"
          />
        </g>
      ))}
    </svg>
  )
}

/** One line for each part, with its points. */
export function ScoreParts({ breakdown }: { breakdown: Breakdown }) {
  return (
    <dl className="flex flex-col gap-3">
      {PARTS.map(({ key, label, weight }) => {
        const width = (weight / HEAVIEST) * 100
        return (
          <div key={key} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <dt className="flex-2 basis-40">{label}</dt>
            <dd className="order-last w-24 text-right">
              {(share(breakdown, key) * weight).toFixed(1)} of {weight}
            </dd>
            <dd aria-hidden className="flex-3 basis-40 max-md:order-last max-md:basis-full">
              <svg width="100%" height="10" className="block">
                <rect width={percent(width)} height="10" rx="2" className="fill-track" />
                <rect
                  width={percent(width * share(breakdown, key))}
                  height="10"
                  rx="2"
                  className="fill-primary"
                />
              </svg>
            </dd>
          </div>
        )
      })}
    </dl>
  )
}

interface Skills {
  strong_matches?: string[]
  likely_matches?: string[]
  missing_skills?: string[]
}

/** The profile's skills by what the posting says about them. The API knows
 * only these: what the job asks for and the profile lacks is not in it. */
export function SkillColumns({ skills }: { skills: Skills }) {
  const columns = [
    { title: 'You have', skills: skills.strong_matches, look: 'bg-mark-supported text-success' },
    { title: 'Probably', skills: skills.likely_matches, look: 'bg-muted' },
    {
      title: 'Not in the posting',
      skills: skills.missing_skills,
      look: 'border border-input',
    },
  ]
  return (
    <div className="grid gap-x-8 gap-y-5 md:grid-cols-3">
      {columns.map(({ title, skills: names = [], look }) => (
        <div key={title}>
          <h4 className="font-semibold">{title}</h4>
          {names.length === 0 ? (
            <p className="mt-2 text-muted-foreground">None</p>
          ) : (
            <ul className="mt-2 flex flex-wrap gap-2">
              {names.map((name) => (
                <li key={name} className={`rounded-sm px-3 py-1 ${look}`}>
                  {name}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  )
}

interface ScoreExplanationProps {
  score: number | null | undefined
  breakdown: Breakdown | null | undefined
  skills: Skills | null | undefined
  /** A line below the parts. */
  children?: ReactNode
}

export function ScoreExplanation({ score, breakdown, skills, children }: ScoreExplanationProps) {
  return (
    <>
      <section className="flex max-w-page flex-col gap-4">
        <h3 className="text-lg leading-tight font-semibold">Why it scored {formatScore(score)}</h3>
        {breakdown ? (
          <ScoreParts breakdown={breakdown} />
        ) : (
          <p className="text-muted-foreground">The parts of this score are no longer known.</p>
        )}
        {children}
      </section>
      {skills && (
        <section className="flex max-w-page flex-col gap-4">
          <h3 className="sr-only">Your skills and this job</h3>
          <SkillColumns skills={skills} />
        </section>
      )}
    </>
  )
}
