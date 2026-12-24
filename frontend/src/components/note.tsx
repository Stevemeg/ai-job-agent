/** A note beside a text. Each kind has a shape of its own, so that the color is
 * never the only difference. */
import { Check, CircleQuestionMark, FileText, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

type Look = 'unsupported' | 'posting' | 'supported' | 'question'

export const LOOKS: Record<Look, { icon: LucideIcon; color: string }> = {
  unsupported: { icon: CircleQuestionMark, color: 'text-destructive' },
  posting: { icon: FileText, color: 'text-warning' },
  supported: { icon: Check, color: 'text-success' },
  // Nothing is wrong yet: no color.
  question: { icon: CircleQuestionMark, color: '' },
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
