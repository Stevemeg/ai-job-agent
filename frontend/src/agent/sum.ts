/** How a drafting run got from all jobs to its drafts: a sum that adds up, from
 * the numbers the server wrote down for that run and from no others. */
import type { AgentRun } from '@/api/agent'
import { formatNumber } from '@/lib/format'
import { quoted } from '@/lib/words'

type Result = NonNullable<AgentRun['result']>

export interface SumLine {
  /** `less` is taken away; `total` has a line above it. */
  kind: 'start' | 'less' | 'total' | 'known'
  count: number
  text: string
  to?: 'memory' | 'inbox'
}

export interface Sum {
  title: string
  /** Empty: there was nothing to begin with. */
  lines: SumLine[]
  /** Whether every number is known, so that it adds up. */
  whole: boolean
}

const some = (count: number, one: string, more: string) => (count === 1 ? one : more)

const numberIn = (settings: Result['settings'], key: string): number | undefined => {
  const value = settings?.[key]
  return typeof value === 'number' ? value : undefined
}

function firstWord(settings: Result['settings']): string | undefined {
  const words = settings?.exclude_title_words
  const first: unknown = Array.isArray(words) ? words[0] : undefined
  return typeof first === 'string' ? first : undefined
}

export function sumOf(result: Result): Sum {
  const { considered, over_cap, excluded, settings } = result
  const started = result.dispatched?.length ?? 0
  const drafts = `${formatNumber(started)} ${some(started, 'draft', 'drafts')}`
  const word = firstWord(settings)
  const cap = numberIn(settings, 'max_drafts_per_run')
  const least = numberIn(settings, 'min_score')

  const without = (rule: string, one: string, more: string, to?: SumLine['to']) => {
    const count = excluded?.[rule] ?? 0
    return { count, text: some(count, one, more), ...(to && { to }) }
  }
  const like = word === undefined ? '' : `, like ${quoted(word)}`
  const rules = [
    without('location', 'is not in your locations', 'are not in your locations'),
    without('title', `has a title word you rule out${like}`, `have a title word you rule out${like}`),
    without('memory', 'is one to avoid', 'are ones to avoid', 'memory'),
  ].filter(({ count }) => count > 0)
  const end = {
    count: started,
    text: some(started, 'draft was started', 'drafts were started'),
    ...(started > 0 && { to: 'inbox' as const }),
  }

  const existing = result.skipped_existing
  const left = (considered ?? 0) - rules.reduce((sum, { count }) => sum + count, 0)
  if (considered == null || over_cap == null || left - over_cap - existing !== started) {
    return {
      title: started === 0 ? 'Nothing to draft this time' : `${drafts} ${some(started, 'was', 'were')} started`,
      lines: [...rules, end].map((line) => ({ kind: 'known', ...line })),
      whole: false,
    }
  }

  const title =
    started === 0
      ? 'Nothing to draft this time'
      : `From ${formatNumber(considered)} ${some(considered, 'job', 'jobs')} to ${drafts}`
  if (considered === 0) return { title, lines: [], whole: true }
  const later: Omit<SumLine, 'kind'>[] = [
    {
      count: over_cap,
      text: `${some(over_cap, 'waits', 'wait')}, because one run starts ${
        cap === undefined ? 'only so many' : `${formatNumber(cap)} at most`
      }`,
    },
    { count: existing, text: `had a draft already when it got there` },
  ].filter(({ count }) => count > 0)
  const score =
    least === undefined ? some(considered, 'scores high enough', 'score high enough') : `${some(considered, 'scores', 'score')} ${formatNumber(least)} or more`
  return {
    title,
    lines: [
      {
        kind: 'start',
        count: considered,
        text: `${some(considered, 'job', 'jobs')} ${score} and ${some(considered, 'has', 'have')} no draft yet`,
      },
      ...rules.map((line) => ({ kind: 'less' as const, ...line })),
      ...(rules.length > 0 && later.length > 0
        ? [{ kind: 'total' as const, count: left, text: some(left, 'is left', 'are left') }]
        : []),
      ...later.map((line) => ({ kind: 'less' as const, ...line })),
      { kind: 'total', ...end },
    ],
    whole: true,
  }
}
