import type { PageTab } from '@/components/page-header'

export const AGENT = '/agent'
export const MEMORY = `${AGENT}/memory`

export const AGENT_TABS: PageTab[] = [
  { to: AGENT, label: 'Activity' },
  { to: MEMORY, label: 'What it learned' },
]
