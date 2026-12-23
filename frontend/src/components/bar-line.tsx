/** One amount of a most: only for the eye, the numbers stand next to it. An
 * SVG, because the CSP allows no inline styles. */
interface BarLineProps {
  /** From 0 to 1. */
  share: number
  /** How much of the space the whole bar takes, from 0 to 1. */
  width?: number
}

const percent = (value: number) => `${(Math.min(1, Math.max(0, value)) * 100).toFixed(2)}%`

export function BarLine({ share, width = 1 }: BarLineProps) {
  return (
    <svg aria-hidden width="100%" height="10" className="block">
      <rect width={percent(width)} height="10" rx="2" className="fill-track" />
      <rect
        width={percent(width * Math.min(1, Math.max(0, share)))}
        height="10"
        rx="2"
        className="fill-primary"
      />
    </svg>
  )
}
