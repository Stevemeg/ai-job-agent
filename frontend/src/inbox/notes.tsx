/** What the checker wrote in the margin. Each kind has a shape of its own, so
 * that the color is never the only difference. */
import { Check, CircleQuestionMark, FileText, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Claim, OpenPoint } from '@/api/applications'
import { inList, inWords, quoted } from '@/lib/words'

type Look = 'unsupported' | 'posting' | 'supported'

const LOOKS: Record<Look, { icon: LucideIcon; color: string }> = {
  unsupported: { icon: CircleQuestionMark, color: 'text-destructive' },
  posting: { icon: FileText, color: 'text-warning' },
  supported: { icon: Check, color: 'text-success' },
}

export function Note({ look, title, children }: { look: Look; title: string; children?: ReactNode }) {
  const { icon: Icon, color } = LOOKS[look]
  return (
    <div className="flex items-start gap-2.5">
      <Icon aria-hidden className={`size-5.5 shrink-0 ${color}`} />
      <div className="min-w-0 text-sm break-words">
        <p className={`text-base font-semibold ${color}`}>{title}</p>
        {children}
      </div>
    </div>
  )
}

export function PointNote({ point }: { point: OpenPoint }) {
  if (point.kind === 'claim') {
    return (
      <Note look="unsupported" title="No support in your profile">
        <p>{quoted(point.text)}</p>
        <p className="mt-1 text-muted-foreground">
          Edit the sentence, or keep it only if it is true.
        </p>
      </Note>
    )
  }
  if (point.kind === 'posting_name') {
    return (
      <Note look="posting" title={`${point.text} is from the job posting`}>
        <p className="text-muted-foreground">
          Fine when you mean their product. Your profile does not mention it.
        </p>
      </Note>
    )
  }
  return (
    <Note look="unsupported" title={`${point.text} is not in your profile`}>
      <p className="text-muted-foreground">Take it out, or keep it only if it is true.</p>
    </Note>
  )
}

const matches = (count: number) =>
  `${count} ${count === 1 ? 'claim matches' : 'claims match'} your profile`

/** The claims that passed: one line, closed. */
export function PassedClaims({ claims }: { claims: Claim[] }) {
  const { icon: Icon, color } = LOOKS.supported
  return (
    <details className="group text-sm">
      <summary
        className={`flex scroll-mb-40 cursor-pointer list-none items-start gap-2.5 text-base font-semibold ${color} [&::-webkit-details-marker]:hidden`}
      >
        <Icon aria-hidden className="size-5.5 shrink-0" />
        {matches(claims.length)}
      </summary>
      <ul className="ml-8">
        {claims.map((claim, i) => (
          <li key={i} className="mt-2 break-words">
            <p>{claim.claim}</p>
            <p className="text-muted-foreground">{quoted(claim.evidence_quote)}</p>
          </li>
        ))}
      </ul>
    </details>
  )
}

interface MarginProps {
  points: OpenPoint[]
  passed: Claim[]
  children?: ReactNode
}

/** Everything beside one paragraph or project: what is open comes first. */
export function Margin({ points, passed, children }: MarginProps) {
  const nothing = points.length === 0 && passed.length === 0 && !children
  return (
    <div className="flex flex-col gap-3.5">
      {points.map((point, i) => (
        <PointNote key={i} point={point} />
      ))}
      {children}
      {passed.length > 0 && <PassedClaims claims={passed} />}
      {nothing && <p className="text-sm text-muted-foreground">Nothing to check</p>}
    </div>
  )
}

/** "One claim has no support in your profile, and one name comes from ..." */
export function describePoints(points: OpenPoint[]): string {
  const count = (kind: OpenPoint['kind']) => points.filter((point) => point.kind === kind).length
  const [claims, flags, names] = [count('claim'), count('flag'), count('posting_name')]
  const parts = [
    claims > 0 && `${inWords(claims)} ${claims === 1 ? 'claim has' : 'claims have'} no support in your profile`,
    flags > 0 && `${inWords(flags)} ${flags === 1 ? 'word or number is' : 'words or numbers are'} not in your profile`,
    names > 0 && `${inWords(names)} ${names === 1 ? 'name comes' : 'names come'} from the job posting`,
  ].filter((part) => part !== false)
  return parts.length > 2 ? inList(parts) : parts.join(', and ')
}
