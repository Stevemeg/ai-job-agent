/**
 * Where to go after the login: the page that was asked for, carried in
 * ?next=. Anyone can write that parameter into a link, so only a path on
 * this origin is accepted.
 */
export const HOME = '/status'
export const LOGIN = '/login'

export function safeReturnPath(next: string | null, origin = window.location.origin): string {
  if (!next?.startsWith('/')) return HOME
  let url: URL
  try {
    // The parser decides, not a pattern: it knows that "/\evil.example" and
    // "/<tab>/evil.example" are other hosts.
    url = new URL(next, origin)
  } catch {
    return HOME
  }
  // "/.//evil.example" stays on this origin but leaves a path that would be
  // read as a host the next time.
  if (url.origin !== origin || url.pathname.startsWith('//')) return HOME
  if (url.pathname === LOGIN) return HOME
  return url.pathname + url.search + url.hash
}

/** The login page that leads back to `location`. */
export function loginPath(location: { pathname: string; search: string; hash: string }): string {
  const here = location.pathname + location.search + location.hash
  const next = safeReturnPath(here)
  return next === HOME ? LOGIN : `${LOGIN}?${new URLSearchParams({ next }).toString()}`
}
