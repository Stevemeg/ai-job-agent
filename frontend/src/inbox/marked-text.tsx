import type { OpenPoint } from '@/api/applications'
import { segments, type Tone } from './marks'

const TONES: Record<Tone, string> = {
  unsupported: 'bg-mark-unsupported',
  posting: 'bg-mark-posting',
}

/** The text with the checker's marks in it. Always text: whatever a letter
 * contains, nothing of it becomes HTML. */
export function MarkedText({ text, points }: { text: string; points: OpenPoint[] }) {
  return segments(text, points).map((segment, i) =>
    segment.tone ? (
      <mark key={i} className={`${TONES[segment.tone]} box-decoration-clone text-inherit`}>
        {segment.text}
      </mark>
    ) : (
      segment.text
    ),
  )
}
