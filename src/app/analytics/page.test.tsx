// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnalyticsView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import AnalyticsPage from './page'

const t = en.analytics
const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(view: AnalyticsView) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/projects') return Response.json([PROJECT])
      if (url === '/api/projects/p1/analytics?weeks=8') return Response.json(view)
      return Response.json({ message: 'no route' }, { status: 404 })
    }),
  )
}

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/analytics']}>
      <CopyProvider>
        <AnalyticsPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the analytics page', () => {
  it('shows each week, newest first, with its visits, sign ups by source and what was published', async () => {
    serve({
      from: '2026-11-23',
      cloudflare: {
        state: 'ok',
        signupsConnected: true,
        weeks: [
          { week: '2026-11-23', visits: 8, pageViews: 10, signups: 0, bySource: {}, conversion: 0 },
          {
            week: '2026-11-30',
            visits: 692,
            pageViews: 873,
            signups: 3,
            bySource: { direct: 1, x: 2 },
            conversion: 3 / 692,
          },
        ],
      },
      searchConsole: { state: 'not_connected' },
      shortLinks: { state: 'not_tracked' },
      published: [{ week: '2026-11-30', agent: 'writer', channel: 'blog', published: 2 }],
    })
    mount()
    const table = await screen.findByRole('table', { name: t.traffic })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ['2026-11-30', '692', '873', '3', '0.43%', 'x 2 · direct 1', 'writer on blog: 2'],
      ['2026-11-23', '8', '10', '0', '0.00%', '', t.nothing],
    ])
    expect(screen.getByText(t.notYet)).toBeDefined()
    expect(screen.getByText(t.sampled)).toBeDefined()
  })

  it('says visits were not kept for a week older than Cloudflare keeps, instead of a zero', async () => {
    serve({
      from: '2026-01-12',
      cloudflare: {
        state: 'ok',
        signupsConnected: true,
        weeks: [
          {
            week: '2026-01-12',
            visits: null,
            pageViews: null,
            signups: 2,
            bySource: { direct: 2 },
            conversion: null,
          },
        ],
      },
      searchConsole: { state: 'not_connected' },
      shortLinks: { state: 'not_tracked' },
      published: [],
    })
    mount()
    const table = await screen.findByRole('table', { name: t.traffic })
    const cells = within(within(table).getAllByRole('row')[1]!).getAllByRole('cell')
    expect(cells.map((c) => c.textContent).slice(0, 5)).toEqual([
      '2026-01-12',
      t.notKept,
      t.notKept,
      '2',
      '',
    ])
  })

  it('names the missing variables when Cloudflare is not connected', async () => {
    serve({
      from: '2026-11-23',
      cloudflare: { state: 'not_configured', missing: ['CLOUDFLARE_ACCOUNT_ID'] },
      searchConsole: { state: 'not_connected' },
      shortLinks: { state: 'not_tracked' },
      published: [],
    })
    mount()
    expect(await screen.findByText(t.notConfigured)).toBeDefined()
    expect(screen.getByText(t.missing('CLOUDFLARE_ACCOUNT_ID'))).toBeDefined()
  })

  it('says Web Analytics has nothing for the project site instead of showing zero visits', async () => {
    serve({
      from: '2026-11-23',
      cloudflare: { state: 'no_data', hosts: ['acme.test', 'www.acme.test'] },
      searchConsole: { state: 'not_connected' },
      shortLinks: { state: 'not_tracked' },
      published: [],
    })
    mount()
    expect(await screen.findByText(t.noData)).toBeDefined()
    expect(screen.getByText(t.noDataHosts('acme.test, www.acme.test'))).toBeDefined()
    expect(screen.queryByRole('table', { name: t.traffic })).toBeNull()
  })

  it('leaves sign ups blank and points to Setup when the project has no sign up source', async () => {
    serve({
      from: '2026-11-23',
      cloudflare: {
        state: 'ok',
        signupsConnected: false,
        weeks: [
          {
            week: '2026-11-30',
            visits: 10,
            pageViews: 12,
            signups: null,
            bySource: {},
            conversion: null,
          },
        ],
      },
      searchConsole: { state: 'not_connected' },
      shortLinks: { state: 'not_tracked' },
      published: [],
    })
    mount()
    const table = await screen.findByRole('table', { name: t.traffic })
    const cells = within(within(table).getAllByRole('row')[1]!).getAllByRole('cell')
    expect(cells.map((c) => c.textContent).slice(0, 5)).toEqual([
      '2026-11-30',
      '10',
      '12',
      t.notConnected,
      '',
    ])
    expect(screen.getByRole('link', { name: t.connectSignups }).getAttribute('href')).toBe('/setup')
  })

  it('shows what Cloudflare answered when the read failed', async () => {
    serve({
      from: '2026-11-23',
      cloudflare: {
        state: 'failed',
        error: 'Cloudflare Web Analytics query failed: not authorized',
      },
      searchConsole: { state: 'not_connected' },
      shortLinks: { state: 'not_tracked' },
      published: [],
    })
    mount()
    expect(await screen.findByText(t.failed)).toBeDefined()
    expect(screen.getByText('Cloudflare Web Analytics query failed: not authorized')).toBeDefined()
  })
})

describe('short link clicks on the analytics page', () => {
  const base = {
    from: '2026-12-14',
    cloudflare: { state: 'ok' as const, signupsConnected: true, weeks: [] },
    searchConsole: { state: 'not_connected' as const },
    published: [],
  }

  it('lists the clicks per week, channel and post, newest week first', async () => {
    serve({
      ...base,
      shortLinks: {
        state: 'ok',
        weeks: [
          { week: '2026-12-14', channel: 'devto', page: 'loopzero', piece: 'series-01', clicks: 2 },
          { week: '2026-12-21', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 5 },
        ],
      },
    })
    mount()
    const table = await screen.findByRole('table', { name: t.shortLinks.heading })
    expect(
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) =>
          within(r)
            .getAllByRole('cell')
            .map((c) => c.textContent),
        ),
    ).toEqual([
      ['2026-12-21', 'x', 'series-02', '/loopzero/', '5'],
      ['2026-12-14', 'devto', 'series-01', '/loopzero/', '2'],
    ])
    expect(screen.getByText(t.shortLinks.exact)).toBeDefined()
  })

  it('says when the site does not count its short links, and shows a failed read', async () => {
    serve({ ...base, shortLinks: { state: 'not_tracked' } })
    mount()
    expect(await screen.findByText(t.shortLinks.notTracked)).toBeDefined()
    cleanup()
    serve({ ...base, shortLinks: { state: 'failed', error: 'D1 query failed (403): no access' } })
    mount()
    expect(await screen.findByText('D1 query failed (403): no access')).toBeDefined()
  })
})

describe('Google search on the analytics page', () => {
  const base = {
    from: '2026-11-23',
    cloudflare: { state: 'ok' as const, signupsConnected: true, weeks: [] },
    shortLinks: { state: 'not_tracked' as const },
    published: [],
  }

  it('offers to connect Google when it is not connected', async () => {
    serve({ ...base, searchConsole: { state: 'not_connected' } })
    mount()
    expect(await screen.findByText(t.google.notConnected)).toBeDefined()
    expect(screen.getByRole('link', { name: t.google.connect }).getAttribute('href')).toBe(
      '/api/connect/google',
    )
  })

  it('shows clicks, impressions and position per week, newest first, with the property read', async () => {
    serve({
      ...base,
      searchConsole: {
        state: 'ok',
        site: 'sc-domain:getloopscale.com',
        weeks: [
          { week: '2026-11-23', clicks: 1, impressions: 40, position: 5 },
          { week: '2026-11-30', clicks: 2, impressions: 20, position: null },
        ],
      },
    })
    mount()
    const table = await screen.findByRole('table', { name: t.google.heading })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(
      rows.map((r) =>
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent),
      ),
    ).toEqual([
      ['2026-11-30', '2', '20', ''],
      ['2026-11-23', '1', '40', '5'],
    ])
    expect(screen.getByText(t.google.property('sc-domain:getloopscale.com'))).toBeDefined()
  })

  it('says when no verified property covers the site', async () => {
    serve({ ...base, searchConsole: { state: 'no_property' } })
    mount()
    expect(await screen.findByText(t.google.noProperty)).toBeDefined()
  })

  it('shows what Google answered when the read failed', async () => {
    serve({
      ...base,
      searchConsole: { state: 'failed', error: 'Search Console query failed (403): no' },
    })
    mount()
    expect(await screen.findByText('Search Console query failed (403): no')).toBeDefined()
  })
})
