// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DocumentView, ProjectView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import StrategyPage, { FAST_MS, shownState } from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const LOOPSCALE: ProjectView = {
  id: 'p1',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en',
  linkedinLanguage: null,
  linkedinPage: null,
  linkedinArticleSummaries: true,
  role: 'owner',
  team: true,
  createdAt: '2026-12-02T00:00:00Z',
}
const OTHER: ProjectView = { ...LOOPSCALE, id: 'p2', name: 'Other', siteUrl: 'https://o.test/' }
const DOCS = '/api/projects/p1/documents'

const doc = (over: Partial<DocumentView> & Pick<DocumentView, 'kind'>): DocumentView => ({
  id: over.kind,
  projectId: 'p1',
  state: 'ready',
  content: '',
  sources: [],
  error: null,
  model: null,
  costUsd: null,
  generatedAt: null,
  editedAt: null,
  changedSources: [],
  ...over,
})

const PRODUCT = doc({
  kind: 'product',
  content:
    '# Product\n\nLoopScale runs agents. [[P3]](https://www.getloopscale.com/compare/)\n\n## Pricing\n\nFree to start.',
  sources: [
    { ref: 'P3', url: 'https://www.getloopscale.com/compare/' },
    { ref: 'P8', url: 'https://www.getloopscale.com/' },
  ],
  model: 'openai-chatgpt/gpt-6.2-sol',
  generatedAt: '2026-12-03T10:49:12Z',
})
const ROWS: DocumentView[] = [
  PRODUCT,
  doc({ kind: 'marketing-strategy', state: 'writing' }),
  doc({ kind: 'competitors', state: 'blocked', error: 'Web search is not configured.' }),
  doc({ kind: 'brand-voice', state: 'failed', error: 'The model timed out.', content: '# Old' }),
  doc({ kind: 'content-strategy', state: 'ready', content: '# Content' }),
]

type Call = { url: string; method: string; body?: string; csrf?: string }
type Answer = { status?: number; body: unknown }

/** Answers the routes the page reads, and records every call. A route may answer differently each time. */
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

const mount = (path = '/strategy') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <CopyProvider>
        <StrategyPage />
      </CopyProvider>
      <Where />
    </MemoryRouter>,
  )

/** The six rows, once the documents were read: the list holds the rows, and "Write all" is under it. */
const list = async () =>
  within(await screen.findByRole('navigation', { name: en.strategy.documents })).findByRole('list')
const rowOf = async (kind: keyof typeof en.strategy.kinds) =>
  within(await list()).getByRole('button', { name: new RegExp(`^${en.strategy.kinds[kind]}`) })

describe('the shown state of a document', () => {
  it('is the server state, or missing when the server has no row', () => {
    expect(shownState(PRODUCT, false)).toBe('ready')
    expect(shownState(undefined, false)).toBe('missing')
  })

  it('is queued from the request until the job marks the document as being written', () => {
    expect(shownState(PRODUCT, true)).toBe('queued')
    expect(shownState(undefined, true)).toBe('queued')
    expect(shownState(doc({ kind: 'product', state: 'writing' }), true)).toBe('writing')
  })
})

describe('the strategy page', () => {
  it('lists the six documents in order, each with its state', async () => {
    serve({ 'GET /api/projects': { body: [LOOPSCALE] }, [`GET ${DOCS}`]: { body: ROWS } })
    mount()
    const buttons = within(await list()).getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([
      `${en.strategy.kinds.product}${en.strategy.state.ready}`,
      `${en.strategy.kinds['marketing-strategy']}${en.strategy.state.writing}`,
      `${en.strategy.kinds.competitors}${en.strategy.state.blocked}`,
      `${en.strategy.kinds['brand-voice']}${en.strategy.state.failed}`,
      `${en.strategy.kinds['content-strategy']}${en.strategy.state.ready}`,
      `${en.strategy.kinds['design-guide']}${en.strategy.state.missing}`,
    ])
    expect(buttons[0]?.getAttribute('aria-current')).toBe('true')
  })

  it('renders the chosen document as Markdown, with its citations as links that open in a new tab', async () => {
    serve({ 'GET /api/projects': { body: [LOOPSCALE] }, [`GET ${DOCS}`]: { body: ROWS } })
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    mount()
    expect(await screen.findByRole('heading', { name: 'Pricing' }, { timeout: 3000 })).toBeDefined()
    const citation = screen.getByRole('link', { name: '[P3]' })
    expect(citation.getAttribute('href')).toBe('https://www.getloopscale.com/compare/')
    fireEvent.click(citation)
    expect(open).toHaveBeenCalledWith(
      'https://www.getloopscale.com/compare/',
      '_blank',
      'noopener,noreferrer',
    )
    const sources = screen.getByRole('region', { name: en.strategy.sources })
    expect(
      within(sources)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['https://www.getloopscale.com/compare/', 'https://www.getloopscale.com/'])
  })

  it('says why a document is blocked or failed, and keeps the text a failed run did not replace', async () => {
    serve({ 'GET /api/projects': { body: [LOOPSCALE] }, [`GET ${DOCS}`]: { body: ROWS } })
    mount('/strategy?doc=competitors')
    expect(await screen.findByText(en.strategy.blockedTitle)).toBeDefined()
    expect(screen.getByText('Web search is not configured.')).toBeDefined()

    fireEvent.click(await rowOf('brand-voice'))
    expect(await screen.findByText(en.strategy.failedTitle)).toBeDefined()
    expect(
      screen.getByText(`The model timed out. ${en.strategy.keptContent}`, { exact: false }),
    ).toBeDefined()
    expect(await screen.findByRole('heading', { name: 'Old' }, { timeout: 3000 })).toBeDefined()
    expect(screen.getByLabelText('where').textContent).toBe('?project=p1&doc=brand-voice')
  })

  it('names the cited pages that changed and writes just that document again', async () => {
    const changed = { ...PRODUCT, changedSources: ['https://www.getloopscale.com/compare/'] }
    const calls = serve({
      'GET /api/projects': { body: [LOOPSCALE] },
      [`GET ${DOCS}`]: { body: [changed] },
      [`POST ${DOCS}`]: { status: 202, body: { queued: ['product'] } },
    })
    mount()
    const banner = (await screen.findByText(en.strategy.changedTitle(1))).closest('[role]')!
    const page = within(banner as HTMLElement).getByRole('link', { name: '/compare/' })
    expect(page.getAttribute('href')).toBe('https://www.getloopscale.com/compare/')
    expect(within(await list()).getByText(en.strategy.changedMark)).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: en.strategy.regenerate }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toEqual({
        url: DOCS,
        method: 'POST',
        body: JSON.stringify({ kinds: ['product'] }),
        csrf: '1',
      }),
    )
    expect(await screen.findByText(en.strategy.queuedNow)).toBeDefined()
    expect((await rowOf('product')).textContent).toContain(en.strategy.state.queued)
  })

  it('writes all six, and asks first when that replaces the owner edits', async () => {
    const calls = serve({
      'GET /api/projects': { body: [LOOPSCALE] },
      [`GET ${DOCS}`]: { body: [{ ...PRODUCT, editedAt: '2026-12-03T11:00:00Z' }] },
      [`POST ${DOCS}`]: { status: 202, body: {} },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true)
    mount()
    await list()
    const writeAll = screen.getByRole('button', { name: en.strategy.writeAll })
    fireEvent.click(writeAll)
    expect(confirm).toHaveBeenCalledWith(en.strategy.writeAllReplaces(1))
    expect(calls.some((c) => c.method === 'POST')).toBe(false)

    fireEvent.click(writeAll)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST')).toMatchObject({ body: '{}', csrf: '1' }),
    )
    await waitFor(() =>
      expect(
        within(screen.getByRole('navigation', { name: en.strategy.documents }))
          .getAllByRole('listitem')
          .every((b) => b.textContent?.endsWith(en.strategy.state.queued)),
      ).toBe(true),
    )
  })

  it('edits a document in place and saves it with the CSRF header', async () => {
    let content = PRODUCT.content
    const calls = serve({
      'GET /api/projects': { body: [LOOPSCALE] },
      [`GET ${DOCS}`]: () => ({ body: [{ ...PRODUCT, content }] }),
      [`PUT ${DOCS}/product`]: () => {
        content = '# Product\n\nEdited by hand.'
        return { body: { ...PRODUCT, content } }
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.strategy.edit }))
    const box = screen.getByLabelText(en.strategy.editor(en.strategy.kinds.product))
    expect((box as HTMLTextAreaElement).value).toBe(PRODUCT.content)
    const save = screen.getByRole('button', { name: en.strategy.save })
    expect(save.hasAttribute('disabled')).toBe(true)

    fireEvent.change(box, { target: { value: '# Product\n\nEdited by hand.' } })
    fireEvent.click(save)
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')).toEqual({
        url: `${DOCS}/product`,
        method: 'PUT',
        body: JSON.stringify({ content: '# Product\n\nEdited by hand.' }),
        csrf: '1',
      }),
    )
    expect(await screen.findByText('Edited by hand.', {}, { timeout: 3000 })).toBeDefined()
    expect(screen.queryByLabelText(en.strategy.editor(en.strategy.kinds.product))).toBeNull()
  })

  it('keeps the editor open and says why when the save is refused', async () => {
    serve({
      'GET /api/projects': { body: [LOOPSCALE] },
      [`GET ${DOCS}`]: { body: [PRODUCT] },
      [`PUT ${DOCS}/product`]: { status: 500, body: { message: 'database is down' } },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: en.strategy.edit }))
    fireEvent.change(screen.getByLabelText(en.strategy.editor(en.strategy.kinds.product)), {
      target: { value: 'changed' },
    })
    fireEvent.click(screen.getByRole('button', { name: en.strategy.save }))
    expect((await screen.findByRole('alert')).textContent).toContain('database is down')
    expect(screen.getByLabelText(en.strategy.editor(en.strategy.kinds.product))).toBeDefined()
  })

  it('shows a document being written turn ready without a reload', async () => {
    let reads = 0
    serve({
      'GET /api/projects': { body: [LOOPSCALE] },
      [`GET ${DOCS}`]: () => {
        reads += 1
        return { body: [reads === 1 ? doc({ kind: 'product', state: 'writing' }) : PRODUCT] }
      },
    })
    mount()
    expect(await screen.findByText(en.strategy.writingNow)).toBeDefined()
    await waitFor(() => expect(screen.queryByText(en.strategy.writingNow)).toBeNull(), {
      timeout: FAST_MS + 2000,
    })
    expect((await rowOf('product')).textContent).toContain(en.strategy.state.ready)
  }, 10_000)

  it('switches projects from the list, and keeps the choice in the address', async () => {
    serve({
      'GET /api/projects': { body: [LOOPSCALE, OTHER] },
      [`GET ${DOCS}`]: { body: [PRODUCT] },
      'GET /api/projects/p2/documents': { body: [] },
    })
    mount()
    fireEvent.change(await screen.findByLabelText(en.projects.choose), {
      target: { value: 'p2' },
    })
    await waitFor(() => expect(screen.getByLabelText('where').textContent).toBe('?project=p2'))
    expect(await screen.findByText(en.strategy.notWritten)).toBeDefined()
  })

  it('leads to the projects page when there is no project', async () => {
    serve({ 'GET /api/projects': { body: [] } })
    mount()
    const link = await screen.findByRole('link', { name: en.strategy.addProject })
    expect(link.getAttribute('href')).toBe('/projects')
  })

  it('says the documents could not be read, instead of waiting for ever', async () => {
    serve({ 'GET /api/projects': { body: [LOOPSCALE] } })
    mount()
    expect(await screen.findByText(en.strategy.loadError)).toBeDefined()
  })
})
