/** A list and what is chosen in it: the Inbox and the Jobs. Side by side on the
 * desk, each scrolling by itself; below that two pages, with a way back. */
import { cn } from 'cn'
import { ChevronLeft } from 'lucide-react'
import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { Link, useLocation, type To } from 'react-router'
import { useIsDesk } from '@/lib/hooks'
import { Button, buttonVariants } from './ui/button'

interface SplitPageProps {
  list: ReactNode
  /** The list's width on the desk. */
  listClass: string
  /** Whether something is chosen. */
  open: boolean
  /** What is chosen, or what stands there until then. */
  children: ReactNode
}

export function SplitPage({ list, listClass, open, children }: SplitPageProps) {
  const desk = useIsDesk()
  return (
    <div className="desk:flex">
      {(desk || !open) && (
        <div
          className={cn('px-2 py-6 desk:h-dvh desk:shrink-0 desk:overflow-y-auto', listClass)}
        >
          {list}
        </div>
      )}
      {(desk || open) && <div className="min-w-0 flex-1 bg-card">{children}</div>}
    </div>
  )
}

/** The white sheet. What scrolls is the sheet on the desk, else the window. */
export function Sheet({ children }: { children: ReactNode }) {
  const desk = useIsDesk()
  useEffect(() => {
    if (!desk) window.scrollTo(0, 0)
  }, [desk])
  return (
    <article className="flex min-h-dvh flex-col bg-card desk:h-dvh desk:overflow-y-auto">
      {children}
    </article>
  )
}

export interface Back {
  to: To
  label: string
}

/** Not on the desk, where the list is right there. */
export function BackLink({ to, label }: Back) {
  const desk = useIsDesk()
  if (desk) return null
  return (
    <Link
      to={to}
      className={cn(buttonVariants({ variant: 'link', size: 'inline' }), 'self-start no-underline')}
    >
      <ChevronLeft aria-hidden />
      {label}
    </Link>
  )
}

interface SheetHeaderProps {
  back: Back
  title: string
  titleRef?: Ref<HTMLHeadingElement>
  /** The line below the title. */
  about: string
  posting: string | null | undefined
  /** To other pages of the app about it, before the posting. */
  links?: ReactNode
  /** The tabs. */
  children?: ReactNode
}

export function SheetHeader(props: SheetHeaderProps) {
  const { back, title, titleRef, about, posting, links, children } = props
  // On the desk the list has the h1.
  const Title = useIsDesk() ? 'h2' : 'h1'
  return (
    <header
      className={cn('flex flex-col border-b px-5 pt-2 md:px-8 desk:pt-6', !children && 'pb-4 desk:pb-6')}
    >
      <BackLink {...back} />
      <div className="flex flex-wrap items-start justify-between gap-x-6">
        <div className="min-w-0 max-desk:mt-1 md:flex-1 md:basis-80">
          <Title
            ref={titleRef}
            tabIndex={-1}
            className="text-2xl leading-tight font-bold break-words"
          >
            {title}
          </Title>
          <p className="mt-1 text-muted-foreground">{about}</p>
        </div>
        {(links !== undefined || posting) && (
          <div className="flex flex-wrap gap-x-6">
            {links}
            {posting && <PostingLink href={posting} look="link" />}
          </div>
        )}
      </div>
      {children}
    </header>
  )
}

interface PostingLinkProps {
  href: string
  look: 'link' | 'default' | 'outline'
}

/** Opens in a tab of its own: the application stays where it is. */
export function PostingLink({ href, look }: PostingLinkProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={buttonVariants({ variant: look, size: look === 'link' ? 'inline' : 'default' })}
    >
      Open the job posting
    </a>
  )
}

/** Something newer is there, but it would move the rows (src/lib/steady.ts). */
export function ListChanged({ changed, onShow }: { changed: boolean; onShow: () => void }) {
  return (
    <div role="status" className={cn(!changed && 'sr-only')}>
      {changed && (
        <div className="mx-3 flex flex-wrap items-center justify-between gap-x-3 rounded-md bg-muted px-3 py-1">
          The list has changed.
          <Button variant="link" size="inline" onClick={onShow}>
            Show it
          </Button>
        </div>
      )}
    </div>
  )
}

/** How a row of the list looks. The chosen one is white and joins the sheet. */
export const LIST_ROW = 'rounded-md px-3 aria-[current=page]:bg-card hover:bg-accent'
/** Rows with a line between them, but none at the chosen one. */
export const LIST = 'divide-y divide-border-strong'
export const LIST_ITEM = 'has-aria-[current=page]:border-transparent'

/** In the history entry: a decision led here, so the focus goes to the title. */
export const ARRIVED = { arrived: true }

export function useFocusOnArrival<T extends HTMLElement>() {
  const target = useRef<T>(null)
  const state: unknown = useLocation().state
  const arrived = typeof state === 'object' && state !== null && 'arrived' in state
  useEffect(() => {
    if (arrived) target.current?.focus()
  }, [arrived])
  return target
}
