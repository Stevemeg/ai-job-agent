const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: 'medium' })
const number = new Intl.NumberFormat()

const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const dayWithYear = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export const formatDateTime = (value: string): string => dateTime.format(new Date(value))
export const formatClock = (epochMs: number): string => clock.format(epochMs)
export const formatNumber = (value: number): string => number.format(value)

const DAY_MS = 24 * 60 * 60 * 1000
const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0)

/** "tomorrow", "today", "yesterday", "Dec 21", and with the year if it is another one. */
export function formatDay(value: string, now = Date.now()): string {
  const date = new Date(value)
  const days = Math.round((midnight(now) - midnight(date.getTime())) / DAY_MS)
  if (days === -1) return 'tomorrow'
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  const sameYear = date.getFullYear() === new Date(now).getFullYear()
  return (sameYear ? day : dayWithYear).format(date)
}

/** "today", "yesterday", "8 days ago". */
export function formatDaysAgo(value: string, now = Date.now()): string {
  const days = Math.round((midnight(now) - midnight(Date.parse(value))) / DAY_MS)
  if (days <= 0) return 'today'
  return days === 1 ? 'yesterday' : `${days} days ago`
}

const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' })

/** "today at 4:20 PM", for the middle of a sentence. */
export const formatDayTime = (value: string): string =>
  `${formatDay(value)} at ${time.format(new Date(value))}`

/** "Today, 4:20 PM", "Dec 15, 4:20 PM", or only the day. */
export function formatMoment(value: string, what: 'day' | 'minute' = 'minute'): string {
  const said = formatDay(value)
  const start = said.charAt(0).toUpperCase() + said.slice(1)
  return what === 'day' ? start : `${start}, ${time.format(new Date(value))}`
}

/** "just now", "5 minutes ago", "3 hours ago", then the day. */
export function formatAgo(value: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(value)) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  return formatDay(value, now)
}

export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`
  return `${(seconds / 3600).toFixed(1)} h`
}
