// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GitHubRepoView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { GitHubRepos } from './GitHubRepos'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const repo = (over: Partial<GitHubRepoView> = {}): GitHubRepoView => ({
  id: 'r1',
  fullName: 'getloopscale/loopgtm',
  stars: 42,
  starsWeek: 5,
  views: 120,
  viewers: 80,
  clones: 9,
  referrers: [{ referrer: 'news.ycombinator.com', views: 60, viewers: 50 }],
  trafficError: null,
  releasePosts: true,
  ...over,
})

function serve(repos: GitHubRepoView[]) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) =>
    url === '/api/projects/p1/github' && !init?.method
      ? Response.json({ repos })
      : Response.json({ added: [] }),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const mount = () =>
  render(
    <CopyProvider>
      <GitHubRepos projectId="p1" />
    </CopyProvider>,
  )

describe('GitHub repositories on the analytics page', () => {
  it('turns the release posts of one repository off', async () => {
    const fetch = serve([repo()])
    mount()
    const box = await screen.findByRole('checkbox', { name: 'Release posts getloopscale/loopgtm' })
    expect(box.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(box)
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/github/r1',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ releasePosts: false }) }),
      ),
    )
  })

  it('shows the stars, the week and the top referrer of each repository', async () => {
    serve([repo()])
    mount()
    const row = await screen.findByRole('row', { name: 'getloopscale/loopgtm' })
    expect(within(row).getByText('42')).toBeTruthy()
    expect(within(row).getByText('5')).toBeTruthy()
    expect(within(row).getByText('120')).toBeTruthy()
    expect(within(row).getByText('news.ycombinator.com (60)')).toBeTruthy()
  })

  it('says traffic is out of reach and which permission is missing', async () => {
    serve([repo({ views: null, viewers: null, clones: null, trafficError: 'GitHub answered 403' })])
    mount()
    const row = await screen.findByRole('row', { name: 'getloopscale/loopgtm' })
    expect(within(row).getAllByText('No access')).toHaveLength(3)
    expect(screen.getByText(/Administration read permission/)).toBeTruthy()
  })

  it('follows the repositories typed one per line', async () => {
    const fetch = serve([])
    mount()
    await screen.findByText(/No repository is followed yet/)
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'getloopscale/loopzero\nhttps://github.com/getloopscale/loopfactory' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Follow' }))
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/github',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            repos: ['getloopscale/loopzero', 'https://github.com/getloopscale/loopfactory'],
          }),
        }),
      ),
    )
  })
})
