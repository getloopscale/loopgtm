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

type AppState = { app: { appUrl: string; profile: string } | null; browser: boolean }

function serve(videos: VideoView[], app: AppState = { app: null, browser: true }) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json([PROJECT])
    if (url === '/api/projects/p1/video-app' && !init?.method) return Response.json(app)
    if (url === '/api/projects/p1/video-app' && init?.method === 'PUT')
      return Response.json(JSON.parse(String(init.body)))
    if (url === '/api/projects/p1/video-app' && init?.method === 'POST')
      return Response.json({ state: 'on', viewerUrl: 'https://gtm.test/computer/' })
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

  it('saves the signed-in app the video agent films, with its browser profile', async () => {
    const fetch = serve([])
    mount()
    fireEvent.change(await screen.findByLabelText(t.appUrl), {
      target: { value: 'https://app.x.test/agents' },
    })
    fireEvent.change(screen.getByLabelText(t.appProfile), { target: { value: 'app-x' } })
    fireEvent.click(screen.getByRole('button', { name: t.appSave }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/video-app',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ app: { appUrl: 'https://app.x.test/agents', profile: 'app-x' } }),
        }),
      ),
    )
  })

  it("opens the app's browser profile so the owner signs in on the live screen", async () => {
    const fetch = serve([], {
      app: { appUrl: 'https://app.x.test/', profile: 'app-x' },
      browser: true,
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.appSignIn }))
    const link = await screen.findByRole('link', { name: t.appWatch })
    expect(link.getAttribute('href')).toBe('https://gtm.test/computer/')
    expect(fetch).toHaveBeenCalledWith(
      '/api/projects/p1/video-app',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ action: 'sign-in' }) }),
    )
  })

  it('says the app cannot be filmed when this instance has no bots browser', async () => {
    serve([], { app: null, browser: false })
    mount()
    expect(await screen.findByText(t.appNoBrowser)).toBeTruthy()
    expect(screen.queryByLabelText(t.appUrl)).toBeNull()
  })
})
