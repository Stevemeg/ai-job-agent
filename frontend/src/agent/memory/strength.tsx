/** How much a preference counts. */
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** That of two approvals (backend/agent/memory.py, STATED_DEFAULT_WEIGHT). */
export const USUAL_STRENGTH = '2'
const MOST = 100

/** undefined: not a strength. */
export function strengthIn(text: string): number | undefined {
  const value = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && value >= 0 && value <= MOST ? value : undefined
}

interface StrengthFieldProps {
  id: string
  value: string
  onChange: (value: string) => void
}

export function StrengthField({ id, value, onChange }: StrengthFieldProps) {
  const wrong = strengthIn(value) === undefined
  return (
    <div className="flex min-w-0 basis-40 flex-col gap-1.5">
      <Label htmlFor={id}>Strength</Label>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={wrong}
        aria-describedby={`${id}-hint`}
        value={value}
        onChange={(event) => {
          onChange(event.target.value)
        }}
      />
      <p id={`${id}-hint`} className={wrong ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}>
        {wrong ? `A number from 0 to ${MOST}.` : 'Counts like that many approvals'}
      </p>
    </div>
  )
}
