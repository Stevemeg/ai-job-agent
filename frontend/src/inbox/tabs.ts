/** An application's three tabs. Each has an address of its own. */
export type Tab = 'letter' | 'resume' | 'match'

export const TABS: { tab: Tab; label: string; short: string }[] = [
  { tab: 'letter', label: 'Cover letter', short: 'Letter' },
  { tab: 'resume', label: 'Resume changes', short: 'Resume' },
  { tab: 'match', label: 'Why it matched', short: 'Match' },
]

export const INBOX = '/inbox'

/** The letter has the application's own address; the others are below it. */
export const tabPath = (id: number, tab: Tab): string =>
  tab === 'letter' ? `${INBOX}/${id}` : `${INBOX}/${id}/${tab}`

/** From the address. undefined: there is no such tab. */
export function tabFrom(param: string | undefined): Tab | undefined {
  if (param === undefined) return 'letter'
  return param === 'resume' || param === 'match' ? param : undefined
}
