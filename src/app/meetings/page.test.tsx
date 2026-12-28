// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MeetingListItem, MeetingView } from '../../shared/meetings'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { ptBR } from '../lib/copy/pt-BR'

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
    inputTokens: 18_400,
    outputTokens: 2_100,
    startedAt: '2026-12-12T10:00:05Z',
    summary: { parts: text('Visits fell to [49](#cite-0) in a week.'), citations: [VISITS] },
  },
  participants: [
    {
      handle: 'gauge',
      name: 'Gauge',
      role: 'convener',
      face: { handle: 'gauge', stage: 'measurement', preset: true, look: null },
    },
    { handle: 'atlas', name: 'Atlas', role: 'guest', face: null },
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
  thread: [],
  live: {
    stages: { reading: 'done', ideas: 'done', debate: 'done', closing: 'done' },
    typing: [],
    questionsLeft: 2,
    questionsMax: 3,
    endRequested: false,
    open: false,
    canDismiss: false,
  },
  cited: ['q1.last.visits'],
  shaping: [],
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

const at = (minute: number) => `2026-12-12T10:${String(minute).padStart(2, '0')}:00Z`
const cited = (markdown: string) => ({ parts: text(markdown), citations: [VISITS] })

VIEW.thread = [
  { kind: 'stage', key: 's1', stage: 'reading', at: at(1) },
  {
    kind: 'bot',
    key: 'b1',
    handle: 'gauge',
    name: 'Gauge',
    at: at(1),
    round: 1,
    text: cited('Visits are at [49](#cite-0). @atlas, what moved in Google?'),
    replyTo: null,
    ideas: [],
  },
  {
    kind: 'missed',
    key: 'b2',
    handle: 'atlas',
    name: 'Atlas',
    at: at(1),
    round: 1,
    state: 'refused',
    error: 'cites no fact',
  },
  {
    kind: 'owner',
    key: 'o1',
    id: 'o1',
    at: at(2),
    text: 'The peak was the launch. @atlas which pages?',
    mentions: ['atlas'],
  },
  {
    kind: 'answer',
    key: 'o1a',
    handle: 'atlas',
    name: 'Atlas',
    at: at(2),
    messageId: 'o1',
    text: cited('Only the total, [49](#cite-0).'),
  },
  { kind: 'stage', key: 's2', stage: 'ideas', at: at(3) },
  {
    kind: 'bot',
    key: 'b3',
    handle: 'atlas',
    name: 'Atlas',
    at: at(3),
    round: 2,
    text: cited('My proposal:'),
    replyTo: null,
    ideas: [
      {
        id: 'atlas-1',
        by: 'atlas',
        title: 'Fix the titles of the pages Google shows',
        pitch: cited('Visits at [49](#cite-0) come from them.'),
        metricLabel: 'latest visits',
        baselineFact: 'q1.last.visits',
        baselineText: '49',
        targetText: '60',
        reactions: [
          { handle: 'gauge', name: 'Gauge', verdict: 'challenge' },
          { handle: 'relay', name: 'Relay', verdict: 'support' },
        ],
        dismissed: false,
      },
    ],
  },
  { kind: 'stage', key: 's3', stage: 'debate', at: at(4) },
  {
    kind: 'bot',
    key: 'b4',
    handle: 'gauge',
    name: 'Gauge',
    at: at(4),
    round: 3,
    text: cited('@atlas, check the pages first.'),
    replyTo: {
      ideaId: 'atlas-1',
      by: 'atlas',
      byName: 'Atlas',
      title: 'Fix the titles of the pages Google shows',
      verdict: 'challenge',
    },
    ideas: [],
  },
  { kind: 'stage', key: 's4', stage: 'closing', at: at(5) },
  {
    kind: 'closing',
    key: 'c1',
    handle: 'gauge',
    name: 'Gauge',
    at: at(5),
    text: cited('We close with one front, by ICE.'),
    actions: VIEW.actions,
  },
]

/** The same meeting in the debate: the closing has not come, Relay is still writing. */
const LIVE: MeetingView = {
  ...VIEW,
  meeting: { ...VIEW.meeting, state: 'running', round: 3, summary: null, finishedAt: null },
  thread: VIEW.thread.slice(0, -2),
  live: {
    stages: { reading: 'done', ideas: 'done', debate: 'current', closing: 'pending' },
    typing: [{ handle: 'relay', name: 'Relay' }],
    questionsLeft: 2,
    questionsMax: 3,
    endRequested: false,
    open: true,
    canDismiss: true,
  },
  shaping: [
    {
      id: 'atlas-1',
      by: 'atlas',
      title: 'Fix the titles of the pages Google shows',
      support: 1,
      challenge: 1,
      dismissed: false,
    },
  ],
  actions: [],
}

/** All actions, by ICE: the table the rail opens. */
async function actionsTable() {
  fireEvent.click(await screen.findByRole('button', { name: t.allActions }))
  return within(await screen.findByRole('table', { name: t.actions }))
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

  it('lists all six agendas in the call dialog', async () => {
    serve({ 'GET /api/projects/p1/meetings': { body: [] } })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.call }))
    const dialog = within(await screen.findByRole('dialog', { name: t.call }))
    expect(dialog.getAllByRole('radio')).toHaveLength(6)
    for (const name of Object.values(t.agendas)) {
      expect(dialog.getByRole('radio', { name: new RegExp(name) })).toBeDefined()
    }
  })

  it('asks a launch for its context and date, and sends both', async () => {
    const fetch = serve({
      'GET /api/projects/p1/meetings': { body: [] },
      'POST /api/projects/p1/meetings': {
        status: 202,
        body: { ...ITEM, id: 'm3', agenda: 'launch', state: 'queued' },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.call }))
    const dialog = within(await screen.findByRole('dialog', { name: t.call }))
    expect(dialog.queryByLabelText(t.launchDate)).toBeNull()
    fireEvent.click(dialog.getByRole('radio', { name: new RegExp(t.agendas.launch) }))
    const context = dialog.getByLabelText(t.contextLaunch)
    expect(context.getAttribute('aria-required')).toBe('true')
    fireEvent.change(context, {
      target: { value: 'The reminders feature launches on the site and Product Hunt.' },
    })
    fireEvent.change(dialog.getByLabelText(t.launchDate), { target: { value: '2026-12-20' } })
    fireEvent.click(dialog.getByRole('button', { name: t.start }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/meetings',
        expect.objectContaining({
          body: JSON.stringify({
            agenda: 'launch',
            context: 'The reminders feature launches on the site and Product Hunt.',
            launchDate: '2026-12-20',
          }),
        }),
      ),
    )
  })

  it('shows a refused agenda as the plain reason the server gave', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [] },
      'POST /api/projects/p1/meetings': {
        status: 422,
        body: {
          error: 'agenda_precondition',
          message: 'Nothing was published in the last 28 days, so there is nothing to review.',
        },
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.call }))
    const dialog = within(await screen.findByRole('dialog', { name: t.call }))
    fireEvent.click(dialog.getByRole('radio', { name: new RegExp(t.agendas['published-review']) }))
    fireEvent.click(dialog.getByRole('button', { name: t.start }))
    expect((await dialog.findByRole('alert')).textContent).toBe(
      'Nothing was published in the last 28 days, so there is nothing to review.',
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

  it('shows a closed meeting as a chat: messages, an idea card with its reactions and the actions', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    const chat = within(await screen.findByRole('region', { name: t.thread }))
    expect(await chat.findByText(/what moved in Google/)).toBeDefined()
    expect((await chat.findAllByRole('link', { name: '49' })).length).toBeGreaterThan(0)
    expect(chat.getByText(t.missed.refused('Atlas', 'cites no fact'))).toBeDefined()
    const owner = chat.getByText(
      (_, el) =>
        el?.tagName === 'P' && el.textContent === 'The peak was the launch. @atlas which pages?',
    )
    expect(within(owner).getByText('@atlas').tagName).toBe('B')
    expect(chat.getByText(t.answering)).toBeDefined()
    expect(
      chat.getAllByText(
        `${new Intl.DateTimeFormat('en', { timeStyle: 'short' }).format(new Date(at(2)))}`,
      ).length,
    ).toBeGreaterThan(0)

    const idea = within(
      chat.getByRole('article', { name: `${t.idea}: Fix the titles of the pages Google shows` }),
    )
    expect(idea.getByText(t.reactions.challenge('Gauge'))).toBeDefined()
    expect(idea.getByText(t.reactions.support('Relay'))).toBeDefined()
    expect(idea.getByText(t.target('latest visits', '49', '60'))).toBeDefined()
    expect(
      chat.getByText(t.replyTo('Atlas', 'Fix the titles of the pages Google shows')),
    ).toBeDefined()

    const action = within(
      chat.getByRole('article', { name: 'Run an SEO audit of the pricing page' }),
    )
    expect(action.getByText(t.actionStates.started)).toBeDefined()
    expect(action.getByText('63')).toBeDefined()
    expect(chat.queryByRole('button', { name: t.approve })).toBeNull()
    expect(screen.getByText(t.closedComposer)).toBeDefined()
    expect(screen.getByRole('meter', { name: t.calls(10, 11) })).toBeDefined()
  })

  it('says how many tokens the meeting used, even when its price is unknown', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': {
        body: { ...VIEW, meeting: { ...VIEW.meeting, costUnknown: true } },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    expect(await screen.findByText(t.calls(10, 11))).toBeDefined()
    expect(screen.getByText(t.tokens('20.5K'))).toBeDefined()
    expect(screen.getByText(t.costUnknown)).toBeDefined()
  })

  it('opens every number of the pack and what was missing from the rail', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    fireEvent.click(await screen.findByRole('button', { name: t.allNumbers }))
    const pack = within(await screen.findByRole('table', { name: t.pack }))
    expect(pack.getByText('latest visits')).toBeDefined()
    expect(screen.getByText(t.missing('search', 'Search Console is not connected.'))).toBeDefined()
  })

  it('shows each bot of the meeting with its avatar, and a letter for a bot that was deleted', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    const chat = await screen.findByRole('region', { name: t.thread })
    await within(chat).findByText(/what moved in Google/)

    expect(chat.querySelectorAll('svg[data-mood]').length).toBeGreaterThan(0)
    expect(within(chat).getAllByText('A', { selector: 'span' }).length).toBeGreaterThan(0)
    expect(within(chat).queryAllByText('G', { selector: 'span' })).toHaveLength(0)
  })

  it('lights up a fact in the rail while the pointer is on its number in the chat', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    const chat = within(await screen.findByRole('region', { name: t.thread }))
    const fact = within(screen.getByRole('complementary')).getByText('latest visits').closest('li')!
    expect(fact.dataset.hot).toBeUndefined()
    fireEvent.mouseOver((await chat.findAllByRole('link', { name: '49' }))[0]!)
    expect(fact.dataset.hot).toBe('true')
  })

  it('shows a running meeting: the stage bar, who is still writing and the ideas taking shape', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: LIVE },
    })
    mount('/meetings?project=p1&meeting=m1')
    const bar = within(await screen.findByRole('list', { name: t.stageBar }))
    const stages = bar.getAllByRole('listitem')
    expect(stages.map((s) => s.dataset.state)).toEqual(['done', 'done', 'current', 'pending'])
    expect(stages[2]!.getAttribute('aria-current')).toBe('step')
    expect(screen.getByText(t.typing('Relay'))).toBeDefined()
    const rail = within(screen.getByRole('complementary'))
    expect(rail.getByText(t.shaping)).toBeDefined()
    expect(rail.getByText(t.supports(1))).toBeDefined()
    expect(rail.getByText(t.challenges(1))).toBeDefined()
  })

  it('sends what the owner writes and says how many questions are left', async () => {
    const fetch = serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: LIVE },
      'POST /api/projects/p1/meetings/m1/messages': {
        status: 201,
        body: { id: 'o2', text: '@relay when?', mentions: ['relay'], questionsLeft: 1 },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    expect(await screen.findByText(t.questionsLeft(2, 3))).toBeDefined()
    fireEvent.change(screen.getByLabelText(t.composer), { target: { value: '@relay when?' } })
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/meetings/m1/messages',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ text: '@relay when?' }) }),
      ),
    )
  })

  it('turns questions off after the third, while a note without @ can still go', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': {
        body: { ...LIVE, live: { ...LIVE.live, questionsLeft: 0 } },
      },
    })
    mount('/meetings?project=p1&meeting=m1')
    const box = await screen.findByLabelText(t.composer)
    expect(screen.queryByRole('button', { name: t.askChip('atlas') })).toBeNull()
    fireEvent.change(box, { target: { value: '@atlas one more?' } })
    expect(screen.getByRole('button', { name: t.send }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(t.noQuestionsLeft)).toBeDefined()
    fireEvent.change(box, { target: { value: 'Carry on without me.' } })
    expect(screen.getByRole('button', { name: t.send }).hasAttribute('disabled')).toBe(false)
  })

  it('dismisses an idea and ends the meeting from the chat', async () => {
    const fetch = serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: LIVE },
      'POST /api/projects/p1/meetings/m1/ideas/atlas-1/dismiss': {
        body: { dismissed: ['atlas-1'] },
      },
      'POST /api/projects/p1/meetings/m1/end': { status: 202, body: { endRequestedAt: at(5) } },
    })
    mount('/meetings?project=p1&meeting=m1')
    fireEvent.click(
      await screen.findByRole('button', {
        name: t.dismissIdea('Fix the titles of the pages Google shows'),
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: t.endNow }))
    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/meetings/m1/ideas/atlas-1/dismiss',
        expect.objectContaining({ method: 'POST' }),
      )
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/meetings/m1/end',
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })

  it('approves and skips an action of the closing through the queue', async () => {
    const proposed = { ...VIEW.actions[0]!, id: 'a3', state: 'proposed' as const, draftId: 'd3' }
    const closing = VIEW.thread.at(-1)!
    const fetch = serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': {
        body: {
          ...VIEW,
          thread: [...VIEW.thread.slice(0, -1), { ...closing, actions: [proposed] }],
          actions: [proposed],
        },
      },
      'POST /api/queue/d3': { body: { id: 'd3' } },
    })
    mount('/meetings?project=p1&meeting=m1')
    const action = within(
      await screen.findByRole('article', { name: 'Run an SEO audit of the pricing page' }),
    )
    fireEvent.click(action.getByRole('button', { name: t.approve }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/queue/d3',
        expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'approve' }) }),
      ),
    )
    fireEvent.click(action.getByRole('button', { name: t.skip }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/queue/d3',
        expect.objectContaining({
          body: JSON.stringify({ action: 'skip', reason: t.skipReason }),
        }),
      ),
    )
  })

  it('speaks Brazilian Portuguese in the chat', async () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: LIVE },
    })
    mount('/meetings?project=p1&meeting=m1')
    const p = ptBR.meetings
    expect(await screen.findByRole('list', { name: p.stageBar })).toBeDefined()
    expect(screen.getByText(p.typing('Relay'))).toBeDefined()
    expect(screen.getByLabelText(p.composer)).toBeDefined()
    expect(screen.getByRole('button', { name: p.endNow })).toBeDefined()
    expect(p.typing('Relay')).not.toBe(t.typing('Relay'))
  })

  it('shows the tracked value, its sparkline and that the metric reached the target', async () => {
    serve({
      'GET /api/projects/p1/meetings': { body: [ITEM] },
      'GET /api/projects/p1/meetings/m1': { body: VIEW },
    })
    mount('/meetings?project=p1&meeting=m1')
    const actions = await actionsTable()
    const started = within(actions.getAllByRole('row')[1]!)
    expect(started.getAllByText('63')).toHaveLength(2)
    expect(started.getAllByRole('img', { name: t.trend('latest visits') })).toHaveLength(2)
    expect(started.getAllByText(t.outcomes.hit)).toHaveLength(2)
    expect(t.outcomes.hit).toBe('The metric reached the target')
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
    const actions = await actionsTable()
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
    const actions = await actionsTable()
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
    const actions = await actionsTable()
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
