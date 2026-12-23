import { useEffect, useState, useSyncExternalStore } from 'react'
import { live, type LiveState } from '@/api/live'
import { getSession, subscribeToSession, type SessionState } from '@/api/session'

export function useSession(): SessionState {
  return useSyncExternalStore(subscribeToSession, getSession)
}

export function useLiveState(): LiveState {
  return useSyncExternalStore(live.subscribe, live.getState)
}

export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · AI Job Agent`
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
