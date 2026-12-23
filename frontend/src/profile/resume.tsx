/** A new resume, and what the parser wasn't sure of in it. */
import { useRef, useState } from 'react'
import { MAX_RESUME_MB, useUploadResume, type ParseConfidence } from '@/api/profile'
import { LeaveDialog } from '@/components/leave-guard'
import { Note } from '@/components/note'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

interface YourResumeProps {
  upload: ReturnType<typeof useUploadResume>
  /** There are edits that a new resume would replace. */
  unsaved: boolean
  /** There is no profile yet. */
  first: boolean
  onUpload: (file: File) => void
}

export function YourResume({ upload, unsaved, first, onUpload }: YourResumeProps) {
  const input = useRef<HTMLInputElement>(null)
  const [waiting, setWaiting] = useState<File>()
  const { isPending, sent } = upload
  return (
    <section aria-labelledby="resume" className="flex flex-col items-start gap-3">
      <h2 id="resume" className="text-lg leading-tight font-semibold">
        Your resume
      </h2>
      <p className="text-muted-foreground">
        {first
          ? 'It is read into this page. Check what comes out before the next scan.'
          : 'A new upload replaces everything on this page. Check it before the next scan.'}
      </p>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        aria-label="Resume"
        hidden
        onChange={({ target }) => {
          const file = target.files?.[0]
          // The same file can be chosen again.
          target.value = ''
          if (!file) return
          if (unsaved) setWaiting(file)
          else onUpload(file)
        }}
      />
      {isPending ? (
        <div className="flex w-full flex-col gap-2">
          <p role="status">
            {sent < 1 ? 'Uploading your resume…' : 'Reading your resume. This takes a few seconds.'}
          </p>
          <progress
            aria-label="Upload"
            max={100}
            // Without a value it only says that something is going on.
            {...(sent < 1 && { value: Math.round(sent * 100) })}
            className="w-full accent-primary"
          />
        </div>
      ) : (
        <>
          <Button variant={first ? 'default' : 'outline'} onClick={() => input.current?.click()}>
            Upload a resume
          </Button>
          <p className="text-sm text-muted-foreground">PDF, up to {MAX_RESUME_MB} MB</p>
        </>
      )}
      {upload.isError && <UploadError error={upload.error} first={first} />}
      {waiting && (
        <LeaveDialog
          leave="Replace them"
          text="The new resume replaces everything on this page, your changes too."
          onStay={() => {
            setWaiting(undefined)
          }}
          onLeave={() => {
            setWaiting(undefined)
            onUpload(waiting)
          }}
        />
      )}
    </section>
  )
}

const TITLES: Partial<Record<number, string>> = {
  413: 'This file is too large',
  422: 'This file can’t be read as a resume',
}

function UploadError({ error, first }: { error: NonNullable<YourResumeProps['upload']['error']>; first: boolean }) {
  return (
    <Alert variant="destructive">
      <p className="font-semibold">{TITLES[error.status] ?? error.title}</p>
      <p>
        {error.detail}
        {!first && ' Your profile is as it was.'}
      </p>
    </Alert>
  )
}

/** Below this the Streamlit page doesn't call a section sure either. */
const SURE = 85

/** The parser says how sure it is of a section, not of a field, and what looks
 * wrong in it. */
export function SecondLook({ confidence }: { confidence: ParseConfidence }) {
  const doubtful = Object.entries(confidence.sections).filter(
    ([, section]) => section.confidence < SURE || section.warnings.length > 0,
  )
  return (
    <section aria-labelledby="second-look" className="flex flex-col gap-4">
      <h2 id="second-look" tabIndex={-1} className="text-lg leading-tight font-semibold">
        {doubtful.length > 0 ? 'Worth a second look' : 'Your resume was read'}
      </h2>
      {doubtful.length === 0 && (
        <p className="text-muted-foreground">Nothing looks wrong. Check it anyway.</p>
      )}
      {doubtful.map(([name, { warnings }]) => (
        <Note key={name} look="question" title={name}>
          {warnings.length === 0 && (
            <p className="text-muted-foreground">Read with low confidence. Is everything there?</p>
          )}
          {warnings.map((warning) => (
            <p key={warning} className="text-muted-foreground">
              {warning.replaceAll(' -- ', ', ')}
            </p>
          ))}
          {name === 'Contact' && (
            <p className="text-muted-foreground">
              This page can’t change it. Correct it in the resume, and upload that again.
            </p>
          )}
        </Note>
      ))}
    </section>
  )
}
