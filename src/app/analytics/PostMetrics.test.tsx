// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { PostMetrics } from './PostMetrics'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(posts: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url === '/api/projects/p1/post-metrics'
        ? Response.json({ posts })
        : Response.json({ message: 'no route' }, { status: 404 }),
    ),
  )
}

const mount = () =>
  render(
    <CopyProvider>
      <PostMetrics projectId="p1" />
    </CopyProvider>,
  )

describe('post metrics on the analytics page', () => {
  it('lists each measured post with its link, impressions and engagements', async () => {
    serve([
      {
        draftId: 'd1',
        channel: 'x',
        body: 'Ship agents fast',
        url: 'https://x.com/i/status/100',
        publishedAt: '2026-12-03T12:00:00.000Z',
        day: '2026-12-05',
        impressions: 900,
        engagements: 18,
      },
      {
        draftId: 'd2',
        channel: 'x',
        body: 'Quiet post',
        url: 'https://x.com/i/status/101',
        publishedAt: '2026-12-04T12:00:00.000Z',
        day: '2026-12-05',
        impressions: null,
        engagements: null,
      },
    ])
    mount()
    const table = await screen.findByRole('table', { name: 'Published posts' })
    const first = within(table).getByRole('row', { name: /Ship agents fast/ })
    expect(within(first).getByRole('link').getAttribute('href')).toBe('https://x.com/i/status/100')
    expect(within(first).getByText('900')).toBeTruthy()
    expect(within(first).getByText('18')).toBeTruthy()
    const second = within(table).getByRole('row', { name: /Quiet post/ })
    expect(within(second).getAllByText('Not sent by X')).toHaveLength(2)
  })

  it('says what is measured when nothing is yet', async () => {
    serve([])
    mount()
    await screen.findByText(
      "No published post has metrics yet. X posts are read every morning for 30 days after they go out; LinkedIn does not give apps like this one the numbers of a member's posts.",
    )
  })
})
