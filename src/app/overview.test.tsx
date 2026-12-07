// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OverviewView } from '../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from './lib/copy'
import OverviewPage from './page'

const PROJECT = {
  id: 'p1',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en',
  role: 'owner',
  createdAt: '2026-12-01T00:00:00Z',
}

const metric = (current: number | null, previous: number | null, series: number[] = []) => ({
  current,
  previous,
  series,
})

const BASE: OverviewView = {
  projectId: 'p1',
  generatedAt: '2026-12-07T20:15:00Z',
  week: '2026-11-30',
  needs: [],
  activity: [],
  traffic: {
    state: 'ok',
    value: { visits: metric(412, 368, [300, 368, 412]), signups: metric(7, 5, [5, 7]) },
  },
  search: {
    state: 'ok',
    value: { clicks: metric(18, 21, [21, 18]), position: metric(8.4, 9.6, [9.6, 8.4]) },
  },
  upcoming: [],
  audit: { state: 'done', findings: 9, finishedAt: '2026-12-06T07:00:00Z' },
  keywords: { tracked: 5, up: 3, down: 1 },
  geo: [
    { engine: 'chatgpt', cited: 1, asked: 3 },
    { engine: 'gemini', cited: 0, asked: 3 },
  ],
}

function serve(overview: OverviewView) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/projects') return Response.json([PROJECT])
      if (url === '/api/projects/p1/overview') return Response.json(overview)
      return Response.json({ error: 'no route' }, { status: 404 })
    }),
  )
}

const show = () =>
  render(
    <MemoryRouter>
      <CopyProvider>
        <OverviewPage />
      </CopyProvider>
    </MemoryRouter>,
  )

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe('the overview', () => {
  it('says everything is in order when nothing waits for the owner', async () => {
    serve(BASE)
    show()
    const needs = await screen.findByRole('region', { name: 'Needs you' })
    expect(within(needs).getByText('All caught up')).toBeTruthy()
  })

  it('lists what waits for the owner, each with the way to deal with it', async () => {
    serve({
      ...BASE,
      needs: [
        { kind: 'cards', count: 3 },
        { kind: 'connect', platform: 'linkedin' },
        { kind: 'google', reason: 'missing_permission' },
      ],
    })
    show()
    const needs = await screen.findByRole('region', { name: 'Needs you' })
    expect(
      within(needs)
        .getByRole('link', { name: /3 cards to approve/ })
        .getAttribute('href'),
    ).toBe('/queue')
    expect(
      within(needs)
        .getByRole('link', { name: /LinkedIn is not connected/ })
        .getAttribute('href'),
    ).toBe('/setup')
    expect(within(needs).getByRole('link', { name: /Google is missing a permission/ })).toBeTruthy()
  })

  it("shows the agents' latest work with its state, and a failure with its reason", async () => {
    serve({
      ...BASE,
      activity: [
        {
          id: 'a',
          source: 'routine',
          who: 'Scout',
          state: 'running',
          subject: 'Read the news',
          channel: null,
          error: null,
          at: '2026-12-07T20:10:00Z',
        },
        {
          id: 'b',
          source: 'automation',
          who: 'x',
          state: 'failed',
          subject: null,
          channel: 'x',
          error: 'image quota',
          at: '2026-12-07T14:10:00Z',
        },
      ],
    })
    show()
    const agents = await screen.findByRole('region', { name: 'Agents' })
    expect(within(agents).getByText(/Scout/)).toBeTruthy()
    expect(within(agents).getByText('Running')).toBeTruthy()
    expect(within(agents).getByText(/image quota/)).toBeTruthy()
  })

  it('names the channel of a card that has no title, as the menu names it', async () => {
    serve({
      ...BASE,
      activity: [
        {
          id: 'c',
          source: 'draft',
          who: 'x',
          state: 'done',
          subject: null,
          channel: 'x',
          error: null,
          at: '2026-12-07T19:00:00Z',
        },
      ],
    })
    show()
    const agents = await screen.findByRole('region', { name: 'Agents' })
    const row = within(agents).getByRole('link', { name: /New card/ })
    expect(row.textContent).toContain('X')
    expect(row.textContent).not.toMatch(/\bx\b/)
  })

  it('shows each number of the week with its change, where a lower position counts as better', async () => {
    serve(BASE)
    show()
    const week = await screen.findByRole('region', { name: 'Last week' })
    const visits = within(week).getByRole('group', { name: 'Visits' })
    expect(visits.textContent).toContain('412')
    expect(within(visits).getByText('+12%').getAttribute('data-trend')).toBe('better')
    const clicks = within(week).getByRole('group', { name: 'Google clicks' })
    expect(within(clicks).getByText('-14%').getAttribute('data-trend')).toBe('worse')
    const position = within(week).getByRole('group', { name: 'Google position' })
    expect(within(position).getByText('-1.2').getAttribute('data-trend')).toBe('better')
  })

  it('says there is no week to compare with instead of showing a change', async () => {
    serve({
      ...BASE,
      traffic: {
        state: 'ok',
        value: { visits: metric(650, null, [650]), signups: metric(1, null, [1]) },
      },
    })
    show()
    const week = await screen.findByRole('region', { name: 'Last week' })
    const visits = within(week).getByRole('group', { name: 'Visits' })
    expect(within(visits).getByText('no prior week')).toBeTruthy()
  })

  it('says the keywords held when none moved, without a colour for up or down', async () => {
    serve({ ...BASE, keywords: { tracked: 9, up: 0, down: 0 } })
    show()
    const seo = await screen.findByRole('region', { name: 'SEO and AI' })
    expect(within(seo).getByText('no change')).toBeTruthy()
    expect(seo.textContent).not.toContain('0 up')
  })

  it('says when the numbers were read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-07T20:20:00Z') })
    serve(BASE)
    show()
    expect(await screen.findByText('Updated 5 minutes ago')).toBeTruthy()
    vi.useRealTimers()
  })

  it('invites to connect a source that is missing instead of showing a zero', async () => {
    serve({ ...BASE, search: { state: 'missing', reason: 'not_connected' } })
    show()
    const week = await screen.findByRole('region', { name: 'Last week' })
    expect(within(week).getByRole('link', { name: 'Connect Google' }).getAttribute('href')).toBe(
      '/setup',
    )
  })

  it('lists the next posts, and the state of SEO and of the AI assistants', async () => {
    serve({
      ...BASE,
      upcoming: [
        {
          id: 'c1',
          agent: 'writer',
          channel: 'linkedin',
          title: 'Agent hosting',
          status: 'approved',
          at: '2026-12-08T13:00:00Z',
        },
      ],
    })
    show()
    const posts = await screen.findByRole('region', { name: 'Next posts' })
    expect(within(posts).getByText('Agent hosting')).toBeTruthy()
    const seo = screen.getByRole('region', { name: 'SEO and AI' })
    expect(seo.textContent).toContain('9 problems')
    expect(seo.textContent).toContain('3 up')
    expect(seo.textContent).toContain('ChatGPT')
    expect(seo.textContent).toContain('1 of 3')
  })
})
