// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { News } from './News'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const PATH = '/api/projects/p1/news'
const view = {
  strategyReady: true,
  stories: [
    {
      title: 'Agent runtime ships sandboxes',
      summary: '',
      url: 'https://news.example/runtime',
      sources: ['hn', 'rss:blog.example'],
      publishedAt: '2026-12-05T07:00:00.000Z',
      relevance: 6,
      heat: 2,
      sourceCount: 2,
      confidence: 'confirmed',
    },
  ],
  sources: [
    { id: 's1', kind: 'hn', target: 'topics', failures: 0, lastError: null, lastReadAt: null },
    {
      id: 's2',
      kind: 'rss',
      target: 'https://blog.example/feed.xml',
      failures: 5,
      lastError: 'HTTP 404',
      lastReadAt: null,
    },
  ],
}

function serve(answer: (method: string, url: string) => Response | undefined = () => undefined) {
  const calls: { method: string; url: string; body?: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined })
      const custom = answer(method, url)
      if (custom) return custom
      if (method === 'GET' && url === PATH) return Response.json(view)
      return Response.json({ ok: true })
    }),
  )
  return calls
}

const mount = () =>
  render(
    <CopyProvider>
      <News projectId="p1" />
    </CopyProvider>,
  )

describe('news on the strategy page', () => {
  it('lists each story with its link and how many sources confirm it', async () => {
    serve()
    mount()
    const list = await screen.findByRole('list', { name: 'Stories this week' })
    const link = within(list).getByRole('link', { name: 'Agent runtime ships sandboxes' })
    expect(link.getAttribute('href')).toBe('https://news.example/runtime')
    expect(within(list).getByText(/Confirmed by 2 sources/)).toBeTruthy()
  })

  it('shows a source that keeps failing with its error', async () => {
    serve()
    mount()
    const sources = await screen.findByRole('list', { name: 'Sources' })
    expect(within(sources).getByText('Failed 5 times in a row: HTTP 404')).toBeTruthy()
  })

  it('adds a feed, and shows why an address is not a feed', async () => {
    const calls = serve((method) =>
      method === 'POST'
        ? Response.json(
            { error: 'invalid', message: 'https://x.example cannot be read as a feed: HTTP 404' },
            { status: 422 },
          )
        : undefined,
    )
    mount()
    fireEvent.change(await screen.findByLabelText('Feed address (RSS or Atom)'), {
      target: { value: 'https://x.example' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add feed' }))
    await screen.findByText('https://x.example cannot be read as a feed: HTTP 404')
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({
      url: PATH,
      body: { feed: 'https://x.example' },
    })
  })

  it('removes a feed, and reads the sources now on request', async () => {
    const calls = serve()
    mount()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Stop reading https://blog.example/feed.xml' }),
    )
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'DELETE' && c.url === `${PATH}/s2`)).toBe(true),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Read now' }))
    await waitFor(() =>
      expect(calls.some((c) => c.method === 'POST' && c.url === `${PATH}/read`)).toBe(true),
    )
  })

  it('asks for the content strategy first when it is not written', async () => {
    serve((method, url) =>
      method === 'GET' && url === PATH
        ? Response.json({ ...view, strategyReady: false, stories: [] })
        : undefined,
    )
    mount()
    await screen.findByText('The news follows the topics of the content strategy. Write it first.')
  })
})
