// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { WEEK_STEP_BOT, WEEK_STEP_KEYS, type WeekRun, type WeekStep } from '../../shared/week'
import { ConversationsProvider } from '../hooks/use-conversations'
import { WeekProvider, workingPlace } from '../hooks/use-week'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { RunWeek } from './RunWeek'
import { Sidebar } from './shell/Sidebar'

const PROJECT = {
  id: 'p1',
  name: 'Acme',
  siteUrl: 'https://acme.example/',
  language: 'en',
  role: 'owner',
  createdAt: '2026-12-01T00:00:00Z',
}

function stepsWith(states: Partial<Record<WeekStep['key'], Partial<WeekStep>>>): WeekStep[] {
  return WEEK_STEP_KEYS.map((key) => ({
    key,
    bot: WEEK_STEP_BOT[key],
    label: key,
    state: 'waiting',
    result: null,
    error: null,
    startedAt: null,
    finishedAt: null,
    ...states[key],
  }))
}

const run = (over: Partial<WeekRun>): WeekRun => ({
  id: 'r1',
  projectId: 'p1',
  state: 'running',
  error: null,
  createdAt: '2026-12-10T09:00:00Z',
  startedAt: '2026-12-10T09:00:01Z',
  finishedAt: null,
  steps: stepsWith({}),
  summary: null,
  ...over,
})

const RUNNING = run({
  steps: stepsWith({
    crawler: { state: 'failed', error: 'No sitemap could be read' },
    strategy: { state: 'done', result: 'Documents: product ready.' },
    news: { state: 'running' },
  }),
})

/** Serves the API; `onPost` answers the press. */
function serve(week: WeekRun | null, onPost?: () => Response) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json([PROJECT])
    if (url === '/api/projects/p1/bots')
      return Response.json({ bots: [], tools: [], templates: [] })
    if (url === '/api/projects/p1/week') {
      if (init?.method === 'POST') return onPost ? onPost() : Response.json(week, { status: 202 })
      return Response.json(week)
    }
    return Response.json({ error: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const show = () =>
  render(
    <MemoryRouter>
      <CopyProvider>
        <WeekProvider enabled>
          <RunWeek projectId="p1" />
        </WeekProvider>
      </CopyProvider>
    </MemoryRouter>,
  )

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe('Run the week on the Overview', () => {
  it('offers the press before the first run, and the press posts to the project', async () => {
    const fetch = serve(null)
    show()
    const button = await screen.findByRole('button', { name: en.week.run })
    fireEvent.click(button)
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/week',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({ 'x-loopzero-action': '1' }),
        }),
      ),
    )
  })

  it('follows a running week: every step in order with its bot, how far it got, and no second press', async () => {
    serve(RUNNING)
    show()
    const timeline = await screen.findByRole('list', { name: en.week.heading })
    const rows = within(timeline).getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('data-step'))).toEqual([...WEEK_STEP_KEYS])
    expect(rows.map((r) => r.getAttribute('data-state'))).toEqual([
      'failed',
      'done',
      'running',
      'waiting',
      'waiting',
      'waiting',
      'waiting',
      'waiting',
      'waiting',
    ])
    expect(within(rows[0]!).getByText('Atlas')).toBeTruthy()
    expect(within(rows[0]!).getByText('No sitemap could be read')).toBeTruthy()
    expect(within(rows[1]!).getByText('Compass')).toBeTruthy()
    expect(within(rows[1]!).getByText('Documents: product ready.')).toBeTruthy()
    expect(within(rows[2]!).getByText('Scout')).toBeTruthy()
    expect(within(rows[2]!).getByText(en.week.steps.news)).toBeTruthy()
    expect(screen.getByText(en.week.running(2, 9))).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('2')
    expect(screen.getByRole('button', { name: en.week.run }).hasAttribute('disabled')).toBe(true)
  })

  it('ends on what the week made, each number leading to its page', async () => {
    serve(
      run({
        state: 'done',
        finishedAt: '2026-12-10T09:20:00Z',
        steps: stepsWith(
          Object.fromEntries(WEEK_STEP_KEYS.map((k) => [k, { state: 'done', result: `${k} ok` }])),
        ),
        summary: {
          cardsWaiting: 5,
          documentsReady: 6,
          seoFindings: null,
          geo: { cited: 1, asked: 4 },
        },
      }),
    )
    show()
    expect(await screen.findByRole('heading', { name: en.week.ready })).toBeTruthy()
    const link = (name: RegExp) => screen.getByRole('link', { name }).getAttribute('href')
    expect(link(/5\s*cards wait for you/)).toBe('/queue')
    expect(link(/6\s*strategy documents ready/)).toBe('/strategy')
    expect(link(new RegExp(en.week.summary.noSeo))).toBe('/seo')
    expect(link(/1\s*of 4 AI answers cite you/)).toBe('/geo')
    expect(screen.getByRole('button', { name: en.week.again })).toBeTruthy()
  })

  it("says why a press was refused, in the API's words", async () => {
    serve(null, () =>
      Response.json(
        { error: 'week_running', message: 'Project p1 already has a week run queued or running' },
        { status: 409 },
      ),
    )
    show()
    fireEvent.click(await screen.findByRole('button', { name: en.week.run }))
    expect(await screen.findByText(/already has a week run/)).toBeTruthy()
    expect(screen.getByText(en.week.startError)).toBeTruthy()
  })
})

describe('the menu while the team works', () => {
  const mountMenu = () =>
    render(
      <MemoryRouter initialEntries={['/']}>
        <CopyProvider>
          <ConversationsProvider>
            <WeekProvider enabled>
              <Sidebar onToggle={vi.fn()} name="paulo" plan="owner" onSignOut={vi.fn()} />
            </WeekProvider>
          </ConversationsProvider>
        </CopyProvider>
      </MemoryRouter>,
    )

  it('marks the place the running step works in', async () => {
    serve(run({ steps: stepsWith({ strategy: { state: 'running' } }) }))
    mountMenu()
    const strategy = await screen.findByRole('link', { name: /Strategy/ })
    expect(await within(strategy).findByRole('status', { name: en.week.workingHere })).toBeTruthy()
    expect(screen.getAllByRole('status', { name: en.week.workingHere })).toHaveLength(1)
  })

  it('marks nothing once the week is over', async () => {
    serve(run({ state: 'done', steps: stepsWith({}), summary: null }))
    mountMenu()
    await screen.findByRole('link', { name: /Strategy/ })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('status', { name: en.week.workingHere })).toBeNull()
  })
})

describe('the place of the menu a week works in', () => {
  it('is the place of the running step, and nothing when no run is active', () => {
    expect(workingPlace(run({ steps: stepsWith({ strategy: { state: 'running' } }) }))).toBe(
      'strategy',
    )
    expect(workingPlace(RUNNING)).toBe('overview')
    expect(workingPlace(run({ steps: stepsWith({ x: { state: 'running' } }) }))).toBe('queue')
    expect(workingPlace(run({ state: 'done' }))).toBeUndefined()
    expect(workingPlace(null)).toBeUndefined()
  })
})
