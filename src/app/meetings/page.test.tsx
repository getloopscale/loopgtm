// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MeetingListItem, MeetingView } from '../../shared/meetings'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import MeetingsPage from './page'

const t = en.meetings
const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }

const ITEM: MeetingListItem = {
  id: 'm1',
  agenda: 'weekly-diagnosis',
  convener: 'gauge',
  trigger: 'owner',
  state: 'closed',
  createdAt: '2026-12-12T10:00:00Z',
  finishedAt: '2026-12-12T10:03:00Z',
  actions: 2,
  error: null,
}

const text = (markdown: string) => [{ kind: 'text' as const, markdown }]
const VISITS = { result: 'q1', at: 'last', column: 'visits', text: '49' }

const VIEW: MeetingView = {
  meeting: {
    ...ITEM,
    projectId: 'p1',
    language: 'en',
    context: null,
    round: 4,
    callBudget: 11,
    callsUsed: 10,
    costUsd: 0.12,
    costUnknown: false,
    startedAt: '2026-12-12T10:00:05Z',
    summary: { parts: text('Visits fell to [49](#cite-0) in a week.'), citations: [VISITS] },
  },
  participants: [
    { handle: 'gauge', name: 'Gauge', role: 'convener' },
    { handle: 'atlas', name: 'Atlas', role: 'guest' },
  ],
  pack: {
    results: [
      {
        ref: 'q1',
        query: { source: 'overview' },
        readAt: '2026-12-12T10:00:06Z',
        result: {
          metric: 'overview',
          title: 'The week against the one before',
          definition: 'Visits and signups of the last 7 days',
          source: 'Cloudflare Web Analytics',
          from: '2026-11-29',
          to: '2026-12-11',
          columns: [
            { key: 'period', label: 'period', role: 'dimension', unit: 'text' },
            { key: 'visits', label: 'visits', role: 'measure', unit: 'count', additive: false },
          ],
          rows: [{ period: 'last 7 days', visits: 49 }],
          stats: [
            {
              key: 'last',
              column: 'visits',
              label: 'latest',
              value: 49,
              unit: 'count',
              signed: false,
            },
          ],
          notes: [],
        },
      },
    ],
    facts: [
      {
        id: 'q1.last.visits',
        ref: 'q1',
        label: 'latest visits',
        value: 49,
        text: '49',
        periodFrom: '2026-12-05',
        periodTo: '2026-12-11',
        source: 'Cloudflare Web Analytics',
        readAt: '2026-12-12T10:00:06Z',
        trackable: true,
        stale: false,
      },
    ],
    missing: [{ source: 'search', reason: 'Search Console is not connected.' }],
  },
  rounds: [
    {
      round: 1,
      turns: [
        {
          handle: 'gauge',
          name: 'Gauge',
          state: 'done',
          payload: null,
          error: null,
          parts: text('Visits are at [49](#cite-0).'),
          citations: [VISITS],
        },
        {
          handle: 'atlas',
          name: 'Atlas',
          state: 'refused',
          payload: null,
          error: 'cites no fact',
          parts: [],
          citations: [],
        },
      ],
    },
  ],
  actions: [
    {
      id: 'a1',
      rank: 1,
      title: 'Run an SEO audit of the pricing page',
      owner: 'atlas',
      baselineFact: 'q1.last.visits',
      metricLabel: 'latest visits',
      baselineText: '49',
      targetText: '60',
      deadlineDays: 14,
      impact: 8,
      confidence: 7,
      ease: 6,
      ice: 7,
      kickoff: { kind: 'task', task: 'seo-audit' },
      rationale: { parts: text('Visits fell.'), citations: [] },
      state: 'started',
      stateReason: null,
      draftId: 'd1',
      deadlineAt: '2026-12-26T10:00:00Z',
      currentText: '63',
      currentReadAt: '2026-12-26T07:00:00Z',
      readings: [
        { day: '2026-12-24', value: 52 },
        { day: '2026-12-25', value: 58 },
        { day: '2026-12-26', value: 63 },
      ],
      outcome: 'hit',
      outcomeReason: null,
    },
    {
      id: 'a2',
      rank: 4,
      title: 'Post about the audit',
      owner: 'quill',
      baselineFact: 'q1.last.visits',
      metricLabel: 'latest visits',
      baselineText: '49',
      targetText: '55',
      deadlineDays: 30,
      impact: 3,
      confidence: 3,
      ease: 3,
      ice: 3,
      kickoff: { kind: 'handoff', instruction: 'Write a thread about what the audit found.' },
      rationale: { parts: text('It helps.'), citations: [] },
      state: 'held',
      stateReason: 'below the top 3 by ICE',
      draftId: null,
      deadlineAt: null,
      currentText: null,
      currentReadAt: null,
      readings: [],
      outcome: null,
      outcomeReason: null,
    },
  ],
}

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

type Answer = { status?: number; body: unknown }

function serve(routes: Record<string, Answer>) {
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === '/api/projects') return Response.json([PROJECT])
    const answer = routes[`${init.method ?? 'GET'} ${url}`]
    return answer
      ? Response.json(answer.body, { status: answer.status ?? 200 })
      : Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

function Where() {
  const location = useLocation()
  return <output aria-label="address">{`${location.pathname}${location.search}`}</output>
}

const mount = (path = '/meetings') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <CopyProvider>
        <Routes>
          <Route
            path="/meetings"
            element={
              <>
                <MeetingsPage />
                <Where />
              </>
            }
          />
        </Routes>
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the meetings page', () => {
  it('lists the meetings of the project, each leading to its page', async () => {
    serve({ 'GET /api/projects/p1/meetings': { body: [ITEM] } })
    mount()
    const link = await screen.findByRole('link', {
      name: new RegExp(t.agendas['weekly-diagnosis']),
    })
    expect(link.getAttribute('href')).toBe('/meetings?project=p1&meeting=m1')
    expect(within(link).getByText(t.states.closed)).toBeDefined()
  })

  it('says there is no meeting yet', async () => {
    serve({ 'GET /api/projects/p1/meetings': { body: [] } })
    mount()
    expect(await screen.findByText(t.none)).toBeDefined()
  })

  it('calls a meeting with the agenda and context chosen, then opens it', async () => {
    const fetch = serve({
      'GET /api/projects/p1/meetings': { body: [] },
      'POST /api/projects/p1/meetings': {
        status: 202,
        body: { ...ITEM, id: 'm2', agenda: 'search-and-ai', state: 'queued' },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.call }))
    const dialog = within(await screen.findByRole('dialog', { name: t.call }))
    fireEvent.click(dialog.getByRole('radio', { name: new RegExp(t.agendas['search-and-ai']) }))
    fireEvent.change(dialog.getByLabelText(t.context), {
      target: { value: 'We launch next week' },
    })
    fireEvent.click(dialog.getByRole('button', { name: t.start }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/meetings',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ agenda: 'search-and-ai', context: 'We launch next week' }),
        }),
      ),
    )
    await waitFor(() =>
      expect(screen.getByLabelText('address').textContent).toBe('/meetings?project=p1&meeting=m2'),
    )
  })

  it('says why a meeting could not be called', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [] },
      'POST /api/projects/p1/meetings': {
        status: 409,
        body: {
          error: 'meeting_active',
          message: 'The project already has meeting m1 in progress',
        },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.call }))
    const dialog = within(await screen.findByRole('dialog', { name: t.call }))
    fireEvent.click(dialog.getByRole('button', { name: t.start }))
    expect((await dialog.findByRole('alert')).textContent).toContain('already has meeting m1')
  })

  it('shows a closed meeting: summary, ranked actions, rounds and the pack with what was missing', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    const actions = within(await screen.findByRole('table', { name: t.actions }))
    const rows = actions.getAllByRole('row').slice(1)
    expect(rows.map((r) => r.id)).toEqual(['action-a1', 'action-a2'])
    expect(within(rows[0]!).getByText('Run an SEO audit of the pricing page')).toBeDefined()
    expect(within(rows[0]!).getByText(t.measure('49', '60'))).toBeDefined()
    // Each row says its state twice: in its column, and under the title for a phone.
    expect(within(rows[0]!).getAllByText(t.actionStates.started)).toHaveLength(2)
    expect(within(rows[1]!).getAllByText(t.actionStates.held)).toHaveLength(2)
    expect(within(rows[1]!).getAllByText('below the top 3 by ICE')).toHaveLength(2)

    const summary = within(screen.getByRole('region', { name: t.summary }))
    expect(await summary.findByText(/Visits fell to/)).toBeDefined()
    expect(summary.getByRole('link', { name: '49' })).toBeDefined()

    const round = within(screen.getByRole('region', { name: t.rounds[1] }))
    expect(await round.findByText(/Visits are at/)).toBeDefined()
    expect(round.getByText(t.turnStates.refused('cites no fact'))).toBeDefined()

    const pack = within(screen.getByRole('table', { name: t.pack }))
    expect(pack.getByText('latest visits')).toBeDefined()
    expect(screen.getByText(t.missing('search', 'Search Console is not connected.'))).toBeDefined()
    expect(screen.getByText(t.calls(10, 11))).toBeDefined()
  })

  it('shows the tracked value, its sparkline and that the metric reached the target', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    const actions = within(await screen.findByRole('table', { name: t.actions }))
    const started = within(actions.getAllByRole('row')[1]!)
    expect(started.getAllByText('63')).toHaveLength(2)
    expect(started.getAllByRole('img', { name: t.trend('latest visits') })).toHaveLength(2)
    expect(started.getAllByText(t.outcomes.hit)).toHaveLength(2)
    expect(t.outcomes.hit).toBe('the metric reached the target')
  })

  it('says why the outcome is unknown, and waits before the deadline', async () => {
    const [first, second] = VIEW.actions
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': {
        body: {
          ...VIEW,
          actions: [
            {
              ...first!,
              currentText: null,
              readings: [],
              outcome: 'unknown',
              outcomeReason: 'Search Console is not connected. (3 days after the deadline)',
            },
            { ...second!, state: 'started', stateReason: null, outcome: null, readings: [] },
          ],
        },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    const actions = within(await screen.findByRole('table', { name: t.actions }))
    const [unknown, waiting] = actions.getAllByRole('row').slice(1)
    expect(within(unknown!).getAllByText(t.outcomes.unknown)).toHaveLength(2)
    expect(within(unknown!).getAllByText(/Search Console is not connected/)).toHaveLength(2)
    expect(within(waiting!).getAllByText(t.notRead)).toHaveLength(2)
  })

  it('files a held action from its row', async () => {
    const fetch = serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
      'POST /api/projects/p1/meetings/m1/actions/a2/file': {
        status: 201,
        body: { created: true, draftId: 'd2' },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    const actions = within(await screen.findByRole('table', { name: t.actions }))
    const [started, held] = actions.getAllByRole('row').slice(1)
    expect(within(started!).queryAllByRole('button', { name: t.file })).toEqual([])
    fireEvent.click(within(held!).getAllByRole('button', { name: t.file })[0]!)
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/meetings/m1/actions/a2/file',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
  })

  it('says why a held action could not be filed', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
      'POST /api/projects/p1/meetings/m1/actions/a2/file': {
        status: 409,
        body: { error: 'not_fileable', message: "The meeting's numbers are more than 7 days old." },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    const actions = within(await screen.findByRole('table', { name: t.actions }))
    fireEvent.click(actions.getAllByRole('button', { name: t.file })[0]!)
    expect((await actions.findByRole('alert')).textContent).toContain('more than 7 days old')
  })

  it('says loud why a meeting failed', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [] },
      'GET /api/projects/p1/meetings/m1': {
        body: {
          ...VIEW,
          meeting: {
            ...VIEW.meeting,
            state: 'failed',
            summary: null,
            error: 'The pack has no number it can follow as a target',
          },
          rounds: [],
          actions: [],
        },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The pack has no number it can follow as a target',
    )
  })
})
