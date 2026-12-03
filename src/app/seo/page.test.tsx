// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  FINDING_KINDS,
  type AuditFindingView,
  type AuditRunView,
  type AuditView,
  type PageSpeedView,
} from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { ACCOUNTS_DOC } from '../lib/docs'

import SeoPage, { QUEUED_FOR_MS, groupFindings, stillQueued } from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }
const PATH = '/api/projects/p1/audit'

const run = (over: Partial<AuditRunView> = {}): AuditRunView => ({
  id: 'a1',
  projectId: 'p1',
  state: 'done',
  pages: 22,
  linksChecked: 21,
  linksSkipped: 0,
  linksUnverified: [],
  speedNote: null,
  error: null,
  startedAt: '2026-12-03T11:20:38Z',
  finishedAt: '2026-12-03T11:20:41Z',
  ...over,
})

const finding = (id: string, pageUrl: string, kind: AuditFindingView['kind']) => ({
  id,
  runId: 'a1',
  pageUrl,
  kind,
  detail: `Detail ${id}`,
  fix: `Fix ${id}`,
  pullRequestUrl: null,
})

const speed = (over: Partial<PageSpeedView> = {}): PageSpeedView => ({
  id: 's1',
  url: 'https://x.test/pricing',
  performance: 93,
  accessibility: 100,
  bestPractices: 78,
  seo: 42,
  lcpMs: 1830,
  cls: 0.012,
  tbtMs: 120,
  error: null,
  ...over,
})

type Call = { url: string; method: string; csrf?: string }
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

const withAudit = (audit: AuditView['audit']) => ({
  'GET /api/projects': { body: [PROJECT] },
  [`GET ${PATH}`]: { body: { audit } },
})

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/seo']}>
      <CopyProvider>
        <SeoPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the findings of an audit', () => {
  const findings = [
    finding('1', 'https://x.test/a', 'broken_link'),
    finding('2', 'https://x.test/b', 'missing_title'),
    finding('3', 'https://x.test/a', 'missing_title'),
  ]

  it('are grouped by page in the order found, or by kind in the order of the checks', () => {
    expect(groupFindings(findings, 'page').map((g) => [g.key, g.items.map((f) => f.id)])).toEqual([
      ['https://x.test/a', ['1', '3']],
      ['https://x.test/b', ['2']],
    ])
    expect(groupFindings(findings, 'kind').map((g) => [g.key, g.items.map((f) => f.id)])).toEqual([
      ['missing_title', ['2', '3']],
      ['broken_link', ['1']],
    ])
  })

  it('have a readable name for every kind the server finds', () => {
    for (const kind of FINDING_KINDS) expect(en.findingKinds[kind]).toBeTruthy()
  })
})

describe('an audit the owner asked for', () => {
  const asked = Date.parse('2026-12-03T12:00:00Z')

  it('is queued until an audit starts after the request, for a while only', () => {
    expect(stillQueued(asked, '2026-12-03T11:20:38Z', asked + 5_000)).toBe(true)
    expect(stillQueued(asked, undefined, asked + 5_000)).toBe(true)
    expect(stillQueued(asked, '2026-12-03T12:00:04Z', asked + 5_000)).toBe(false)
    expect(stillQueued(asked, undefined, asked + QUEUED_FOR_MS + 1)).toBe(false)
    expect(stillQueued(null, undefined, asked)).toBe(false)
  })
})

describe('the SEO audit page', () => {
  it('says clearly that nothing is wrong, with what was checked and on how much', async () => {
    serve(
      withAudit({
        run: run({
          speedNote: 'Speed scores need PAGESPEED_API_KEY; see docs/ACCOUNTS.md.',
          linksUnverified: [{ url: 'https://www.npmjs.com/package/loopscale', status: 403 }],
        }),
        findings: [],
        speed: [],
      }),
    )
    mount()
    const clean = within(await screen.findByRole('region', { name: en.seo.clean }))
    expect(clean.getByText(en.seo.cleanBody(22, 21))).toBeDefined()
    for (const kind of FINDING_KINDS) expect(clean.getByText(en.findingKinds[kind]!)).toBeDefined()
    const summary = within(screen.getByRole('region', { name: en.seo.summary }))
    expect(summary.getByText('22')).toBeDefined()
    expect(summary.getByText('21')).toBeDefined()
    expect(screen.queryByRole('region', { name: en.seo.findings })).toBeNull()
  })

  it('explains the links it could not verify', async () => {
    serve(
      withAudit({
        run: run({
          linksUnverified: [{ url: 'https://www.npmjs.com/package/loopscale', status: 403 }],
        }),
        findings: [],
        speed: [],
      }),
    )
    mount()
    const unverified = within(await screen.findByRole('region', { name: en.seo.unverified }))
    expect(unverified.getByText(en.seo.unverifiedLede)).toBeDefined()
    expect(
      unverified
        .getByRole('link', { name: 'https://www.npmjs.com/package/loopscale' })
        .getAttribute('href'),
    ).toBe('https://www.npmjs.com/package/loopscale')
    expect(unverified.getByText(`${en.seo.status} 403`)).toBeDefined()
  })

  it('says why speed scores are missing and links to the key, instead of an empty table', async () => {
    serve(
      withAudit({
        run: run({ speedNote: 'Speed scores need PAGESPEED_API_KEY; see docs/ACCOUNTS.md.' }),
        findings: [],
        speed: [],
      }),
    )
    mount()
    const speedBlock = within(await screen.findByRole('region', { name: en.seo.speed }))
    expect(speedBlock.getByText(/PAGESPEED_API_KEY/)).toBeDefined()
    expect(speedBlock.getByRole('link', { name: en.seo.speedHowTo }).getAttribute('href')).toBe(
      ACCOUNTS_DOC.pageSpeed,
    )
    expect(speedBlock.queryByRole('table')).toBeNull()
  })

  it('shows the speed scores of each page, and why a page has none', async () => {
    serve(
      withAudit({
        run: run(),
        findings: [],
        speed: [
          speed(),
          speed({ id: 's2', url: 'https://x.test/', error: 'Lighthouse timed out' }),
        ],
      }),
    )
    mount()
    const table = within(await screen.findByRole('table'))
    const rows = table.getAllByRole('row')
    expect(rows[1]!.textContent).toBe('/pricing931007842' + '1.8 s0.01120 ms')
    expect(rows[2]!.textContent).toBe(`/${en.seo.speedError}: Lighthouse timed out`)
  })

  it('lists the problems by page, each with its fix to copy, and regroups them by kind', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    serve(
      withAudit({
        run: run(),
        findings: [
          finding('1', 'https://x.test/a', 'broken_link'),
          {
            ...finding('2', 'https://x.test/b', 'missing_title'),
            pullRequestUrl: 'https://gh.test/pr/1',
          },
        ],
        speed: [],
      }),
    )
    mount()
    const list = within(await screen.findByRole('region', { name: en.seo.findings }))
    expect(list.getByRole('region', { name: '/a' })).toBeDefined()
    const pageA = within(list.getByRole('region', { name: '/a' }))
    expect(pageA.getByText(en.findingKinds.broken_link!)).toBeDefined()
    expect(pageA.getByText('Detail 1')).toBeDefined()
    fireEvent.click(pageA.getByRole('button', { name: en.seo.copy }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Fix 1'))
    expect(await pageA.findByText(en.seo.copied)).toBeDefined()
    expect(list.getByRole('link', { name: en.seo.pullRequest }).getAttribute('href')).toBe(
      'https://gh.test/pr/1',
    )
    fireEvent.click(list.getByRole('button', { name: en.seo.byKind }))
    const byKind = within(list.getByRole('region', { name: en.findingKinds.missing_title! }))
    expect(byKind.getByText('/b')).toBeDefined()
    expect(screen.queryByText(en.seo.clean)).toBeNull()
  })

  it('starts an audit with the CSRF header and says it is queued', async () => {
    const calls = serve({
      ...withAudit(null),
      [`POST ${PATH}`]: { status: 202, body: { queued: true } },
    })
    mount()
    expect(await screen.findByText(en.seo.never)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.seo.run }))
    expect(await screen.findByText(en.seo.queued)).toBeDefined()
    expect(calls.find((c) => c.method === 'POST')).toEqual({ url: PATH, method: 'POST', csrf: '1' })
    expect(screen.getByRole('button', { name: en.seo.run }).hasAttribute('disabled')).toBe(true)
  })

  it('says when the last audit failed, and why', async () => {
    serve(
      withAudit({
        run: run({ state: 'failed', error: 'The sitemap answered 500' }),
        findings: [],
        speed: [],
      }),
    )
    mount()
    expect(await screen.findByText(en.seo.failed)).toBeDefined()
    expect(screen.getByText('The sitemap answered 500')).toBeDefined()
    expect(screen.queryByText(en.seo.clean)).toBeNull()
  })
})
