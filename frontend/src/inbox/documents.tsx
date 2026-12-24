/** The letter and the resume's projects, with the checker's notes. */
import { useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { ApplicationDetail, OpenPoint } from '@/api/applications'
import { Note } from '@/components/note'
import { Button } from '@/components/ui/button'
import { useIsPhone } from '@/lib/hooks'
import { capitalize, inList, inWords, quoted } from '@/lib/words'
import { MarkedText } from './marked-text'
import { describePoints, Margin } from './notes'
import { stageOf } from './stage'

/** The bar at the bottom covers a part of the page: whatever gets the focus
 * stops above it (scroll-mb-40, here and in the other parts). */
const ROW = 'scroll-mb-40 grid gap-x-6 gap-y-2.5 md:grid-cols-[3fr_2fr]'
const LETTER = 'font-letter text-letter leading-letter break-words'

/** The author's own text while the server checks it again: the marks are about
 * the text before it. */
function savedEdits(application: ApplicationDetail) {
  if (stageOf(application) !== 'saving') return undefined
  return application.approvals?.find(
    (approval) =>
      approval.decision === 'edit' && approval.application_version === application.version,
  )?.edits
}

const points = (count: number) => `${inWords(count)} ${count === 1 ? 'point' : 'points'}`

interface SummaryProps {
  open: OpenPoint[]
  passed: number
  /** Points in the other document, and the way there. */
  others: number
  othersAt: { to: string; name: string }
  onFirst: () => void
}

function Summary({ open, passed, others, othersAt, onFirst }: SummaryProps) {
  const phone = useIsPhone()
  const count = open.length
  const need = count === 1 ? 'needs your eye' : 'need your eye'
  const rest =
    passed === 1
      ? `${count > 0 ? 'The other' : 'The only'} claim matches`
      : `${count > 0 ? 'The other' : 'All'} ${passed} claims match`
  return (
    <div className="flex max-w-prose flex-wrap items-center justify-between gap-x-4">
      <p>
        {phone && count > 0 ? (
          // The notes are right under their paragraphs there: the number will do.
          <>
            <strong className="font-semibold">
              {count} {count === 1 ? 'point' : 'points'}
            </strong>{' '}
            {need}
            {others > 0 && '.'}
          </>
        ) : (
          <>
            <strong className="font-semibold">
              {count === 0
                ? 'Nothing here needs your eye.'
                : `${capitalize(points(count))} ${need}.`}
            </strong>
            {count > 0 && ` ${capitalize(describePoints(open))}.`}
            {passed > 0 && ` ${rest} your profile.`}
          </>
        )}
        {others > 0 && (
          <>
            {` ${capitalize(points(others))} ${others === 1 ? 'is' : 'are'} in the `}
            <Link to={othersAt.to} className="font-semibold text-link underline hover:text-link-hover">
              {othersAt.name}
            </Link>
            .
          </>
        )}
      </p>
      {phone && count > 0 && (
        <Button variant="link" size="inline" onClick={onFirst}>
          Go to the first
        </Button>
      )}
    </div>
  )
}

/** Moves the focus to the first open point: it scrolls there by itself. */
function useFirstPoint() {
  const first = useRef<HTMLDivElement>(null)
  return {
    first,
    toFirst: () => {
      first.current?.focus()
    },
  }
}

const NotThere = ({ children }: { children: ReactNode }) => (
  <p className="text-muted-foreground">{children}</p>
)

export function Letter({ application }: { application: ApplicationDetail }) {
  const { first, toFirst } = useFirstPoint()
  const { documents, id } = application
  const saved = savedEdits(application)
  const paragraphs = saved?.cover_letter_paragraphs ?? documents?.cover_letter_paragraphs ?? []
  if (paragraphs.length === 0) return <NotThere>The letter is not written yet.</NotThere>
  if (saved) {
    return paragraphs.map((text, i) => (
      <p key={i} className={`max-w-prose ${LETTER}`}>
        {text}
      </p>
    ))
  }

  const open = application.points.filter((point) => point.document === 'cover_letter')
  const passed = (documents?.claims?.cover_letter ?? []).filter((it) => it.label === 'SUPPORTED')
  const at = (paragraph: number) => open.filter((point) => point.paragraph === paragraph)
  const firstAt = open[0]?.paragraph
  // The checker named no paragraph that is there.
  const elsewhere = open.filter((point) => !point.paragraph || point.paragraph > paragraphs.length)
  return (
    <>
      <Summary
        open={open}
        passed={passed.length}
        others={application.points.length - open.length}
        othersAt={{ to: `/inbox/${id}/resume`, name: 'resume changes' }}
        onFirst={toFirst}
      />
      <div className="flex flex-col gap-5.5">
        {paragraphs.map((text, i) => (
          <div
            key={i}
            className={ROW}
            {...(firstAt === i + 1 && { ref: first, tabIndex: -1 })}
          >
            <p className={LETTER}>
              <MarkedText text={text} points={at(i + 1)} />
            </p>
            <Margin points={at(i + 1)} passed={passed.filter((it) => it.id === `p${i + 1}`)} />
          </div>
        ))}
        {elsewhere.length > 0 && (
          <div {...(!firstAt && { ref: first, tabIndex: -1 })}>
            <Margin points={elsewhere} passed={[]} />
          </div>
        )}
      </div>
    </>
  )
}

export function ResumeChanges({ application }: { application: ApplicationDetail }) {
  const { first, toFirst } = useFirstPoint()
  const { documents, id } = application
  const saved = savedEdits(application)
  const projects = documents?.resume_projects ?? []
  if (projects.length === 0) return <NotThere>The resume is not written yet.</NotThere>

  const reviews = application.validator?.resume?.projects ?? []
  const open = saved ? [] : application.points.filter((point) => point.document === 'resume')
  const passed = (saved ? [] : (documents?.claims?.resume ?? [])).filter(
    (claim) => claim.label === 'SUPPORTED',
  )
  const rewritten = reviews.filter((review) => review.ok && !review.edited).length
  const firstAt = open[0]?.project
  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="max-w-prose">
          {rewritten === 0
            ? 'None of your projects was rewritten for this job.'
            : `${capitalize(inWords(rewritten))} of your ${inWords(projects.length)} projects ${rewritten === 1 ? 'was' : 'were'} rewritten for this job.`}{' '}
          Your skills are in the order that fits it. Everything else is as you wrote it.
        </p>
        {open.length > 0 && (
          <Summary
            open={open}
            passed={passed.length}
            others={application.points.length - open.length}
            othersAt={{ to: `/inbox/${id}`, name: 'cover letter' }}
            onFirst={toFirst}
          />
        )}
      </div>
      <div className="flex flex-col gap-8">
        {projects.map(({ title, bullets }, i) => {
          const review = reviews.find(({ project }) => project === title)
          const mine = open.filter((point) => point.project === i + 1)
          const refused = review?.ok === false && !review.edited ? review.flagged : []
          const edited = saved?.resume_bullets?.[title]
          return (
            <section
              key={i}
              className={ROW}
              {...(firstAt === i + 1 && { ref: first, tabIndex: -1 })}
            >
              <div>
                <h3 className="text-lg leading-tight font-semibold">{title}</h3>
                <p className="mt-1 text-muted-foreground">
                  {edited || review?.edited
                    ? 'Edited by you'
                    : review?.ok
                      ? 'Rewritten for this job'
                      : 'Your own bullets, unchanged'}
                </p>
                <ul className={`mt-2 flex list-disc flex-col gap-1.5 pl-5 ${LETTER}`}>
                  {(edited ?? bullets).map((text, j) => (
                    <li key={j}>
                      <MarkedText
                        text={text}
                        points={mine.filter((point) => !point.bullet || point.bullet === j + 1)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
              {!saved && (
                <Margin
                  points={mine}
                  passed={passed.filter((claim) => claim.id.startsWith(`r${i + 1}.`))}
                >
                  {refused.length > 0 && (
                    <Note look="unsupported" title="The rewrite was not used">
                      <p className="text-muted-foreground">
                        It said {inList(refused.map(quoted))}, which your profile does not say. Your
                        own bullets are in the resume instead.
                      </p>
                    </Note>
                  )}
                </Margin>
              )}
            </section>
          )
        })}
      </div>
    </>
  )
}
