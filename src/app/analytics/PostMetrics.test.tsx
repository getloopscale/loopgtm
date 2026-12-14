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
  it('lists each measured post with its link, impressions, engagements and the followers a page post gained', async () => {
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
        followers: null,
      },
      {
        draftId: 'd3',
        channel: 'linkedin',
        body: 'Cortamos o deploy',
        url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/',
        publishedAt: '2026-12-04T12:00:00.000Z',
        day: '2026-12-05',
        impressions: 120,
        engagements: 10,
        followers: 4,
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
        followers: null,
      },
    ])
    mount()
    const table = await screen.findByRole('table', { name: 'Published posts' })
    const first = within(table).getByRole('row', { name: /Ship agents fast/ })
    expect(within(first).getByRole('link').getAttribute('href')).toBe('https://x.com/i/status/100')
    expect(within(first).getByText('900')).toBeTruthy()
    expect(within(first).getByText('18')).toBeTruthy()
    const second = within(table).getByRole('row', { name: /Quiet post/ })
    expect(within(second).getAllByText('Not measured')).toHaveLength(3)
    const page = within(table).getByRole('row', { name: /Cortamos o deploy/ })
    expect(within(page).getByText('4')).toBeTruthy()
  })

  it('says what is measured when nothing is yet', async () => {
    serve([])
    mount()
    await screen.findByText(
      "No published post has metrics yet. X posts and the posts of the project's LinkedIn page are read every morning for 30 days after they go out; posts on a member's own LinkedIn profile are not measured.",
    )
  })
})
