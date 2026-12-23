/**
 * Whether there is text on the page that nobody has saved. Leaving asks first:
 * another page (LeaveGuard), the tab itself (the browser asks), and the logout.
 */
import { useEffect, useSyncExternalStore } from 'react'

const holders = new Set<symbol>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const useHasUnsaved = (): boolean => useSyncExternalStore(subscribe, () => holders.size > 0)

/** Says so while `unsaved` is true and the component is there. */
export function useUnsaved(unsaved: boolean): void {
  useEffect(() => {
    if (!unsaved) return
    const holder = Symbol('unsaved')
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    holders.add(holder)
    window.addEventListener('beforeunload', ask)
    for (const listener of listeners) listener()
    return () => {
      holders.delete(holder)
      window.removeEventListener('beforeunload', ask)
      for (const listener of listeners) listener()
    }
  }, [unsaved])
}
