import { useEffect, useState, useSyncExternalStore } from 'react'
import { live, type LiveState } from '@/api/live'
import { getSession, subscribeToSession, type SessionState } from '@/api/session'

export function useSession(): SessionState {
  return useSyncExternalStore(subscribeToSession, getSession)
}

export function useLiveState(): LiveState {
  return useSyncExternalStore(live.subscribe, live.getState)
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', listener)
      return () => {
        list.removeEventListener('change', listener)
      }
    },
    () => window.matchMedia(query).matches,
  )
}

/** The navigation is a bar at the bottom (Tailwind's max-md). Only for what
 * is in another place there; how it looks is a matter of classes. */
export const useIsPhone = (): boolean => useMediaQuery('(width < 48rem)')

/** The list and what is chosen in it are side by side (Tailwind's desk). */
export const useIsDesk = (): boolean => useMediaQuery('(width >= 68.75rem)')

/** Moves the focus to the element with this id once it is drawn. */
export function useFocusLater(): (id: string) => void {
  const [target, setTarget] = useState<{ id: string }>()
  useEffect(() => {
    if (target) document.getElementById(target.id)?.focus()
  }, [target])
  return (id) => {
    setTarget({ id })
  }
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · Job Agent`
  }, [title])
}

/** [whole seconds left, start it]. It follows the clock, not the ticks: a
 * browser slows down the timers of a tab in the background. */
export function useCountdown(): [number, (seconds: number) => void] {
  const [left, setLeft] = useState(0)
  const [deadline, setDeadline] = useState<number>()
  useEffect(() => {
    if (deadline === undefined) return
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setLeft(seconds)
      if (seconds === 0) clearInterval(timer)
    }, 250)
    return () => {
      clearInterval(timer)
    }
  }, [deadline])
  const start = (seconds: number) => {
    setLeft(seconds)
    setDeadline(Date.now() + seconds * 1000)
  }
  return [left, start]
}
