import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { flagsOf, useSaveEdits, type ApplicationDetail } from '@/api/applications'
import { LeaveDialog, LeaveGuard } from '@/components/leave-guard'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { inList } from '@/lib/words'
import { editField, editsOf, keepField, keepsAll, moveDraft, problemOf, refuse, setDraft } from './drafts'
import type { Draft, Field } from './drafts'
import { Note } from './notes'
import { Actions, Bar, Failure, Panel } from './panel'
import { stageOf } from './stage'
import { tabPath, type Tab } from './tabs'

interface EditorProps {
  application: ApplicationDetail
  draft: Draft
  tab: Tab
  /** What the tab shows that has nothing to edit. */
  children: ReactNode
  /** The edit was saved, or thrown away. */
  onClose: () => void
}

/** Whether the version it was started from still waits for a decision. */
function whatChanged(draft: Draft, application: ApplicationDetail): 'version' | 'decided' | undefined {
  if (stageOf(application) !== 'deciding') return 'decided'
  return application.version === draft.version ? undefined : 'version'
}

const tabOf = (field: Field | undefined): Tab => (field?.kind === 'project' ? 'resume' : 'letter')

/** The text areas and their bar. The text is in the draft, not in what the
 * server sends, so nothing that arrives can replace it. */
export function Editor({ application, draft, tab, children, onClose }: EditorProps) {
  const { id } = application
  const navigate = useNavigate()
  const save = useSaveEdits(id)
  const [problem, setProblem] = useState<string>()
  const [leaving, setLeaving] = useState(false)
  const edits = editsOf(draft)
  // While it is being saved, the change that arrives is this one.
  const changed = save.isPending || save.isSuccess ? undefined : whatChanged(draft, application)
  const flagged = draft.fields.filter((field) => field.flags.length > 0)

  // The field to go to once it is drawn: it can be on the other tab.
  const target = useRef<number>(undefined)
  useEffect(() => {
    if (target.current === undefined) return
    const field = document.getElementById(fieldId(target.current))
    if (!field) return
    target.current = undefined
    field.focus()
  })

  const close = () => {
    setDraft(id, undefined)
    onClose()
  }

  const submit = () => {
    const found = problemOf(draft)
    setProblem(found)
    if (found || !edits) return
    save.run(
      { version: draft.version, edits, keeps: (flags) => keepsAll(draft, flags) },
      {
        onSuccess: close,
        onError: (error) => {
          const flags = flagsOf(error)
          if (!flags) return
          const refused = refuse(draft, flags)
          setDraft(id, refused)
          const first = refused.fields.findIndex((field) => field.flags.length > 0 && !field.kept)
          if (first < 0) return
          target.current = first
          const where = tabOf(refused.fields[first])
          if (where !== tab) void navigate(tabPath(id, where))
        },
      },
    )
  }

  return (
    <>
      <LeaveGuard
        unsaved={edits !== undefined && !save.isPending}
        within={tabPath(id, 'letter')}
        onDiscard={() => {
          setDraft(id, undefined)
        }}
      />
      <div className="flex max-w-page flex-col gap-5.5 px-5 py-6 md:px-8">
        {flagged.length > 0 && !flagged.every((field) => field.kept) && (
          <p role="alert" className="rounded-md bg-mark-unsupported px-4 py-3.5">
            <strong className="font-semibold">Not saved yet.</strong>{' '}
            {inList(flagged.map((field) => field.label))} {flagged.length === 1 ? 'names' : 'name'}{' '}
            something your profile does not mention.
          </p>
        )}
        {tab === 'match'
          ? children
          : draft.fields.map(
              (field, i) =>
                tabOf(field) === tab && (
                  <EditField
                    key={i}
                    at={i}
                    field={field}
                    readOnly={save.isPending}
                    onChange={(text) => {
                      setProblem(undefined)
                      setDraft(id, editField(draft, i, text))
                    }}
                    onKeep={(kept) => {
                      setDraft(id, keepField(draft, i, kept))
                    }}
                  />
                ),
            )}
      </div>
      <Bar>
        {changed && (
          <Changed
            application={application}
            decided={changed === 'decided'}
            onMove={() => {
              save.reset()
              setDraft(id, moveDraft(draft, application))
            }}
            onShow={() => {
              if (edits) setLeaving(true)
              else close()
            }}
          />
        )}
        {problem && (
          <Alert variant="destructive">
            <p>{problem}</p>
          </Alert>
        )}
        {save.isError && !flagsOf(save.error) && save.error.status !== 409 && (
          <Failure error={save.error} />
        )}
        {!changed && (
          <Actions hint="Your text is checked again, and the files are made again. You still approve it afterwards.">
            <Button disabled={!edits || save.isPending} onClick={submit}>
              {save.isPending ? 'Saving…' : 'Save changes'}
            </Button>
            <Button variant="outline" disabled={save.isPending} onClick={close}>
              Discard changes
            </Button>
          </Actions>
        )}
      </Bar>
      {leaving && (
        <LeaveDialog
          leave="Leave without saving"
          onLeave={close}
          onStay={() => {
            setLeaving(false)
          }}
        />
      )}
    </>
  )
}

const fieldId = (at: number) => `field-${at}`

interface EditFieldProps {
  at: number
  field: Field
  readOnly: boolean
  onChange: (text: string) => void
  onKeep: (kept: boolean) => void
}

function EditField({ at, field, readOnly, onChange, onKeep }: EditFieldProps) {
  const id = fieldId(at)
  const refused = field.flags.length > 0
  const hint = field.kind === 'project' ? `${id}-hint` : undefined
  const notes = refused ? `${id}-notes` : undefined
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{field.label}</Label>
      {hint && (
        <p id={hint} className="text-sm text-muted-foreground">
          One point on each line
        </p>
      )}
      <Textarea
        id={id}
        value={field.text}
        rows={Math.max(2, Math.ceil(field.text.length / 80) + 1)}
        readOnly={readOnly}
        aria-invalid={refused && !field.kept}
        aria-describedby={[hint, notes].filter(Boolean).join(' ') || undefined}
        onChange={(event) => {
          onChange(event.target.value)
        }}
        className="font-letter text-lg leading-letter md:text-lg"
      />
      {refused && (
        <div className="flex flex-col gap-2.5 pt-1">
          <div id={notes} className="flex flex-col gap-2.5">
            {field.flags.map((flag) => (
              <Note key={flag} look="unsupported" title={`${flag} is not in your profile`}>
                <p className="text-muted-foreground">
                  Take it out, or add it to your profile first if you have used it.
                </p>
              </Note>
            ))}
          </div>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="checkbox"
              checked={field.kept}
              disabled={readOnly}
              onChange={(event) => {
                onKeep(event.target.checked)
              }}
              className="size-5.5 scroll-mb-40 accent-primary"
            />
            Keep it anyway. It is true.
          </label>
        </div>
      )}
    </div>
  )
}

interface ChangedProps {
  application: ApplicationDetail
  decided: boolean
  onMove: () => void
  onShow: () => void
}

/** It is not the version any more that this text was written on. */
function Changed({ application, decided, onMove, onShow }: ChangedProps) {
  const { version } = application
  if (decided) {
    return (
      <Panel
        title="This draft can’t be changed any more"
        actions={
          <Button variant="outline" onClick={onShow}>
            Show what happened
          </Button>
        }
      >
        <p>It was decided in another tab. Your text is not saved. Copy it if you need it.</p>
      </Panel>
    )
  }
  return (
    <Panel
      title="This draft has changed"
      actions={
        <>
          <Button onClick={onShow}>Show version {version}</Button>
          <Button variant="outline" onClick={onMove}>
            Go on with my text
          </Button>
        </>
      }
    >
      <p>
        Version {version} was saved in another tab. Your text is still here, and not saved. If you go
        on with it, it replaces version {version}.
      </p>
    </Panel>
  )
}
