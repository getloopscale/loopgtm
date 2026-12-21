// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProjectPagesView, ProjectView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import ProjectsPage from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const project = (id: string, name: string, siteUrl: string): ProjectView => ({
  id,
  name,
  siteUrl,
  language: 'en',
  linkedinLanguage: null,
  linkedinPage: null,
  linkedinArticleSummaries: true,
  role: 'owner',
  team: true,
  createdAt: '2026-12-02T00:00:00Z',
})
const LOOPSCALE = project('p1', 'LoopScale', 'https://www.getloopscale.com/')
const OTHER = project('p2', 'Other', 'https://other.test/')

const PAGES: ProjectPagesView = {
  pages: [
    {
      id: 'a',
      url: 'https://www.getloopscale.com/',
      status: 200,
      title: 'LoopScale',
      description: 'Agents that ship',
      headingCount: 7,
      error: null,
      lastCrawledAt: '2026-12-02T10:00:00Z',
    },
    {
      id: 'b',
      url: 'https://www.getloopscale.com/gone',
      status: null,
      title: null,
      description: null,
      headingCount: 0,
      error: 'connection refused',
      lastCrawledAt: '2026-12-02T10:00:00Z',
    },
  ],
  lastRun: {
    id: 'r',
    state: 'done',
    startedAt: '2026-12-02T10:00:00Z',
    finishedAt: '2026-12-02T10:01:00Z',
    error: null,
    pagesFound: 22,
    pagesNew: 3,
    pagesChanged: 1,
    pagesUnchanged: 17,
    pagesFailed: 1,
  },
}

type Call = { url: string; method: string; body?: string; csrf?: string }

/** Answers the routes the page reads, and records every call, so a call nobody expected shows up. */
function serve(routes: Record<string, { status?: number; body: unknown }>) {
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
      const answer = routes[`${method} ${url}`]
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

const mount = (path = '/projects') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <CopyProvider>
        <ProjectsPage />
      </CopyProvider>
      <Where />
    </MemoryRouter>,
  )

describe('the projects page', () => {
  it('lists the projects and shows the first one with its last crawl and its pages', async () => {
    serve({
      'GET /api/projects': { body: [LOOPSCALE, OTHER] },
      'GET /api/projects/p1/pages': { body: PAGES },
    })
    mount()
    const list = await screen.findByRole('navigation', { name: en.projects.list })
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([`LoopScale${LOOPSCALE.siteUrl}`, `Other${OTHER.siteUrl}`])
    expect(within(list).getAllByRole('button')[0]?.getAttribute('aria-current')).toBe('true')

    const table = await screen.findByRole('table')
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3)
    const home = within(rows[1]!)
    expect(home.getByRole('link', { name: '/' }).getAttribute('href')).toBe(LOOPSCALE.siteUrl)
    expect(home.getByText('200')).toBeDefined()
    expect(home.getByText('LoopScale')).toBeDefined()
    expect(home.getByText('Agents that ship')).toBeDefined()
    expect(home.getByText('7')).toBeDefined()
    const gone = within(rows[2]!)
    expect(gone.getByText(en.projects.noStatus).getAttribute('title')).toBe('connection refused')
    expect(gone.getByText(en.projects.untitled)).toBeDefined()

    const run = screen.getByRole('region', { name: en.projects.lastRun })
    expect(within(run).getByText(en.projects.state.done)).toBeDefined()
    const stats = within(run).getByLabelText(en.projects.lastRun)
    expect(within(stats).getByText('22')).toBeDefined()
    expect(within(stats).getByText('17')).toBeDefined()
  })

  it('shows the project chosen in the list, and keeps the choice in the address', async () => {
    serve({
      'GET /api/projects': { body: [LOOPSCALE, OTHER] },
      'GET /api/projects/p1/pages': { body: PAGES },
      'GET /api/projects/p2/pages': { body: { pages: [], lastRun: null } },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /^Other/ }))
    await waitFor(() => expect(screen.getByText(en.projects.noRun)).toBeDefined())
    expect(screen.getByText(en.projects.noPages)).toBeDefined()
    expect(screen.getByLabelText('where').textContent).toBe('?project=p2')
  })

  it('says there is no project yet, and adds one with the CSRF header', async () => {
    const calls = serve({
      'GET /api/projects': { body: [] },
      'POST /api/projects': { status: 201, body: LOOPSCALE },
      'GET /api/projects/p1/pages': { body: { pages: [], lastRun: null } },
    })
    mount()
    await waitFor(() => expect(screen.getByText(en.projects.none)).toBeDefined())
    const create = screen.getByRole('button', { name: en.projects.create })
    expect(create.hasAttribute('disabled')).toBe(true)
    fireEvent.change(screen.getByLabelText(en.projects.name), { target: { value: ' LoopScale ' } })
    fireEvent.change(screen.getByLabelText(en.projects.siteUrl), {
      target: { value: 'https://www.getloopscale.com/pt' },
    })
    fireEvent.click(create)
    await waitFor(() => expect(screen.getByLabelText('where').textContent).toBe('?project=p1'))
    expect(calls.find((c) => c.method === 'POST')).toEqual({
      url: '/api/projects',
      method: 'POST',
      body: JSON.stringify({ name: 'LoopScale', siteUrl: 'https://www.getloopscale.com/pt' }),
      csrf: '1',
    })
    expect(calls.filter((c) => c.url === '/api/projects' && c.method === 'GET')).toHaveLength(2)
  })

  it('says so when the site already has a project', async () => {
    serve({
      'GET /api/projects': { body: [LOOPSCALE] },
      'GET /api/projects/p1/pages': { body: PAGES },
      'POST /api/projects': {
        status: 409,
        body: { error: 'project_exists', message: 'This site already has a project' },
      },
    })
    mount()
    await screen.findByRole('table')
    fireEvent.change(screen.getByLabelText(en.projects.name), { target: { value: 'Again' } })
    fireEvent.change(screen.getByLabelText(en.projects.siteUrl), {
      target: { value: 'https://www.getloopscale.com/' },
    })
    fireEvent.click(screen.getByRole('button', { name: en.projects.create }))
    expect((await screen.findByRole('alert')).textContent).toBe(en.projects.exists)
  })

  it('says the pages could not be read, instead of waiting for ever', async () => {
    serve({ 'GET /api/projects': { body: [LOOPSCALE] } })
    mount()
    await waitFor(() => expect(screen.getByText(en.projects.pagesError)).toBeDefined())
  })
})
