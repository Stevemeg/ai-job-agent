import { useEffect, useState } from 'react'
import { chooseTheme, followSystemTheme, storedTheme, THEMES, type Theme } from '@/lib/theme'

const LABELS: Record<Theme, string> = {
  system: 'System theme',
  light: 'Light theme',
  dark: 'Dark theme',
}

/** A native select: it works with a keyboard and on a phone as it is. */
export function ThemeSwitch() {
  const [theme, setTheme] = useState(storedTheme)
  useEffect(followSystemTheme, [])
  return (
    <select
      aria-label="Theme"
      value={theme}
      onChange={(event) => {
        const next = THEMES.find((option) => option === event.target.value) ?? 'system'
        setTheme(next)
        chooseTheme(next)
      }}
      className="-mx-1 min-h-11 cursor-pointer rounded-sm bg-transparent px-0 text-sm text-muted-foreground hover:text-foreground"
    >
      {THEMES.map((option) => (
        <option key={option} value={option}>
          {LABELS[option]}
        </option>
      ))}
    </select>
  )
}
