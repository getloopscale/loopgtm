// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { VideoView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import VideosPage from './page'

const t = en.videos
const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }
const READY: VideoView = {
  id: 'v1',
  state: 'ready',
  topic: null,
  title: 'Put your agent online',
  persona: 'Developer with a local agent',
  brief: 'Show that an agent goes online without servers.',
  error: null,
  ratios: ['9:16', '1:1', '16:9'],
  createdAt: '2026-12-04T10:00:00Z',
}
const FAILED: VideoView = {
  ...READY,
  id: 'v2',
  state: 'failed',
  title: null,
  ratios: [],
  error: 'The render service at http://renderer:8090 is unreachable (fetch failed)',
}

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(videos: VideoView[]) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json([PROJECT])
    if (url === '/api/projects/p1/videos' && !init?.method) return Response.json(videos)
    if (url === '/api/projects/p1/videos' && init?.method === 'POST')
      return Response.json({ id: 'v3', state: 'making' })
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/videos']}>
      <CopyProvider>
        <VideosPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the videos page', () => {
  it('plays a ready video and offers a download for each aspect ratio', async () => {
    serve([READY])
    mount()
    const card = await screen.findByRole('article', { name: READY.title! })
    const player = card.querySelector('video')
    expect(player?.getAttribute('src')).toBe('/api/projects/p1/videos/v1?ratio=9%3A16')
    for (const ratio of READY.ratios) {
      expect(
        within(card)
          .getByRole('link', { name: t.download(ratio) })
          .getAttribute('href'),
      ).toBe(`/api/projects/p1/videos/v1?ratio=${encodeURIComponent(ratio)}&download=1`)
    }
    expect(within(card).getByText(READY.brief!)).toBeTruthy()
  })

  it('says why a video failed', async () => {
    serve([FAILED])
    mount()
    expect((await screen.findByRole('alert')).textContent).toBe(`${t.failed}: ${FAILED.error}`)
  })

  it('asks the video agent for a new video on a topic', async () => {
    const fetch = serve([])
    mount()
    await screen.findByText(t.noVideos)
    fireEvent.change(screen.getByLabelText(t.topic), { target: { value: 'going online' } })
    fireEvent.click(screen.getByRole('button', { name: t.make }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/videos',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ topic: 'going online' }),
        }),
      ),
    )
  })
})
