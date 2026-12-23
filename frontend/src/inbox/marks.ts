/**
 * Where the checker's marks go in a text (docs/design/u3/DESIGN.md, "Marks and
 * text").
 *
 * A flag is an exact string from the text. A claim is the checker's paraphrase
 * and names only its paragraph, so it marks a sentence only if that one clearly
 * holds its words. In doubt nothing is marked: the note beside the text says it.
 */
import type { OpenPoint } from '@/api/applications'

export type Tone = 'unsupported' | 'posting'

export interface Segment {
  text: string
  tone?: Tone
}

interface Range {
  start: number
  end: number
  tone: Tone
}

export const toneOf = (point: OpenPoint): Tone =>
  point.kind === 'posting_name' ? 'posting' : 'unsupported'

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Every place where the flag stands by itself: "RAG" is not in "fragment".
 * The API reports a number without its separators, "40000" for "40,000". */
export function occurrences(text: string, flag: string): { start: number; end: number }[] {
  if (flag === '') return []
  const number = /^\d/.test(flag)
  const body = number ? Array.from(flag, escape).join('[,\\s]?') : escape(flag)
  const before = /^[\p{L}\p{N}]/u.test(flag) ? '(?<![\\p{L}\\p{N}]|\\p{N}[.,])' : ''
  const after = /[\p{L}\p{N}]$/u.test(flag) ? `(?![\\p{L}\\p{N}]${number ? '|[.,]\\d' : ''})` : ''
  return [...text.matchAll(new RegExp(before + body + after, 'gu'))].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }))
}

const SMALL_WORDS = new Set(
  (
    'a an and are as at be been but by for from had has have i in into is it its me my of on or our ' +
    'so than that the their them then these they this to was we were what when which who will with ' +
    'you your also candidate'
  ).split(' '),
)

/** The words that carry the meaning, without their usual endings. */
function meaning(text: string): Set<string> {
  const words = text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(\d),(?=\d)/g, '$1')
    .split(/[^\p{L}\p{N}%+#.]+/u)
    .map((word) => word.replace(/^\.+|\.+$/g, ''))
    .filter((word) => word !== '' && !SMALL_WORDS.has(word))
  return new Set(
    words.map((word) =>
      /\d/.test(word) || word.length < 5 ? word : word.replace(/(?:ing|ed|es|s)$/, ''),
    ),
  )
}

const MIN_WORDS = 2
const MIN_SHARE = 0.75

/** Whether the sentence clearly says the claim: nearly all of its words, and
 * every number. A short claim needs all of them. */
function holds(sentence: Set<string>, claim: Set<string>): boolean {
  if (claim.size < MIN_WORDS) return false
  const missing = [...claim].filter((word) => !sentence.has(word))
  if (missing.some((word) => /\d/.test(word))) return false
  if (claim.size <= 3) return missing.length === 0
  return 1 - missing.length / claim.size >= MIN_SHARE
}

const sentences = new Intl.Segmenter('en', { granularity: 'sentence' })

/** The one sentence that holds the claim. Two that do are a doubt. */
export function sentenceOf(text: string, claim: string): { start: number; end: number } | undefined {
  const words = meaning(claim)
  const found = [...sentences.segment(text)].filter(({ segment }) => holds(meaning(segment), words))
  const [only] = found
  if (!only || found.length > 1) return undefined
  return { start: only.index, end: only.index + only.segment.trimEnd().length }
}

/** The text in pieces, each with its mark. Joined, they are the text again. */
export function segments(text: string, points: OpenPoint[]): Segment[] {
  const ranges = points.flatMap((point): Range[] => {
    const tone = toneOf(point)
    if (point.kind !== 'claim') return occurrences(text, point.text).map((at) => ({ ...at, tone }))
    const at = sentenceOf(text, point.text)
    return at ? [{ ...at, tone }] : []
  })
  const cuts = [...new Set([0, text.length, ...ranges.flatMap(({ start, end }) => [start, end])])]
  cuts.sort((a, b) => a - b)
  return cuts.slice(1).map((end, i) => {
    const start = cuts[i] ?? 0
    const over = ranges.filter((range) => range.start <= start && range.end >= end)
    // A name from the posting stays one inside a sentence that is marked.
    const range = over.find(({ tone }) => tone === 'posting') ?? over[0]
    return { text: text.slice(start, end), ...(range && { tone: range.tone }) }
  })
}
