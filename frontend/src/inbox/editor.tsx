import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { flagsOf, useSaveEdits, type ApplicationDetail } from '@/api/applications'
import { LeaveDialog, LeaveGuard } from '@/components/leave-guard'
import { Actions, Bar, Failure, Panel } from '@/components/panel'
import { Note } from '@/components/note'
import { TwoTexts, type Answer } from '@/components/two-texts'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { inList } from '@/lib/words'
import {
  chooseField,
  editField,
  editsOf,
  keepField,
  keepsAll,
  moveDraft,
  openQuestion,
  problemOf,
  refuse,
  setDraft,
} from './drafts'
import type { Draft, Field } from './drafts'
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
  const target = useRef<string>(undefined)
  useEffect(() => {
    if (target.current === undefined) return
    const field = document.getElementById(target.current)
    if (!field) return
    target.current = undefined
    field.focus()
  })
  const goTo = (fields: Field[], at: number) => {
    target.current = fieldId(at)
    const where = tabOf(fields[at])
    if (where !== tab) void navigate(tabPath(id, where))
  }

  const close = () => {
    setDraft(id, undefined)
    onClose()
  }

  const move = () => {
    save.reset()
    const moved = moveDraft(draft, application)
    setDraft(id, moved)
    const open = openQuestion(moved)
    if (open < 0) target.current = MERGED
    else goTo(moved.fields, open)
  }

  const choose = (at: number, answer: Answer) => {
    setProblem(undefined)
    const chosen = chooseField(draft, at, answer)
    setDraft(id, chosen)
    const open = openQuestion(chosen)
    if (open < 0) target.current = MERGED
    else goTo(chosen.fields, open)
  }

  const submit = () => {
    const found = problemOf(draft)
    setProblem(found)
    if (found) {
      const open = openQuestion(draft)
      if (open >= 0) goTo(draft.fields, open)
    }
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
          if (first >= 0) goTo(refused.fields, first)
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
        {draft.taken && !changed && <Merged draft={draft} />}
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
                tabOf(field) === tab &&
                (field.theirs !== undefined ? (
                  <TwoTexts
                    key={i}
                    id={fieldId(i)}
                    label={field.label}
                    mine={field.text}
                    theirs={field.theirs}
                    saved={`Version ${draft.version}`}
                    onChoose={(answer) => {
                      choose(i, answer)
                    }}
                    className="font-letter text-lg leading-letter"
                  />
                ) : (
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
                )),
            )}
      </div>
      <Bar>
        {changed && (
          <Changed
            application={application}
            decided={changed === 'decided'}
            onMove={move}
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
const MERGED = 'merged'

/** What going on with my text took from the version that was saved since. */
function Merged({ draft: { version, taken = [], fields } }: { draft: Draft }) {
  const open = fields.filter((field) => field.theirs !== undefined).map(({ label }) => label)
  return (
    <p id={MERGED} tabIndex={-1} role="status" className="max-w-prose">
      <strong className="font-semibold">Your text and version {version} are together now.</strong>{' '}
      {taken.length > 0 &&
        `You had not changed ${inList(taken)}, so version ${version}’s text is there. `}
      {open.length > 0
        ? `${inList(open)} ${open.length === 1 ? 'was' : 'were'} changed in both, so you choose.`
        : 'Nothing is saved yet.'}
    </p>
  )
}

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
          <Checkbox
            checked={field.kept}
            disabled={readOnly}
            onChange={(event) => {
              onKeep(event.target.checked)
            }}
          >
            Keep it anyway. It is true.
          </Checkbox>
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
        on with it, what you did not change is taken from version {version}. Where both changed, you
        choose.
      </p>
    </Panel>
  )
}
