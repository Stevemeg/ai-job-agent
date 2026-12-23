import { useEffect, useState } from 'react'
import { chooseTheme, followSystemTheme, storedTheme, THEMES, type Theme } from '@/lib/theme'

const LABELS: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' }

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
      className="h-9 rounded-md border border-input bg-card px-2 text-base md:text-sm"
    >
      {THEMES.map((option) => (
        <option key={option} value={option}>
          {LABELS[option]}
        </option>
      ))}
    </select>
  )
}
