/** One memory: in use or not, why it is there, and changing it. */
import { cn } from 'cn'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useDeleteMemory, useEditMemory, type Memory } from '@/api/memory'
import type { ApiError } from '@/api/errors'
import { Failure } from '@/components/panel'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { tabPath } from '@/inbox/tabs'
import { formatDay, formatNumber } from '@/lib/format'
import { StrengthField, strengthIn } from './strength'
import { countsOf, decisionsOf, isPreference, KINDS, sentenceOf, valueOf } from './words'

export interface RowProps {
  memory: Memory
  editing: boolean
  onEdit: (editing: boolean) => void
  /** It is done: what happened, in a sentence. */
  onDone: (said: string) => void
}

export function MemoryRow(props: RowProps) {
  const { memory, editing } = props
  return (
    <li className="py-3.5">
      {editing ? <Edit {...props} /> : <Shown {...props} key={memory.updated_at} />}
    </li>
  )
}

const nameId = (id: number) => `memory-${id}`
/** Where the focus goes when the editing starts, and when it ends. */
export const valueId = (id: number) => `${nameId(id)}-value`
export const editId = (id: number) => `${nameId(id)}-edit`

function Shown({ memory, onEdit, onDone }: RowProps) {
  const [deleting, setDeleting] = useState(false)
  const change = useEditMemory(memory.id)
  const { id, active, kind } = memory
  const sentence = sentenceOf(memory)
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <div className="min-w-0 flex-1 basis-60">
          <p
            className={cn(
              'break-words whitespace-pre-line',
              kind !== 'note' && 'font-semibold',
              !active && 'text-muted-foreground',
            )}
          >
            {sentence}
            {!active && ', not in use'}
          </p>
          <Why memory={memory} />
        </div>
        <div className="flex items-center gap-5">
          {kind !== 'note' && (
            <Checkbox
              checked={active}
              disabled={change.isPending}
              onChange={() => {
                change.run(
                  { active: !active },
                  {
                    onSuccess: () => {
                      onDone(active ? `Switched off: ${sentence}.` : `In use again: ${sentence}.`)
                    },
                  },
                )
              }}
            >
              <span>
                In use<span className="sr-only">: {sentence}</span>
              </span>
            </Checkbox>
          )}
          <Button
            id={editId(id)}
            variant="outline"
            size="sm"
            onClick={() => {
              onEdit(true)
            }}
          >
            Edit<span className="sr-only">: {sentence}</span>
          </Button>
          <Button
            variant="danger"
            size="inline"
            onClick={() => {
              setDeleting(true)
            }}
          >
            Delete<span className="sr-only">: {sentence}</span>
          </Button>
        </div>
      </div>
      {change.isError && <Refused error={change.error} />}
      {deleting && (
        <Delete
          memory={memory}
          onDone={onDone}
          onCancel={() => {
            setDeleting(false)
          }}
        />
      )}
    </>
  )
}

/** Since when, how strong, and the decisions behind it. */
function Why({ memory }: { memory: Memory }) {
  const [open, setOpen] = useState(false)
  const { id, kind, provenance, weight, created_at } = memory
  const decisions = decisionsOf(memory)
  const told = provenance === 'stated'
  const facts = [
    told && `Since ${formatDay(created_at)}`,
    kind === 'note' && 'A note, which changes nothing',
    isPreference(kind) && `Strength ${formatNumber(weight)}`,
  ].filter((it) => it !== false)
  return (
    <div className="text-muted-foreground">
      {facts.length > 0 && <p>{facts.join('. ')}</p>}
      {decisions.length > 0 && (
        <>
          <Button
            variant="link"
            size="inline"
            className="-my-2.5 text-left font-normal"
            aria-expanded={open}
            aria-controls={`${nameId(id)}-why`}
            onClick={() => {
              setOpen(!open)
            }}
          >
            {told ? `Learned first: ${lowerFirst(countsOf(memory))}` : countsOf(memory)}
          </Button>
          <ul id={`${nameId(id)}-why`} hidden={!open} className="flex flex-col gap-1 py-2">
            {decisions.map(({ key, approved, application, title, company, reason, day }) => {
              const job = [title, company].filter(Boolean).join(', ')
              return (
                <li key={key} className="break-words">
                  {approved ? 'Approved' : 'Declined'}
                  {day === undefined ? '' : ` ${day}`}:{' '}
                  {application === undefined ? (
                    job
                  ) : (
                    <Link
                      to={tabPath(application, 'letter')}
                      className="text-link underline hover:text-link-hover"
                    >
                      {job}
                    </Link>
                  )}
                  {reason !== undefined && `. Your reason: ${reason}`}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </div>
  )
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

function Refused({ error }: { error: ApiError }) {
  return (
    <div className="mt-2 max-w-prose">
      <Failure error={error} />
    </div>
  )
}

function Edit({ memory, onEdit, onDone }: RowProps) {
  const save = useEditMemory(memory.id)
  const { id, kind, weight } = memory
  const before = valueOf(memory)
  const [value, setValue] = useState(before)
  const [strength, setStrength] = useState(String(weight))
  const preference = isPreference(kind)
  const points = preference ? strengthIn(strength) : weight
  const said = value.trim()
  const changes = {
    ...(said !== before && { value: said }),
    ...(points !== undefined && points !== weight && { weight: points }),
  }
  const close = () => {
    onEdit(false)
  }
  return (
    <form
      noValidate
      aria-label={`Edit: ${sentenceOf(memory)}`}
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (said === '' || points === undefined) return
        if (Object.keys(changes).length === 0) {
          close()
          return
        }
        save.run(changes, {
          onSuccess: (memory) => {
            close()
            onDone(`Saved: ${sentenceOf(memory)}.`)
          },
        })
      }}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
          <Label htmlFor={valueId(id)}>{KINDS.find((it) => it.kind === kind)?.label ?? 'Value'}</Label>
          <Input
            id={valueId(id)}
            autoComplete="off"
            maxLength={kind === 'note' ? 2000 : 200}
            aria-invalid={said === ''}
            value={value}
            onChange={(event) => {
              setValue(event.target.value)
            }}
          />
        </div>
        {preference && (
          <StrengthField id={`${nameId(id)}-strength`} value={strength} onChange={setStrength} />
        )}
      </div>
      {memory.provenance === 'learned' && (
        <p className="max-w-prose">
          If you save a change, it moves to “You told it”. Your decisions then no longer change it.
        </p>
      )}
      {save.isError &&
        (save.error.status === 409 ? (
          <p role="alert" className="text-destructive">
            There is one like that already.
          </p>
        ) : (
          <Refused error={save.error} />
        ))}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="sm" disabled={save.isPending || said === '' || points === undefined}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button variant="outline" size="sm" onClick={close}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

interface DeleteProps {
  memory: Memory
  onDone: (said: string) => void
  onCancel: () => void
}

function Delete({ memory, onDone, onCancel }: DeleteProps) {
  const remove = useDeleteMemory(memory.id)
  const change = useEditMemory(memory.id)
  const sentence = sentenceOf(memory)
  const learned = memory.provenance === 'learned'
  const busy = remove.isPending || change.isPending
  const error = remove.error ?? change.error
  let text: ReactNode = 'The agent then no longer goes by it.'
  if (memory.kind === 'note') text = 'The note is then gone.'
  if (learned) {
    text = memory.active
      ? 'It learned this from your decisions, and the same decisions can teach it again. If you switch it off, it stays off.'
      : 'It learned this from your decisions, and the same decisions can teach it again. As long as it is here and switched off, it stays off.'
  }
  return (
    <Dialog
      title={memory.kind === 'note' ? 'Delete this note?' : `Delete “${sentence}”?`}
      onCancel={onCancel}
      actions={
        <>
          {learned && memory.active ? (
            <Button
              disabled={busy}
              onClick={() => {
                change.run(
                  { active: false },
                  {
                    onSuccess: () => {
                      onCancel()
                      onDone(`Switched off: ${sentence}.`)
                    },
                  },
                )
              }}
            >
              Switch off
            </Button>
          ) : (
            <Button onClick={onCancel}>Keep it</Button>
          )}
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              remove.run(undefined, {
                onSuccess: () => {
                  onDone(`Deleted: ${sentence}.`)
                },
              })
            }}
          >
            {remove.isPending ? 'Deleting…' : 'Delete'}
          </Button>
          {learned && memory.active && (
            <Button variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </>
      }
    >
      <p>{text}</p>
      {error && <Refused error={error} />}
    </Dialog>
  )
}
