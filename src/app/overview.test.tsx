// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { builtinThemes, ThemeProvider } from 'loopzero-ui'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OverviewView } from '../shared/panel'
import type { WeekRun } from '../shared/week'
import { WeekProvider } from './hooks/use-week'
import { CopyProvider, LANGUAGE_KEY } from './lib/copy'
import OverviewPage from './page'

// jsdom draws no SVG: each chart is a box that keeps the option it was given.
vi.mock('./components/overview/EChart', () => ({
  EChart: ({ label, option }: { label: string; option: Record<string, unknown> }) => (
    <div role="img" aria-label={label} data-option={JSON.stringify(option)} />
  ),
}))

const PROJECT = {
  id: 'p1',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en',
  role: 'owner',
  createdAt: '2026-12-01T00:00:00Z',
}

const DAYS = Array.from({ length: 28 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 14 + i)).toISOString().slice(0, 10),
)
const daily = (values: Record<number, number>) => DAYS.map((_, i) => values[i] ?? 0)

/** The project of the approved mockup: a launch on 30 Nov, then nothing out, and no citation. */
const VIEW: OverviewView = {
  projectId: 'p1',
  generatedAt: '2026-12-12T10:15:00Z',
  days: DAYS,
  visits: { state: 'ok', value: { daily: daily({ 16: 430, 17: 70, 21: 20, 26: 130 }) } },
  signups: { state: 'ok', value: { daily: daily({ 16: 1 }) } },
  search: {
    state: 'ok',
    value: {
      impressions: [...daily({ 17: 10, 26: 7 }).slice(0, 27), null],
      clicks: [...daily({ 17: 1 }).slice(0, 27), null],
      position: DAYS.map((_, i) => (i === 17 ? 9.8 : i === 26 ? 27.7 : null)),
    },
  },
  published: {
    days: [
      {
        day: '2026-11-30',
        channels: [
          { channel: 'blog', count: 4 },
          { channel: 'x', count: 2 },
        ],
      },
    ],
    weeks: [
      { week: '2026-11-09', channels: [] },
      { week: '2026-11-16', channels: [] },
      { week: '2026-11-23', channels: [] },
      {
        week: '2026-11-30',
        channels: [
          { channel: 'blog', count: 4 },
          { channel: 'x', count: 2 },
        ],
      },
      { week: '2026-12-07', channels: [] },
    ],
  },
  geo: {
    state: 'ok',
    value: {
      engines: ['chatgpt', 'gemini'],
      prompts: [
        { id: 'q1', prompt: 'best place to host an agent', cited: [false, false] },
        { id: 'q2', prompt: 'deploy a typescript agent', cited: [false, null] },
      ],
      askedAt: '2026-12-10T08:00:00Z',
    },
  },
  audit: {
    state: 'ok',
    value: {
      finishedAt: '2026-12-09T07:00:00Z',
      findings: [
        { kind: 'long_title', count: 5 },
        { kind: 'long_description', count: 3 },
      ],
    },
  },
  activity: [
    {
      id: 'a',
      source: 'routine',
      who: 'Scout',
      state: 'running',
      subject: 'Read the news',
      channel: null,
      error: null,
      at: '2026-12-12T10:10:00Z',
    },
    {
      id: 'b',
      source: 'automation',
      who: 'Quill',
      state: 'failed',
      subject: null,
      channel: 'x',
      error: 'image quota',
      at: '2026-12-12T08:10:00Z',
    },
  ],
  diagnosis: {
    level: 'attention',
    headline: [
      { code: 'visits_fell', percent: 65, recent: 220, previous: 620 },
      { code: 'no_publications', previous: 6 },
      { code: 'ai_not_cited', asked: 3 },
    ],
    areas: {
      visits: { status: 'bad', code: 'falling', recent: 220, previous: 620, change: -0.65 },
      signups: { status: 'bad', code: 'stalled', recent: 0, total: 1 },
      google: {
        status: 'warn',
        code: 'low_ctr',
        impressions: 39,
        previousImpressions: 33,
        change: 0.18,
        clicks: 1,
        ctr: 0.01,
        position: 27.7,
        previousPosition: 9.8,
      },
      ai: {
        status: 'bad',
        code: 'absent',
        cited: 0,
        asked: 3,
        engines: [
          { engine: 'chatgpt', cited: 0, asked: 2 },
          { engine: 'gemini', cited: 0, asked: 1 },
        ],
      },
      site: { status: 'warn', code: 'fixes', open: 8, broken: 0 },
    },
    actions: [
      { kind: 'publish', to: '/calendar', previous: 6 },
      { kind: 'get_cited', to: '/geo', cited: 0, asked: 3 },
      { kind: 'fix_seo', to: '/seo', count: 8 },
    ],
  },
}

const running = (): WeekRun => ({
  id: 'r1',
  projectId: 'p1',
  state: 'running',
  error: null,
  createdAt: '2026-12-12T10:00:00Z',
  startedAt: '2026-12-12T10:00:01Z',
  finishedAt: null,
  steps: [],
  summary: null,
})

/**
 * Serves the API; `week` is the latest "Run the week" of the project, and `language` the
 * project's, which the panel speaks.
 */
function serve(overview: OverviewView, week: WeekRun | null = null, language = 'en') {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json([{ ...PROJECT, language }])
    if (url === '/api/projects/p1/overview') return Response.json(overview)
    if (url === '/api/projects/p1/week' && init?.method === 'POST') {
      return Response.json(running(), { status: 201 })
    }
    if (url === '/api/projects/p1/week') return Response.json(week)
    if (url === '/api/projects/p1/bots')
      return Response.json({ bots: [], tools: [], templates: [] })
    return Response.json({ error: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const show = () =>
  render(
    <ThemeProvider themes={builtinThemes} defaultTheme="loopscale" defaultMode="dark">
      <MemoryRouter>
        <CopyProvider>
          <WeekProvider enabled>
            <OverviewPage />
          </WeekProvider>
        </CopyProvider>
      </MemoryRouter>
    </ThemeProvider>,
  )

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the diagnosis', () => {
  it('says the level and the headline from the codes, with the numbers behind them', async () => {
    serve(VIEW)
    show()
    const diagnosis = await screen.findByRole('region', { name: 'Diagnosis' })
    expect(within(diagnosis).getByText('Needs attention')).toBeTruthy()
    expect(diagnosis.textContent).toContain(
      'Visits fell 65%, from 620 to 220. Nothing went out in the last 7 days, against 6 in the 7 before. None of 3 AI answers cites you yet.',
    )
    expect(diagnosis.textContent).toContain('220 visits against 620 1 Google click in 28 days')
  })

  it('lists what to do, by impact, each with its detail', async () => {
    serve(VIEW)
    show()
    const diagnosis = await screen.findByRole('region', { name: 'Diagnosis' })
    const items = within(diagnosis).getAllByRole('listitem')
    expect(items.map((li) => li.getAttribute('data-action'))).toEqual([
      'publish',
      'get_cited',
      'fix_seo',
    ])
    expect(items[0]!.textContent).toContain('Publish again')
    expect(items[0]!.textContent).toContain('0 posts in 7 days; the 7 before had 6')
    expect(items[2]!.textContent).toContain('Fix 8 site problems')
  })

  it('says it all in Portuguese for an owner who reads Portuguese', async () => {
    serve(VIEW, null, 'pt-BR')
    show()
    const diagnosis = await screen.findByRole('region', { name: 'Diagnóstico' })
    expect(within(diagnosis).getByText('Atenção')).toBeTruthy()
    expect(diagnosis.textContent).toContain('As visitas caíram 65%, de 620 para 220.')
    expect(diagnosis.textContent).toContain('Nenhuma de 3 respostas de IA cita vocês ainda.')
    expect(within(diagnosis).getByText('O que fazer agora, por impacto')).toBeTruthy()
    expect(within(diagnosis).getByText('Voltar a publicar')).toBeTruthy()
    expect(within(diagnosis).getByRole('button', { name: 'Rodar a semana' })).toBeTruthy()
  })

  it('leads each action to the page it is done on', async () => {
    serve(VIEW)
    show()
    const diagnosis = await screen.findByRole('region', { name: 'Diagnosis' })
    expect(within(diagnosis).getByRole('link', { name: 'GEO' }).getAttribute('href')).toBe('/geo')
    expect(within(diagnosis).getByRole('link', { name: 'SEO' }).getAttribute('href')).toBe('/seo')
  })

  it('starts the week from the publish action, and shows its progress while it runs', async () => {
    const fetch = serve(VIEW)
    show()
    const diagnosis = await screen.findByRole('region', { name: 'Diagnosis' })
    expect(screen.queryByRole('region', { name: 'Run the week' })).toBeNull()
    fireEvent.click(within(diagnosis).getByRole('button', { name: 'Run the week' }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/week',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
  })

  it('shows the week progress while a run is active', async () => {
    serve(VIEW, running())
    show()
    expect(await screen.findByRole('region', { name: 'Run the week' })).toBeTruthy()
  })

  it('hides the week progress once a finished run is old', async () => {
    serve(VIEW, { ...running(), state: 'done', finishedAt: '2026-12-01T10:00:00Z' })
    show()
    await screen.findByRole('region', { name: 'Diagnosis' })
    expect(screen.queryByRole('region', { name: 'Run the week' })).toBeNull()
  })
})

describe('the health strip', () => {
  it('gives each area a status in words next to its number', async () => {
    serve(VIEW)
    show()
    const strip = await screen.findByRole('region', { name: 'Health by area' })
    const visits = within(strip).getByRole('group', { name: 'Visits' })
    expect(within(visits).getByText('Falling').getAttribute('data-status')).toBe('bad')
    expect(visits.textContent).toContain('220')
    expect(visits.textContent).toContain('-65% vs 620')
    const google = within(strip).getByRole('group', { name: 'Google' })
    expect(within(google).getByText('Few clicks').getAttribute('data-status')).toBe('warn')
    const ai = within(strip).getByRole('group', { name: 'AI answers' })
    expect(ai.textContent).toContain('ChatGPT 0/2 Gemini 0/1')
    expect(within(strip).getByRole('group', { name: 'Site health' }).textContent).toContain(
      'To fix',
    )
  })

  it('invites to connect a missing source instead of showing a number', async () => {
    serve({
      ...VIEW,
      search: { state: 'missing', reason: 'not_connected' },
      diagnosis: {
        ...VIEW.diagnosis,
        areas: {
          ...VIEW.diagnosis.areas,
          google: {
            status: 'unknown',
            code: 'missing',
            impressions: null,
            previousImpressions: null,
            change: null,
            clicks: null,
            ctr: null,
            position: null,
            previousPosition: null,
          },
        },
      },
    })
    show()
    const strip = await screen.findByRole('region', { name: 'Health by area' })
    const google = within(strip).getByRole('group', { name: 'Google' })
    expect(within(google).getByText('Unknown').getAttribute('data-status')).toBe('unknown')
    expect(within(google).getByRole('link', { name: 'Connect Google' }).getAttribute('href')).toBe(
      '/setup',
    )
  })
})

describe('the charts', () => {
  it('list the visits of every day, with what went out, in a table', async () => {
    serve(VIEW)
    show()
    const visits = await screen.findByRole('region', { name: 'Visits per day and what went out' })
    const table = within(visits).getByRole('table')
    const launch = within(table).getByRole('row', { name: /Nov 30/ })
    expect(launch.textContent).toContain('430')
    expect(launch.textContent).toContain('4 Blog, 2 X')
    expect(within(table).getAllByRole('row')).toHaveLength(29)
  })

  it('start the visits chart the day before the first visit, after a long empty run', async () => {
    serve(VIEW)
    show()
    const visits = await screen.findByRole('region', { name: 'Visits per day and what went out' })
    const chart = within(visits).getByRole('img', { name: 'Visits per day and what went out' })
    const option = JSON.parse(chart.getAttribute('data-option') ?? '{}') as {
      xAxis: { data: string[] }
    }
    expect(option.xAxis.data[0]).toBe('2026-11-29')
  })

  it('draw the position apart from the impressions, its axis upside down', async () => {
    serve(VIEW)
    show()
    const google = await screen.findByRole('region', { name: 'Google: impressions per day' })
    const position = within(google).getByRole('img', { name: 'Average position (lower is better)' })
    const option = JSON.parse(position.getAttribute('data-option') ?? '{}') as {
      yAxis: { inverse: boolean }
    }
    expect(option.yAxis.inverse).toBe(true)
  })

  it('lay the AI answers on a grid of questions by assistant', async () => {
    serve(VIEW)
    show()
    const ai = await screen.findByRole('region', { name: 'Do the AIs cite you?' })
    const chatgpt = within(ai).getByRole('row', { name: /ChatGPT/ })
    expect(within(chatgpt).getAllByText('Does not cite you')).toHaveLength(2)
    const gemini = within(ai).getByRole('row', { name: /Gemini/ })
    expect(within(gemini).getByText('No answer')).toBeTruthy()
    expect(
      within(ai).getByRole('columnheader', { name: 'best place to host an agent' }),
    ).toBeTruthy()
  })

  it('name the site findings by kind', async () => {
    serve(VIEW)
    show()
    const site = await screen.findByRole('region', { name: 'Site health' })
    const table = within(site).getByRole('table')
    expect(within(table).getByRole('row', { name: /Title too long/ }).textContent).toContain('5')
  })

  it('count what went out per week by channel', async () => {
    serve(VIEW)
    show()
    const published = await screen.findByRole('region', {
      name: 'Publications per week and channel',
    })
    const row = within(within(published).getByRole('table')).getByRole('row', { name: /Nov 30/ })
    expect(row.textContent).toBe('Nov 304206')
  })
})

describe('the team now', () => {
  it("shows the agents' latest work with its state, and a failure with its reason", async () => {
    serve(VIEW)
    show()
    const team = await screen.findByRole('region', { name: 'The team now' })
    expect(within(team).getByText(/Scout/)).toBeTruthy()
    expect(team.textContent).toContain('Running')
    expect(within(team).getByText(/image quota/)).toBeTruthy()
  })
})

it('says which days it compares and when the numbers were read', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-12T10:20:00Z') })
  serve(VIEW)
  show()
  expect(await screen.findByText('Last 7 days (Dec 5 to Dec 11) against the 7 before')).toBeTruthy()
  expect(screen.getByText('Updated 5 minutes ago')).toBeTruthy()
})
