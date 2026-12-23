import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'
import { countsOf, sentenceOf } from '@/agent/memory/words'
import { formatDay } from '@/lib/format'
import { FakeEventSource } from '@/test/event-source'
import { because, learned, memory, playMemories } from '@/test/memory'
import { renderApp } from '@/test/render-app'
import { api, problem, server } from '@/test/server'

const button = (name: string | RegExp) => screen.findByRole('button', { name })
const told = () => screen.queryByRole('region', { name: 'You told it' })
const itLearned = () => screen.queryByRole('region', { name: 'It learned from your decisions' })
const said = (text: string) => screen.findByText(text, { selector: '[role=status]' })

test.each([
  ['company_avoid', 'Avoid Marram Foods'],
  ['title_avoid', 'Avoid titles with “Marram Foods”'],
  ['company_prefer', 'Prefer jobs at Marram Foods'],
  ['title_prefer', 'Prefer titles with “Marram Foods”'],
  ['location_prefer', 'Prefer jobs in Marram Foods'],
  ['note', 'Marram Foods'],
])('%s is a sentence', (kind, sentence) => {
  expect(sentenceOf(memory({ kind }))).toBe(sentence)
  expect(sentenceOf(memory({ kind: 'location_prefer', display_value: 'remote' }))).toBe(
    'Prefer remote jobs',
  )
})

test('the counts say of what', () => {
  expect(countsOf(learned())).toBe('You declined 2 of its drafts and approved none')
  const evidence = { approved: [because(1), because(2), because(3)], declined: [because(4)] }
  expect(countsOf(learned({ kind: 'title_prefer', evidence }))).toBe(
    'You approved 3 and declined 1',
  )
})

describe('the lists', () => {
  test('say what the agent goes by, and since when or why', async () => {
    playMemories(
      memory({ kind: 'location_prefer', value: 'Bengaluru', display_value: 'Bengaluru', weight: 3 }),
      learned({ active: false }),
      memory({ id: 3, kind: 'note', value: 'Ask about visas', display_value: 'Ask about visas' }),
    )
    renderApp('/agent/memory')
    expect(await screen.findByText('Prefer jobs in Bengaluru')).toBeVisible()
    const since = formatDay('2026-12-12T08:00:00Z')
    expect(told()).toHaveTextContent(`Since ${since}. Strength 3`)
    expect(told()).toHaveTextContent('A note, which changes nothing')
    expect(screen.getAllByRole('checkbox')).toHaveLength(2) // none for the note
    expect(itLearned()).toHaveTextContent('Avoid Marram Foods, not in use')
    expect(screen.getByLabelText('In use: Avoid Marram Foods')).not.toBeChecked()
    expect(document.title).toBe('What it learned · Job Agent')
    expect(screen.queryByText(/company_avoid|_prefer/)).not.toBeInTheDocument()
  })

  test('open the decisions behind a learned one, as plain text', async () => {
    playMemories(learned())
    renderApp('/agent/memory')
    const why = await button('You declined 2 of its drafts and approved none')
    expect(why).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText(/Data Analyst 7/)).not.toBeVisible()
    await userEvent.click(why)
    const link = screen.getByRole('link', { name: 'Data Analyst 7, Marram Foods' })
    expect(link).toHaveAttribute('href', '/inbox/7')
    expect(link.closest('li')).toHaveTextContent(
      `Declined ${formatDay('2026-12-10T08:00:00Z')}: Data Analyst 7, Marram Foods. Your reason: too <b>far</b>`,
    )
  })

  test('are empty at first, and say how it learns', async () => {
    renderApp('/agent/memory')
    expect(await screen.findByRole('heading', { name: 'Nothing yet' })).toBeVisible()
    expect(screen.getByLabelText('Tell it something')).toBeVisible()
    expect(told()).not.toBeInTheDocument()
  })

  test('are loading, need a profile, and can fail', async () => {
    let answer = () => problem(404, 'No profile found.')
    server.use(
      http.get(api('/v1/memories'), async () => {
        await delay(20)
        return answer()
      }),
    )
    renderApp('/agent/memory')
    expect(await screen.findByText('Loading what it learned…')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Upload a resume' })).toBeVisible()
    answer = () => problem(422, 'The database is away.')
    act(() => {
      FakeEventSource.last.emit('memory')
    })
    expect(await screen.findByText('The database is away.')).toBeVisible()
    answer = () => HttpResponse.json([memory()])
    await userEvent.click(await button('Try again'))
    expect(await screen.findByText('Avoid Marram Foods')).toBeVisible()
  })
})

describe('telling it something', () => {
  test('adds it, and is ready for the next', async () => {
    const { requests } = playMemories()
    renderApp('/agent/memory')
    await userEvent.selectOptions(await screen.findByLabelText('Tell it something'), 'Prefer a place')
    const value = screen.getByLabelText('Place')
    await userEvent.type(value, '  Bengaluru ')
    const strength = screen.getByLabelText('Strength')
    expect(strength).toHaveValue('2')
    await userEvent.clear(strength)
    await userEvent.type(strength, '3')
    await userEvent.click(await button('Add'))
    expect(await said('Added: Prefer jobs in Bengaluru.')).toBeVisible()
    expect(told()).toHaveTextContent('Prefer jobs in Bengaluru')
    expect(value).toHaveValue('')
    expect(value).toHaveFocus()
    expect(requests).toEqual([
      { method: 'POST', id: undefined, body: { kind: 'location_prefer', value: 'Bengaluru', weight: 3 } },
    ])
  })

  test('has no strength for what to avoid, and needs a value', async () => {
    const { requests } = playMemories()
    renderApp('/agent/memory')
    await userEvent.click(await button('Add'))
    const value = screen.getByLabelText('Company')
    expect(value).toHaveFocus()
    expect(value).toHaveAccessibleDescription('Say what it is about.')
    expect(screen.queryByLabelText('Strength')).not.toBeInTheDocument()
    await userEvent.type(value, 'Tarn{Enter}')
    await said('Added: Avoid Tarn.')
    expect(requests.map(({ body }) => body)).toEqual([{ kind: 'company_avoid', value: 'Tarn' }])
  })

  test('refuses a strength that is none', async () => {
    const { requests } = playMemories()
    renderApp('/agent/memory')
    await userEvent.selectOptions(await screen.findByLabelText('Tell it something'), 'Prefer a company')
    await userEvent.type(screen.getByLabelText('Company'), 'Tarn')
    await userEvent.type(screen.getByLabelText('Strength'), 'x')
    await userEvent.click(await button('Add'))
    expect(screen.getByLabelText('Strength')).toHaveFocus()
    expect(screen.getByLabelText('Strength')).toHaveAccessibleDescription('A number from 0 to 100.')
    expect(requests).toEqual([])
  })

  test('that it knows already says so in plain words', async () => {
    playMemories(memory({ value: 'Tarn', display_value: 'Tarn' }))
    renderApp('/agent/memory')
    await userEvent.type(await screen.findByLabelText('Company'), 'Tarn')
    await userEvent.click(await button('Add'))
    expect(await screen.findByRole('alert')).toHaveTextContent('You told it that already.')
    expect(screen.getByLabelText('Company')).toHaveValue('Tarn')
  })
})

describe('changing one', () => {
  test('off and on again', async () => {
    const { requests } = playMemories(learned())
    renderApp('/agent/memory')
    await userEvent.click(await screen.findByLabelText('In use: Avoid Marram Foods'))
    expect(await said('Switched off: Avoid Marram Foods.')).toHaveFocus()
    expect(itLearned()).toHaveTextContent('Avoid Marram Foods, not in use')
    await userEvent.click(screen.getByLabelText('In use: Avoid Marram Foods'))
    await said('In use again: Avoid Marram Foods.')
    expect(requests.map(({ body }) => body)).toEqual([{ active: false }, { active: true }])
  })

  test('a learned one moves to what you told it, which is said before', async () => {
    const { requests } = playMemories(learned({ kind: 'title_prefer', value: 'data', display_value: 'data' }))
    renderApp('/agent/memory')
    await userEvent.click(await button('Edit: Prefer titles with “data”'))
    const value = screen.getByLabelText('Prefer a word in titles')
    expect(value).toHaveFocus()
    expect(screen.getByText(/it moves to “You told it”/)).toBeVisible()
    await userEvent.clear(value)
    await userEvent.type(value, 'data science')
    await userEvent.click(await button('Save'))
    await said('Saved: Prefer titles with “data science”.')
    expect(told()).toHaveTextContent('Prefer titles with “data science”')
    expect(told()).toHaveTextContent('Learned first: you approved none and declined 2')
    expect(itLearned()).not.toBeInTheDocument()
    // Only what was changed is sent.
    expect(requests.map(({ body }) => body)).toEqual([{ value: 'data science' }])
  })

  test('nothing changed is nothing saved, and Cancel gives the focus back', async () => {
    const { requests } = playMemories(memory())
    renderApp('/agent/memory')
    await userEvent.click(await button('Edit: Avoid Marram Foods'))
    // The company's name, not the slug it is stored by.
    expect(screen.getByLabelText('Avoid a company')).toHaveValue('Marram Foods')
    await userEvent.click(await button('Save'))
    expect(await button('Edit: Avoid Marram Foods')).toHaveFocus()
    await userEvent.click(await button('Edit: Avoid Marram Foods'))
    await userEvent.click(await button('Cancel'))
    expect(await button('Edit: Avoid Marram Foods')).toHaveFocus()
    expect(requests).toEqual([])
  })

  test('a live update does not touch what is being typed', async () => {
    const server = playMemories(learned())
    renderApp('/agent/memory')
    await userEvent.click(await button('Edit: Avoid Marram Foods'))
    await userEvent.type(screen.getByLabelText('Avoid a company'), ' Ltd')
    server.change(memory({ id: 9, value: 'x', display_value: 'Quillon' }))
    act(() => {
      FakeEventSource.last.emit('memory')
    })
    await waitFor(() => {
      expect(screen.getByLabelText('Avoid a company')).toHaveValue('Marram Foods Ltd')
    })
  })

  test('something done in one row leaves the text of another', async () => {
    playMemories(memory(), memory({ id: 5, value: 'Tarn', display_value: 'Tarn' }))
    renderApp('/agent/memory')
    await userEvent.click(await button('Edit: Avoid Marram Foods'))
    await userEvent.type(screen.getByLabelText('Avoid a company'), ' Ltd')
    await userEvent.click(screen.getByLabelText('In use: Avoid Tarn'))
    await said('Switched off: Avoid Tarn.')
    await userEvent.click(await button('Edit: Avoid Tarn'))
    const values = screen.getAllByLabelText('Avoid a company')
    expect(values.map((it) => (it as HTMLInputElement).value)).toEqual(['Marram Foods Ltd', 'Tarn'])
  })

  test('to what is there already says so', async () => {
    playMemories(memory())
    server.use(http.patch(api('/v1/memories/:id'), () => problem(409, 'Memory #3 already has that company_avoid value.')))
    renderApp('/agent/memory')
    await userEvent.click(await button('Edit: Avoid Marram Foods'))
    await userEvent.type(screen.getByLabelText('Avoid a company'), ' Ltd')
    await userEvent.click(await button('Save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('There is one like that already.')
    expect(screen.getByLabelText('Avoid a company')).toHaveValue('Marram Foods Ltd')
  })
})

describe('deleting one', () => {
  test('asks first', async () => {
    const { requests } = playMemories(memory())
    renderApp('/agent/memory')
    await userEvent.click(await button('Delete: Avoid Marram Foods'))
    const dialog = within(screen.getByRole('dialog', { name: 'Delete “Avoid Marram Foods”?' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Keep it' }))
    expect(requests).toEqual([])
    await userEvent.click(await button('Delete: Avoid Marram Foods'))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(await said('Deleted: Avoid Marram Foods.')).toHaveFocus()
    expect(told()).not.toBeInTheDocument()
    expect(requests).toEqual([{ method: 'DELETE', id: 1, body: undefined }])
  })

  test('that it learned says it can come back, and offers to switch it off', async () => {
    const { requests } = playMemories(learned())
    renderApp('/agent/memory')
    await userEvent.click(await button('Delete: Avoid Marram Foods'))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/the same decisions can teach it again/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Switch off' }))
    await said('Switched off: Avoid Marram Foods.')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(requests).toEqual([{ method: 'PATCH', id: 2, body: { active: false } }])
  })
})
