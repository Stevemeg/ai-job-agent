/**
 * What someone wrote and nobody has saved, outside React: a live update, a
 * lost connection or a session that ends must not take it away. A session that
 * ends leads to the login and back, without a reload, and the text is still
 * there. A logout forgets it.
 */
import { useSyncExternalStore } from 'react'
import { getSession, subscribeToSession } from '@/api/session'

const stores = new Set<() => void>()

export function forgetKept(): void {
  for (const forget of stores) forget()
}

subscribeToSession(() => {
  const session = getSession()
  if (session.status === 'none' && session.reason === 'logout') forgetKept()
})

export function keptStore<Key, Value>() {
  const kept = new Map<Key, Value>()
  const listeners = new Set<() => void>()
  const announce = () => {
    for (const listener of listeners) listener()
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  stores.add(() => {
    kept.clear()
    announce()
  })
  return {
    useKept: (key: Key): Value | undefined => useSyncExternalStore(subscribe, () => kept.get(key)),
    keep: (key: Key, value: Value | undefined) => {
      if (value === undefined) kept.delete(key)
      else kept.set(key, value)
      announce()
    },
  }
}
