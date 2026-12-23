/** "Tell it something" (docs/design/u4/screens/AgentMemory.png). */
import { useState } from 'react'
import { useAddMemory, type Memory } from '@/api/memory'
import { Failure } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select } from '@/components/ui/select'
import { useFocusLater } from '@/lib/hooks'
import { StrengthField, strengthIn, USUAL_STRENGTH } from './strength'
import { isPreference, KINDS } from './words'

interface TellItProps {
  onAdded: (memory: Memory) => void
}

export function TellIt({ onAdded }: TellItProps) {
  const add = useAddMemory()
  const focus = useFocusLater()
  const [chosen, setChosen] = useState(KINDS[0])
  const [value, setValue] = useState('')
  const [strength, setStrength] = useState(USUAL_STRENGTH)
  const [missing, setMissing] = useState(false)
  const kind = chosen?.kind ?? 'note'
  const weight = isPreference(kind) ? strengthIn(strength) : undefined
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        const said = value.trim()
        setMissing(said === '')
        if (said === '') {
          focus('memory-value')
          return
        }
        if (isPreference(kind) && weight === undefined) {
          focus('memory-strength')
          return
        }
        add.run(
          { kind, value: said, ...(weight !== undefined && { weight }) },
          {
            onSuccess: (memory) => {
              setValue('')
              setStrength(USUAL_STRENGTH)
              onAdded(memory)
              focus('memory-value')
            },
          },
        )
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-2 basis-60 flex-col gap-1.5">
          <Label htmlFor="memory-kind">Tell it something</Label>
          <Select
            id="memory-kind"
            value={kind}
            onChange={(event) => {
              setChosen(KINDS.find((it) => it.kind === event.target.value))
              add.reset()
            }}
          >
            {KINDS.map((it) => (
              <option key={it.kind} value={it.kind}>
                {it.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex min-w-0 flex-3 basis-60 flex-col gap-1.5">
          <Label htmlFor="memory-value">{chosen?.field ?? 'Company, word or place'}</Label>
          <Input
            id="memory-value"
            autoComplete="off"
            maxLength={kind === 'note' ? 2000 : 200}
            aria-invalid={missing}
            {...(missing && { 'aria-describedby': 'memory-missing' })}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
              setMissing(false)
            }}
          />
          {missing && (
            <p id="memory-missing" className="text-destructive">
              Say what it is about.
            </p>
          )}
        </div>
        {isPreference(kind) && (
          <StrengthField id="memory-strength" value={strength} onChange={setStrength} />
        )}
        <Button type="submit" className="mt-6.5" disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add'}
        </Button>
      </div>
      {kind === 'note' && (
        <p className="text-muted-foreground">A note is only for you. It changes nothing.</p>
      )}
      {add.isError &&
        (add.error.status === 409 ? (
          <p role="alert" className="text-destructive">
            You told it that already. You can change it below.
          </p>
        ) : (
          <Failure error={add.error} />
        ))}
    </form>
  )
}
