/**
 * Two people changed the same thing, or one person in two tabs. What only one
 * of them touched is taken from that one, and what both touched is asked
 * about. Used by the letter's editor and by the profile.
 */

type Same<T> = (a: T, b: T) => boolean

/** Whose text goes on: `base` is what both started from. */
export function whose<T>(base: T, mine: T, theirs: T, same: Same<T>): 'mine' | 'theirs' | 'ask' {
  if (same(mine, base) || same(mine, theirs)) return 'theirs'
  return same(theirs, base) ? 'mine' : 'ask'
}

/** Entries of `base` and what became of them. One side is empty where some
 * were added or taken out. */
export interface Run {
  base: number[]
  latest: number[]
}

/** The longest list of entries that both have, in the same order. */
function common<T>(a: T[], b: T[], same: Same<T>): [number, number][] {
  const lengths = a.map(() => b.map(() => 0))
  const at = (i: number, j: number) => lengths[i]?.[j] ?? 0
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = lengths[i]
      if (!row) continue
      row[j] = same(a[i] as T, b[j] as T)
        ? at(i + 1, j + 1) + 1
        : Math.max(at(i + 1, j), at(i, j + 1))
    }
  }
  const pairs: [number, number][] = []
  let [i, j] = [0, 0]
  while (i < a.length && j < b.length) {
    if (same(a[i] as T, b[j] as T)) pairs.push([i++, j++])
    else if (at(i + 1, j) >= at(i, j + 1)) i++
    else j++
  }
  return pairs
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

/** `base` and `latest` side by side: a run for each pair that is the same,
 * and one for whatever is between two of them. */
export function align<T>(base: T[], latest: T[], same: Same<T>): Run[] {
  const runs: Run[] = []
  let [i, j] = [0, 0]
  for (const [nextI, nextJ] of [...common(base, latest, same), [base.length, latest.length]] as const) {
    if (nextI > i || nextJ > j) runs.push({ base: range(i, nextI), latest: range(j, nextJ) })
    if (nextI < base.length && nextJ < latest.length) runs.push({ base: [nextI], latest: [nextJ] })
    ;[i, j] = [nextI + 1, nextJ + 1]
  }
  return runs
}
