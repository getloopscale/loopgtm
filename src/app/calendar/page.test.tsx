// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CalendarItem, DraftStatus } from '../../shared/panel'
import { dayKey, periodOf } from '../lib/calendar'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { WidthContext, type WidthClass } from '../lib/media'

import CalendarPage, { byDay, MONTH_CELL_ITEMS } from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min)

const item = (id: string, at: Date, status: DraftStatus = 'scheduled'): CalendarItem => ({
  id,
  projectId: 'p1',
  agent: 'x',
  channel: 'x',
  title: null,
  body: `Post ${id}`,
  status,
  externalUrl: status === 'published' ? `https://x.com/loopscale/status/${id}` : null,
  at: at.toISOString(),
})

const pathFor = (view: 'month' | 'week', anchor: Date) => {
  const { from, to } = periodOf(view, anchor)
  return `/api/calendar?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`
}

const DECEMBER = pathFor('month', local(2026, 12, 3))
const ITEMS = [
  item('s1', local(2026, 12, 3, 9, 30)),
  item('p1', local(2026, 12, 2, 18, 0), 'published'),
]

type Call = { url: string; method: string; body?: string; csrf?: string }
type Answer = { status?: number; body: unknown }

function serve(routes: Record<string, Answer | (() => Answer)>) {
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({
        url,
        method,
        body: init.body as string | undefined,
        csrf: (init.headers as Record<string, string> | undefined)?.['x-loopzero-action'],
      })
      const route = routes[`${method} ${url}`]
      const answer = typeof route === 'function' ? route() : route
      return answer
        ? new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
        : new Response(JSON.stringify({ message: 'no route' }), { status: 404 })
    }),
  )
  return calls
}

const Where = () => {
  const { search } = useLocation()
  return <p aria-label="where">{search}</p>
}

const mount = (path = '/calendar?day=2026-12-03', width: WidthClass = 'expanded') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <WidthContext.Provider value={width}>
        <CopyProvider>
          <CalendarPage />
        </CopyProvider>
      </WidthContext.Provider>
      <Where />
    </MemoryRouter>,
  )

const dayCell = (day: Date) =>
  document.querySelector<HTMLElement>(`[data-day="${dayKey(day)}"]`) ?? undefined

/** A drag between two elements, with the data the page puts on the drag and reads on the drop. */
function drag(from: HTMLElement, to: HTMLElement) {
  const data = new Map<string, string>()
  const dataTransfer = {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
    get types() {
      return [...data.keys()]
    },
    effectAllowed: 'all',
  }
  fireEvent.dragStart(from, { dataTransfer })
  fireEvent.dragOver(to, { dataTransfer })
  fireEvent.drop(to, { dataTransfer })
}

describe('the cards of a period by day', () => {
  it('are grouped by their local day, in the order they came', () => {
    const days = byDay([
      item('a', local(2026, 12, 3, 8)),
      item('b', local(2026, 12, 3, 20)),
      item('c', local(2026, 12, 4, 1)),
    ])
    expect(days.get('2026-12-03')?.map((i) => i.id)).toEqual(['a', 'b'])
    expect(days.get('2026-12-04')?.map((i) => i.id)).toEqual(['c'])
  })
})

describe('the calendar page', () => {
  it('reads the whole weeks of the month and shows each card on its day', async () => {
    serve({ [`GET ${DECEMBER}`]: { body: ITEMS } })
    mount()
    await waitFor(() => expect(dayCell(local(2026, 12, 3))?.textContent).toContain('Post s1'))
    expect(dayCell(local(2026, 12, 2))?.textContent).toContain('Post p1')
    expect(dayCell(local(2026, 11, 30))).toBeDefined()
    expect(dayCell(local(2027, 1, 3))).toBeDefined()
    expect(document.querySelectorAll('[data-day]')).toHaveLength(35)
    expect(screen.getByRole('heading', { name: /December 2026/ })).toBeDefined()
  })

  it('switches to the week, and back and forth between weeks', async () => {
    const calls = serve({
      [`GET ${DECEMBER}`]: { body: ITEMS },
      [`GET ${pathFor('week', local(2026, 12, 3))}`]: { body: ITEMS },
      [`GET ${pathFor('week', local(2026, 12, 10))}`]: { body: [] },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.week }))
    await waitFor(() => expect(document.querySelectorAll('[data-day]')).toHaveLength(7))
    expect(screen.getByLabelText('where').textContent).toBe('?day=2026-12-03&view=week')
    fireEvent.click(screen.getByRole('button', { name: en.calendar.next }))
    await waitFor(() => expect(calls.at(-1)?.url).toBe(pathFor('week', local(2026, 12, 10))))
    expect(dayCell(local(2026, 12, 7))).toBeDefined()
  })

  it('opens a card beside the grid, with what it says and the link to what went out', async () => {
    serve({ [`GET ${DECEMBER}`]: { body: ITEMS } })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Post p1/ }))
    const detail = within(await screen.findByRole('region', { name: en.calendar.detail }))
    expect(detail.getByText(en.draftStatus.published)).toBeDefined()
    expect(detail.getByRole('link', { name: en.calendar.openPost }).getAttribute('href')).toBe(
      'https://x.com/loopscale/status/p1',
    )
    expect(detail.getByText(en.calendar.cannotMove)).toBeDefined()
    expect(screen.getByLabelText('where').textContent).toBe('?day=2026-12-03&card=p1')
  })

  it('moves a card to the time picked in the form, with the CSRF header', async () => {
    const calls = serve({
      [`GET ${DECEMBER}`]: { body: ITEMS },
      'POST /api/queue/s1/reschedule': { body: {} },
    })
    mount('/calendar?day=2026-12-03&card=s1')
    const field = await screen.findByLabelText(en.calendar.moveTo)
    expect((field as HTMLInputElement).value).toBe('2026-12-03T09:30')
    fireEvent.change(field, { target: { value: '2026-12-08T14:15' } })
    fireEvent.click(screen.getByRole('button', { name: en.calendar.move }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toEqual({
        url: '/api/queue/s1/reschedule',
        method: 'POST',
        body: JSON.stringify({ at: local(2026, 12, 8, 14, 15).toISOString() }),
        csrf: '1',
      }),
    )
  })

  it('moves a card dragged to another day, keeping its time of day', async () => {
    const calls = serve({
      [`GET ${DECEMBER}`]: { body: ITEMS },
      'POST /api/queue/s1/reschedule': { body: {} },
    })
    mount()
    const chip = await screen.findByRole('button', { name: /Post s1/ })
    expect(chip.getAttribute('draggable')).toBe('true')
    drag(chip, dayCell(local(2026, 12, 10))!)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')?.body).toBe(
        JSON.stringify({ at: local(2026, 12, 10, 9, 30).toISOString() }),
      ),
    )
  })

  it('does nothing when a card is dropped on its own day, and never drags a published one', async () => {
    const calls = serve({ [`GET ${DECEMBER}`]: { body: ITEMS } })
    mount()
    const chip = await screen.findByRole('button', { name: /Post s1/ })
    drag(chip, dayCell(local(2026, 12, 3))!)
    expect(screen.getByRole('button', { name: /Post p1/ }).getAttribute('draggable')).toBe('false')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('shows the reason when the server refuses to move a card', async () => {
    serve({
      [`GET ${DECEMBER}`]: { body: ITEMS },
      'POST /api/queue/s1/reschedule': {
        status: 409,
        body: { error: 'conflict', message: 'A card cannot move to the past' },
      },
    })
    mount()
    drag(await screen.findByRole('button', { name: /Post s1/ }), dayCell(local(2026, 11, 30))!)
    expect(await screen.findByText('A card cannot move to the past')).toBeDefined()
    expect(screen.getByText(en.calendar.moveError)).toBeDefined()
  })

  it(`shows ${MONTH_CELL_ITEMS} cards in a month cell, and opens the week for the rest`, async () => {
    const busy = [1, 2, 3, 4, 5].map((n) => item(`b${n}`, local(2026, 12, 3, 8 + n)))
    serve({
      [`GET ${DECEMBER}`]: { body: busy },
      [`GET ${pathFor('week', local(2026, 12, 3))}`]: { body: busy },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.calendar.more(2) }))
    await waitFor(() => expect(document.querySelectorAll('[data-day]')).toHaveLength(7))
    expect(within(dayCell(local(2026, 12, 3))!).getAllByRole('button')).toHaveLength(5)
  })

  it('lists only the days with cards on a phone, and opens a card above them', async () => {
    serve({ [`GET ${DECEMBER}`]: { body: ITEMS } })
    mount('/calendar?day=2026-12-03', 'compact')
    const days = () => within(screen.getByRole('region', { name: en.calendar.days }))
    await waitFor(() => expect(days().getAllByRole('listitem')).toHaveLength(2))
    expect(document.querySelectorAll('[data-day]')).toHaveLength(0)
    fireEvent.click(days().getByRole('button', { name: /Post s1/ }))
    expect(await screen.findByLabelText(en.calendar.moveTo)).toBeDefined()
  })

  it('says the calendar could not be read, instead of waiting for ever', async () => {
    serve({})
    mount()
    expect(await screen.findByText(en.calendar.loadError)).toBeDefined()
  })
})
