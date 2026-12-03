// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { Rankings } from './Rankings'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const PATH = '/api/projects/p1/keywords'

function serve(keywords: unknown[]) {
  const calls: { method: string; url: string; body?: unknown }[] = []
  const tracked = [...keywords]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined })
      if (method === 'GET' && url === PATH) return Response.json({ keywords: tracked })
      if (method === 'POST' && url === PATH) {
        const added = (JSON.parse(String(init.body)) as { keywords: string[] }).keywords
        tracked.push(...added.map((keyword, i) => ({ id: `n${i}`, keyword, days: [] })))
      }
      if (method === 'POST') return Response.json({ ok: true })
      return Response.json({ message: 'no route' }, { status: 404 })
    }),
  )
  return calls
}

const mount = () =>
  render(
    <CopyProvider>
      <Rankings projectId="p1" />
    </CopyProvider>,
  )

describe('rank tracking on the SEO page', () => {
  it('shows each keyword with its latest Google position and its history per day', async () => {
    serve([
      {
        id: 'k1',
        keyword: 'deploy ai agent',
        days: [
          { day: '2026-12-01', clicks: 0, impressions: 4, position: 11.2 },
          { day: '2026-12-02', clicks: 1, impressions: 6, position: 7.5 },
        ],
      },
      { id: 'k2', keyword: 'agent hosting', days: [] },
    ])
    mount()
    const table = await screen.findByRole('table', { name: 'Tracked keywords' })
    const first = within(table).getByRole('row', { name: /deploy ai agent/ })
    expect(first.textContent).toContain('7.5')
    expect(first.textContent).toContain('2026-12-02')
    const none = within(table).getByRole('row', { name: /agent hosting/ })
    expect(none.textContent).toContain('No Google impressions yet')
    const history = screen.getByRole('table', { name: 'History of deploy ai agent' })
    expect(within(history).getAllByRole('row')).toHaveLength(3)
    expect(history.textContent).toContain('11.2')
  })

  it('adds keywords, one per line, and starts a reading', async () => {
    const calls = serve([])
    mount()
    fireEvent.change(await screen.findByLabelText('Keywords to track, one per line'), {
      target: { value: 'deploy ai agent\nagent hosting\n' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Track' }))
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: PATH,
        body: { keywords: ['deploy ai agent', 'agent hosting'] },
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Read positions now' }))
    await waitFor(() =>
      expect(calls).toContainEqual({ method: 'POST', url: `${PATH}/track`, body: undefined }),
    )
  })
})
