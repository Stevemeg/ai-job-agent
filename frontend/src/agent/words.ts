/** What the agent's tasks and the job boards say, in plain words. */
import type { AgentRun, Scan } from '@/api/agent'
import { explainError } from '@/lib/words'

/** Why a job board did not answer (backend/job_scraper/ats_collector.py). */
const BOARD_ERRORS: [RegExp, string][] = [
  [/HTTP 404/, 'page not found'],
  [/HTTP 429/, 'too many requests'],
  [/HTTP 4\d\d/, 'it refused the request'],
  [/HTTP 5\d\d/, 'an error on its side'],
  [/Timeout|timed out/, 'it took too long'],
  [/ConnectionError|SSLError|ProxyError/, 'it could not be reached'],
  [/unexpected response|JSONDecodeError/, 'its answer could not be read'],
]

export const explainBoard = (error: string): string =>
  BOARD_ERRORS.find(([pattern]) => pattern.test(error))?.[1] ?? error

/** A run that didn't get through at once (backend/services/task_status.py).
 * undefined: it is simply running. */
export function troubleOf({ detail, attempts, max_attempts }: AgentRun | Scan): string | undefined {
  const failed = /retrying: .*? failed \((.*)\)\.$/s.exec(detail)
  if (failed) {
    const of = max_attempts == null ? '' : ` of ${max_attempts}`
    return `Attempt ${attempts}${of} did not finish. ${explainError(failed[1])} It is tried again.`
  }
  if (detail.includes(' stalled ')) {
    return 'The worker that did it stopped answering. Another one takes over.'
  }
  return undefined
}
