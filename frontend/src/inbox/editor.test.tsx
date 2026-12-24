import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test, vi } from 'vitest'
import { decision, detail, PARAGRAPHS, playApplications } from '@/test/applications'
import { FakeEventSource } from '@/test/event-source'
import { renderApp } from '@/test/render-app'
import { api, notLoggedIn, problem, server, sessionInfo } from '@/test/server'

/** Something changed on the server: what the page shows is fetched again. */
const arrives = () => {
  act(() => {
    FakeEventSource.last.emit('application')
  })
}

const second = () => detail({ id: 2, title: 'Data Engineer', points: [], match_score: 30.2 })

const title = (name = 'Machine Learning Engineer') =>
  screen.findByRole('heading', { name, level: 2 })
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const letter = () => screen.getByRole('article')

describe('an edit', () => {
  const edit = async (played = playApplications(detail(), second())) => {
    const app = renderApp('/inbox/1')
    await userEvent.click(await button('Edit'))
    return { ...played, ...app, area: await area() }
  }
  const area = (name = 'Paragraph 1') => screen.findByRole<HTMLTextAreaElement>('textbox', { name })
  const refuseOnce = (...flags: string[]) => {
    server.use(
      http.post(
        api('/v1/applications/1/decision'),
        () =>
          problem(422, 'The edit names things that the profile does not have.', {
            flags: [{ document: 'cover_letter', paragraph: 1, flags }],
          }),
        { once: true },
      ),
    )
  }

  test('sends only what changed, and shows the new version by itself', async () => {
    const { area, requests, change } = await edit()
    expect(await button('Save changes')).toBeDisabled()
    await userEvent.clear(area)
    await userEvent.type(area, 'My own words.')
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'Checking your changes' })
    expect(letter()).toHaveTextContent('My own words.')
    expect(requests.map(({ body }) => body)).toEqual([
      {
        action: 'edit',
        version: 1,
        acknowledge_flags: false,
        edits: { cover_letter_paragraphs: ['My own words.', PARAGRAPHS[1]] },
      },
    ])
    change(1, {
      version: 2,
      points: [],
      open_points: 0,
      last_decision: decision({ decision: 'edit', state: 'done' }),
      documents: { cover_letter_paragraphs: ['My own words.'], resume_projects: [] },
    })
    arrives()
    expect(await button('Approve')).toBeEnabled()
    expect(await title()).toHaveFocus()
  })

  test('survives live updates: the text, the cursor and the focus', async () => {
    const { area, change } = await edit()
    await userEvent.clear(area)
    await userEvent.type(area, 'Half a sentence')
    area.setSelectionRange(4, 4)
    change(2, { title: 'Renamed Engineer' })
    change(1, { updated_at: '2026-12-23T09:00:00Z', match_score: 99 })
    arrives()
    await screen.findByText('Renamed Engineer')
    expect(area).toHaveValue('Half a sentence')
    expect(area).toHaveFocus()
    expect(area.selectionStart).toBe(4)
    await userEvent.keyboard('X')
    expect(area).toHaveValue('HalfX a sentence')
  })

  test('survives another tab, and a version saved elsewhere', async () => {
    const { area, change, requests } = await edit()
    await userEvent.type(area, ' More.')
    await userEvent.click(screen.getByRole('link', { name: 'Resume changes' }))
    expect(await screen.findByRole('textbox', { name: 'Search Service' })).toHaveValue(
      'Built search with Python\nCut latency by 30%',
    )
    change(1, { version: 2 })
    arrives()
    await screen.findByRole('heading', { name: 'This draft has changed' })
    await userEvent.click(screen.getByRole('link', { name: 'Cover letter' }))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(
      `${PARAGRAPHS[0]} More.`,
    )
    await userEvent.click(await button('Go on with my text'))
    await userEvent.click(await button('Save changes'))
    await waitFor(() => {
      expect(requests.at(-1)?.body).toMatchObject({ action: 'edit', version: 2 })
    })
  })

  test('goes on with what a newer version changed, and asks where both did', async () => {
    const { area: first, change, requests } = await edit()
    const second = await area('Paragraph 2')
    await userEvent.type(first, ' More.')
    await userEvent.type(await area('Paragraph 2'), ' Mine.')
    expect(second).toHaveValue(`${PARAGRAPHS[1]} Mine.`)
    change(1, {
      version: 2,
      documents: {
        cover_letter_paragraphs: [PARAGRAPHS[0] ?? '', 'At Example Labs I led a team.'],
        resume_projects: [
          { title: 'Search Service', bullets: ['Built search'] },
          { title: 'Data Pipeline', bullets: ['Moved data with Airflow'] },
        ],
      },
    })
    arrives()
    await userEvent.click(await button('Go on with my text'))
    const question = await screen.findByRole('group', { name: 'Paragraph 2' })
    expect(question).toHaveFocus()
    expect(question).toHaveTextContent('At Example Labs I led a team.')
    expect(screen.getByText(/are together now/).parentElement).toHaveTextContent(
      'You had not changed Search Service, so version 2’s text is there. Paragraph 2 was changed in both',
    )
    // It can't be saved before the answer.
    await userEvent.click(await button('Save changes'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Paragraph 2 has two texts.')
    expect(requests).toEqual([])
    await userEvent.click(await button('Take this one for Paragraph 2'))
    expect(await area('Paragraph 2')).toHaveValue('At Example Labs I led a team.')
    expect(screen.getByText(/are together now/).parentElement).toHaveFocus()
    await userEvent.click(await button('Save changes'))
    await waitFor(() => {
      expect(requests.map(({ body }) => body)).toEqual([
        {
          action: 'edit',
          version: 2,
          acknowledge_flags: false,
          edits: {
            cover_letter_paragraphs: [`${PARAGRAPHS[0]} More.`, 'At Example Labs I led a team.'],
          },
        },
      ])
    })
  })

  test('keeps the text when it was changed elsewhere before (409)', async () => {
    const { area, change, requests } = await edit()
    await userEvent.type(area, ' More.')
    change(1, { version: 2 })
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'This draft has changed' })
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    expect(requests).toHaveLength(1)
    await userEvent.click(await button('Show version 2'))
    // It asks first: the text would be gone.
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay here' }))
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
  })

  test('that is refused (422) says where, and is saved with "Keep it anyway"', async () => {
    const { area, requests } = await edit()
    await userEvent.type(area, ' And Terraform.')
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Not saved yet. Paragraph 1 names something your profile does not mention.',
    )
    expect(area).toHaveFocus()
    expect(area).toBeInvalid()
    expect(area).toHaveAccessibleDescription(/Terraform is not in your profile/)

    await userEvent.click(screen.getByRole('checkbox', { name: 'Keep it anyway. It is true.' }))
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'Checking your changes' })
    expect(requests.map(({ body }) => body)).toMatchObject([
      { action: 'edit', acknowledge_flags: true },
    ])
  })

  test('does not wave through what was not seen', async () => {
    const { area, requests } = await edit()
    await userEvent.type(area, ' And Terraform.')
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    await userEvent.click(await screen.findByRole('checkbox'))
    refuseOnce('Terraform', 'Zig')
    await userEvent.type(area, ' Zig too.')
    await userEvent.click(await button('Save changes'))
    await screen.findByText('Zig is not in your profile')
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(requests).toEqual([])
  })

  test('on the other tab leads there when it is refused', async () => {
    const { area, location } = await edit()
    await userEvent.type(area, ' And Terraform.')
    await userEvent.click(screen.getByRole('link', { name: 'Resume changes' }))
    refuseOnce('Terraform')
    await userEvent.click(await button('Save changes'))
    await waitFor(async () => {
      expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveFocus()
    })
    expect(location()).toBe('/inbox/1')
  })

  test('that fails keeps the text and the buttons', async () => {
    const { area } = await edit()
    await userEvent.type(area, ' More.')
    server.use(
      http.post(api('/v1/applications/1/decision'), () => problem(503, 'No database.'), { once: true }),
    )
    await userEvent.click(await button('Save changes'))
    expect(await screen.findByRole('alert')).toHaveTextContent('No database.')
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    await userEvent.click(await button('Save changes'))
    await screen.findByRole('heading', { name: 'Checking your changes' })
  })

  test('is sent once, and is read-only on its way', async () => {
    const { area } = await edit()
    const sent = vi.fn()
    server.use(
      http.post(api('/v1/applications/1/decision'), async () => {
        sent()
        await delay(80)
        return problem(503, 'No database.')
      }),
    )
    await userEvent.type(area, ' More.')
    const save = await button('Save changes')
    act(() => {
      save.click()
      save.click()
    })
    await button('Saving…')
    expect(area).toHaveAttribute('readonly')
    await screen.findByRole('alert')
    expect(sent).toHaveBeenCalledOnce()
    expect(area).not.toHaveAttribute('readonly')
  })

  test('is not left without a question', async () => {
    const { area, location } = await edit()
    const other = screen.getByRole('link', { name: /Data Engineer/ })
    await userEvent.type(area, ' More.')
    await userEvent.click(other)
    const asked = await screen.findByRole('dialog', { name: 'Your changes are not saved' })
    await userEvent.click(within(asked).getByRole('button', { name: 'Stay here' }))
    expect(location()).toBe('/inbox/1')
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    await userEvent.click(other)
    await userEvent.click(await button('Leave without saving'))
    await title('Data Engineer')
    await userEvent.click(screen.getByRole('link', { name: /Machine Learning Engineer/ }))
    await userEvent.click(await button('Edit'))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(PARAGRAPHS[0])
  })

  test('is not lost with the session', async () => {
    const { area, location } = await edit()
    await userEvent.type(area, ' More.')
    server.use(http.get(api('/v1/applications'), notLoggedIn, { once: true }))
    arrives()
    await userEvent.type(await screen.findByLabelText('Password'), 'a password')
    expect(location()).toBe('/login?next=%2Finbox%2F1')
    server.use(http.post(api('/v1/auth/login'), () => HttpResponse.json(sessionInfo())))
    await userEvent.click(await button('Log in'))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(
      `${PARAGRAPHS[0]} More.`,
    )
  })

  test('is asked about before a logout, which forgets it', async () => {
    const { area } = await edit()
    await userEvent.type(area, ' More.')
    await userEvent.click(await button('Log out'))
    await userEvent.click(await button('Stay here'))
    expect(area).toHaveValue(`${PARAGRAPHS[0]} More.`)
    await userEvent.click(await button('Log out'))
    await userEvent.click(await button('Log out without saving'))
    await userEvent.type(await screen.findByLabelText('Password'), 'a password')
    server.use(http.post(api('/v1/auth/login'), () => HttpResponse.json(sessionInfo())))
    await userEvent.click(await button('Log in'))
    await userEvent.click(await button('Edit'))
    expect(await screen.findByRole('textbox', { name: 'Paragraph 1' })).toHaveValue(PARAGRAPHS[0])
  })

  test('that changed nothing is left without one', async () => {
    const { location } = await edit()
    await userEvent.click(screen.getByRole('link', { name: /Data Engineer/ }))
    await title('Data Engineer')
    expect(location()).toBe('/inbox/2')
  })

  test('can be thrown away', async () => {
    const { area, requests } = await edit()
    await userEvent.type(area, ' More.')
    await userEvent.click(await button('Discard changes'))
    expect(await button(/^Approve/)).toBeEnabled()
    expect(letter()).not.toHaveTextContent('More.')
    expect(requests).toEqual([])
  })
})
