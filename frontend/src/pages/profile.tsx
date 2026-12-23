import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { profileQuery, useSaveProfile, useUploadResume, type Profile } from '@/api/profile'
import { overviewQuery } from '@/api/queries'
import { LeaveGuard } from '@/components/leave-guard'
import { PageTitle } from '@/components/page'
import { Actions, Bar, Failure, Panel } from '@/components/panel'
import { RankingBar } from '@/components/ranking-bar'
import { ErrorState, LoadingState } from '@/components/states'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useDocumentTitle, useFocusLater, useIsDesk, useIsPhone } from '@/lib/hooks'
import {
  isChanged,
  keepProfile,
  problemOf,
  sameSections,
  startForm,
  toSections,
  useUnsavedProfile,
  type Form,
  type Problem,
} from '@/profile/form'
import { SecondLook, YourResume } from '@/profile/resume'
import {
  EducationSection,
  ExperienceSection,
  ProjectsSection,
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
function OpenProfile({ latest }: { latest: Profile | undefined }) {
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

  const start = useMemo(() => latest && startForm(latest), [latest])
  const form = kept?.form ?? start
  const changed = kept !== undefined && isChanged(kept.form, kept.base)
  const elsewhere = changed && latest !== undefined && !sameSections(kept.base, latest)

  const edit = (next: Form) => {
    if (!latest) return
    setProblem(undefined)
    setSaved(false)
    keepProfile({ base: kept?.base ?? latest, form: next })
  }
  const discard = () => {
    setProblem(undefined)
    keepProfile(undefined)
    setRound((last) => last + 1)
  }
  const submit = () => {
    if (!form || !latest) return
    const found = problemOf(form)
    setProblem(found)
    if (found) {
      focusLater(`${found.section}-${found.key}`)
      return
    }
    save.run(
      // Name and contact as they are now: this page doesn't change them.
      { ...latest, ...toSections(form) },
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
            <EducationSection form={form} onChange={edit} problem={problem} />
            <ExperienceSection form={form} onChange={edit} problem={problem} />
            <ProjectsSection form={form} onChange={edit} problem={problem} />
            <SkillsSection form={form} onChange={edit} problem={problem} />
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
          {save.isError && <Failure error={save.error} />}
          {elsewhere ? (
            <Panel
              title="Your profile has changed"
              actions={
                <>
                  <Button onClick={discard}>Show the new one</Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      keepProfile({ base: latest, form: kept.form })
                    }}
                  >
                    Go on with my changes
                  </Button>
                </>
              }
            >
              <p>
                It was saved somewhere else in the meantime. Your changes are still here, and not
                saved. If you go on with them, they replace what was saved.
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
