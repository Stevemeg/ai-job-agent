import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { profileQuery, useSaveProfile, useUploadResume, type StoredProfile } from '@/api/profile'
import { overviewQuery } from '@/api/queries'
import { LeaveGuard } from '@/components/leave-guard'
import { PageTitle } from '@/components/page'
import { Actions, Bar, Failure, Panel } from '@/components/panel'
import { RankingBar } from '@/components/ranking-bar'
import { ErrorState, LoadingState } from '@/components/states'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useDocumentTitle, useFocusLater, useIsDesk, useIsPhone } from '@/lib/hooks'
import { inList } from '@/lib/words'
import type { Answer } from '@/components/two-texts'
import {
  isChanged,
  keepProfile,
  problemOf,
  sameProfile,
  startForm,
  toProfile,
  useUnsavedProfile,
  type Form,
  type Problem,
  type Question,
  type Unsaved,
} from '@/profile/form'
import { answerQuestion, mergeProfile } from '@/profile/merge'
import { SecondLook, YourResume } from '@/profile/resume'
import {
  ContactSection,
  EducationSection,
  ExperienceSection,
  ProjectsSection,
  Questions,
  SkillsSection,
} from '@/profile/sections'

export const PROFILE = '/profile'

export function ProfilePage() {
  useDocumentTitle('Profile')
  const profile = useQuery(profileQuery)
  const ranking = useQuery(overviewQuery).data?.ranking.state
  const missing = profile.error?.status === 404
  return (
    <div className="flex min-h-dvh flex-col bg-card">
      <header className="border-b px-5 py-6 md:px-8">
        <PageTitle>Profile</PageTitle>
        <p className="mt-1 text-muted-foreground">
          Every claim in a letter or resume is checked against this page. What is not here counts as
          not true.
        </p>
      </header>
      {profile.data && ranking && <RankingBar state={ranking} className="px-5 md:px-8" />}
      {profile.data || missing ? (
        <OpenProfile latest={profile.data} />
      ) : (
        <div className="px-5 py-6 md:px-8">
          {profile.isPending ? (
            <LoadingState label="Loading your profile" />
          ) : (
            <ErrorState
              error={profile.error}
              retrying={profile.isFetching}
              onRetry={() => {
                void profile.refetch()
              }}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** `latest` is undefined until there is a first resume. */
function OpenProfile({ latest }: { latest: StoredProfile | undefined }) {
  const phone = useIsPhone()
  const desk = useIsDesk()
  const kept = useUnsavedProfile()
  const save = useSaveProfile()
  const upload = useUploadResume()
  const [problem, setProblem] = useState<Problem>()
  // The list is only there right after an upload, not after the next save.
  const [saved, setSaved] = useState(false)
  // Another form: what was open in the last one isn't in this one.
  const [round, setRound] = useState(0)
  const focusLater = useFocusLater()

  const start = useMemo(() => latest && startForm(latest.profile), [latest])
  const form = kept?.form ?? start
  const questions = kept?.questions ?? []
  const changed =
    kept !== undefined && (questions.length > 0 || isChanged(kept.form, kept.base.profile))
  const elsewhere =
    changed && latest !== undefined && !sameProfile(kept.base.profile, latest.profile)

  const edit = (next: Form) => {
    if (!latest) return
    setProblem(undefined)
    setSaved(false)
    keepProfile({ ...kept, base: kept?.base ?? latest, form: next })
  }
  const goTo = (next: Unsaved) => {
    focusLater(next.questions?.[0]?.id ?? MERGED)
  }
  const merge = () => {
    if (!latest || !kept) return
    save.reset()
    const merged = mergeProfile(kept, latest)
    keepProfile(merged)
    setRound((last) => last + 1)
    goTo(merged)
  }
  const answer = (id: string, chosen: Answer) => {
    if (!kept) return
    setProblem(undefined)
    const answered = answerQuestion(kept, id, chosen)
    keepProfile(answered)
    goTo(answered)
  }
  const discard = () => {
    setProblem(undefined)
    keepProfile(undefined)
    setRound((last) => last + 1)
  }
  const submit = () => {
    if (!form || !latest) return
    const [open] = questions
    const found = open
      ? { id: open.id, text: `${open.label} has two texts. Choose one of them first.` }
      : problemOf(form, latest.profile)
    setProblem(found)
    if (found) {
      focusLater(found.id)
      return
    }
    save.run(
      { ...latest, profile: { ...latest.profile, ...toProfile(form) } },
      {
        onSuccess: () => {
          discard()
          setSaved(true)
          upload.reset()
          focusLater('saved')
        },
      },
    )
  }

  const resume = (
    <aside className="flex flex-col gap-8 desk:w-82 desk:shrink-0">
      <YourResume
        upload={upload}
        unsaved={changed}
        first={!latest}
        onUpload={(file) => {
          setSaved(false)
          upload.mutate(file, {
            onSuccess: () => {
              discard()
              focusLater('second-look')
            },
          })
        }}
      />
      {upload.isSuccess && <SecondLook confidence={upload.data.parse_confidence} />}
    </aside>
  )
  const busy = save.isPending || upload.isPending
  return (
    <>
      <LeaveGuard unsaved={changed && !save.isPending} within={PROFILE} onDiscard={discard} />
      <div className="flex flex-col gap-10 px-5 py-6 md:px-8 desk:flex-row desk:gap-12">
        {!desk && resume}
        {form && (
          <fieldset
            key={round}
            disabled={busy}
            className="flex min-w-0 max-w-page flex-1 flex-col gap-10">
            <legend className="sr-only">Your profile</legend>
            {kept?.taken && !elsewhere && <Merged questions={questions} taken={kept.taken} changed={changed} />}
            <Questions value={{ questions, onAnswer: answer }}>
              <ContactSection form={form} onChange={edit} problem={problem} />
              <EducationSection form={form} onChange={edit} problem={problem} />
              <ExperienceSection form={form} onChange={edit} problem={problem} />
              <ProjectsSection form={form} onChange={edit} problem={problem} />
              <SkillsSection form={form} onChange={edit} problem={problem} />
            </Questions>
          </fieldset>
        )}
        {desk && resume}
      </div>
      {form && (!phone || changed || saved) && (
        <Bar aboveNavigation>
          {problem && (
            <Alert variant="destructive">
              <p>{problem.text}</p>
            </Alert>
          )}
          {save.isError && !elsewhere && <Failure error={save.error} />}
          {elsewhere ? (
            <Panel
              title="Your profile has changed"
              actions={
                <>
                  <Button onClick={discard}>Show the new one</Button>
                  <Button variant="outline" onClick={merge}>
                    Go on with my changes
                  </Button>
                </>
              }
            >
              <p>
                It was saved somewhere else in the meantime. Your changes are still here, and not
                saved. If you go on with them, what you did not change is taken from the new one.
                Where both changed, you choose.
              </p>
            </Panel>
          ) : (
            <Actions>
              <Button disabled={!changed || busy} onClick={submit}>
                {save.isPending ? 'Saving…' : 'Save changes'}
              </Button>
              {changed && (
                <Button variant="outline" disabled={busy} onClick={discard}>
                  Discard changes
                </Button>
              )}
              <p
                id="saved"
                tabIndex={-1}
                role="status"
                className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground"
              >
                {saved && <strong className="font-semibold text-foreground">Saved. </strong>}
                Drafts already in your inbox keep the profile they were written from.
              </p>
            </Actions>
          )}
        </Bar>
      )}
    </>
  )
}

const MERGED = 'merged'

/** What going on with my changes took from the profile that was saved since. */
interface MergedProps {
  questions: Question[]
  taken: string[]
  changed: boolean
}

function Merged({ questions, taken, changed }: MergedProps) {
  const open = questions.map(({ label }) => label)
  return (
    <p id={MERGED} tabIndex={-1} role="status" className="max-w-prose">
      <strong className="font-semibold">Your changes and the newer profile are together now.</strong>{' '}
      {taken.length > 0 && `Changed there: ${inList(taken)}. `}
      {open.length > 0
        ? `Changed in both, so you choose: ${inList(open)}.`
        : changed
          ? 'Nothing is saved yet.'
          : 'Nothing of yours is left to save.'}
    </p>
  )
}
