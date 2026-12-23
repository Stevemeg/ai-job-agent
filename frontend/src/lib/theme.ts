/** The theme: the user's choice, or the system's. Only the choice is stored. */
export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]

const KEY = 'theme'
const systemIsDark = () => window.matchMedia('(prefers-color-scheme: dark)')

function isTheme(value: string | null): value is Theme {
  return THEMES.some((theme) => theme === value)
}

export function storedTheme(): Theme {
  try {
    const value = localStorage.getItem(KEY)
    return isTheme(value) ? value : 'system'
  } catch {
    return 'system' // storage is blocked
  }
}

export function applyTheme(theme: Theme): void {
  const dark = theme === 'dark' || (theme === 'system' && systemIsDark().matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

export function chooseTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // It still applies until the page is reloaded.
  }
  applyTheme(theme)
}

/** Follow the system's changes while no theme was chosen. */
export function followSystemTheme(): () => void {
  const system = systemIsDark()
  const onChange = () => {
    applyTheme(storedTheme())
  }
  system.addEventListener('change', onChange)
  return () => {
    system.removeEventListener('change', onChange)
  }
}
