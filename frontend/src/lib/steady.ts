/** Lists that don't move while someone is in them. */
import { useEffect, useState, type RefObject } from 'react'

/** Whether the pointer or the keyboard is in the element. */
export function useInUse(ref: RefObject<HTMLElement | null>): boolean {
  const [pointed, setPointed] = useState(false)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const listening = new AbortController()
    const on = <Type extends keyof HTMLElementEventMap>(
      type: Type,
      listener: (event: HTMLElementEventMap[Type]) => void,
    ) => {
      element.addEventListener(type, listener, { signal: listening.signal })
    }
    on('pointerenter', (event) => {
      // A finger has left when it is lifted, which not every browser says.
      setPointed(event.pointerType !== 'touch')
    })
    on('pointerleave', () => {
      setPointed(false)
    })
    // Only the keyboard's: a click also leaves the focus here, for good.
    on('focusin', ({ target }) => {
      setFocused(target instanceof Element && target.matches(':focus-visible'))
    })
    on('focusout', () => {
      setFocused(false)
    })
    return () => {
      listening.abort()
    }
  }, [ref])
  return pointed || focused
}

interface Steady<Data> {
  shown: Data | undefined
  /** There is something newer that would move the rows. */
  changed: boolean
  /** Show it, now or as soon as it comes. */
  letGo: () => void
}

/**
 * The newest data, but not while `busy` if it would move the rows: `layoutOf`
 * says which rows there are and where. A row's own text may change.
 *
 * `scope` is what the user asked for, such as the filters. The answer to a new
 * question is always shown; null says that it isn't there yet.
 */
export function useSteady<Data>(
  latest: Data | undefined,
  layoutOf: (data: Data) => string,
  busy: boolean,
  scope: string | null = '',
): Steady<Data> {
  const [held, setHeld] = useState({ data: latest, scope: scope ?? '' })
  const [open, setOpen] = useState(false)
  const moved =
    latest !== undefined &&
    held.data !== undefined &&
    scope === held.scope &&
    layoutOf(latest) !== layoutOf(held.data)
  const waits = moved && busy && !open
  if (scope !== null && !waits && (latest !== held.data || scope !== held.scope)) {
    setHeld({ data: latest, scope })
    if (moved && open) setOpen(false)
  }
  return {
    shown: held.data,
    changed: waits,
    letGo: () => {
      setOpen(true)
    },
  }
}
