import type { PageTab } from '@/components/page-header'

export const PROFILE = '/profile'
export const COMPARE = `${PROFILE}/compare`

export const PROFILE_TABS: PageTab[] = [
  { to: PROFILE, label: 'Details' },
  { to: COMPARE, label: 'How you compare' },
]
