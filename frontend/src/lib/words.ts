/** Numbers, lists and errors as a sentence says them. */
import { formatNumber } from './format'

const WORDS =
  'no one two three four five six seven eight nine ten eleven twelve'.split(' ')

export const inWords = (count: number): string => WORDS[count] ?? formatNumber(count)

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

const list = new Intl.ListFormat('en', { type: 'conjunction' })

/** "a", "a and b", "a, b, and c". */
export const inList = (items: string[]): string => list.format(items)

export const quoted = (text: string): string => `“${text}”`

/** The API keeps errors as "<type>: <message>". The ones a person can do
 * something about, in plain words; any other as it is. */
const ERRORS: [RegExp, string][] = [
  [/^LLMUnavailableError\b/, 'The language model could not be reached.'],
  [/^LLMRateLimitedError\b/, 'The language model takes no more requests for the moment.'],
  [/^LLMBudgetExceededError\b/, 'Today’s budget for the language model is used up.'],
  [/^VerifierOutputError\b/, 'The checker’s answer could not be read.'],
  [/\bGmail\b/, 'Gmail did not answer.'],
  [/^AllSourcesFailed\b/, 'No job board answered. Is there an internet connection?'],
]

export function explainError(error: string | null | undefined): string {
  if (!error) return 'It stopped without an error message.'
  return ERRORS.find(([pattern]) => pattern.test(error))?.[1] ?? error
}
