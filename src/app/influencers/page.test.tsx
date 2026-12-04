// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CampaignView, CreatorView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import InfluencersPage from './page'

const t = en.influencers
const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }
const ANA: CreatorView = {
  id: 'c1',
  platform: 'x',
  handle: 'ana_builds',
  name: 'Ana',
  profileUrl: 'https://x.com/ana_builds',
  fit: 'Writes about hosting agents for developers',
  sourceUrl: 'https://x.com/ana_builds/status/9',
  foundAt: '2026-12-04T10:00:00Z',
}
const CAMPAIGN: CampaignView = {
  id: 'k1',
  creatorId: 'c1',
  brief: 'One post on agent hosting',
  state: 'agreed',
  postUrl: null,
  feeUsd: 150,
  notes: null,
  updatedAt: '',
  createdAt: '',
}

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(campaigns: CampaignView[]) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json([PROJECT])
    if (url === '/api/projects/p1/creators') return Response.json([ANA])
    if (url === '/api/projects/p1/campaigns' && !init?.method) return Response.json(campaigns)
    if (url === '/api/projects/p1/campaigns/k1' && init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body))
      if (body.state === 'published' && !body.postUrl) {
        return Response.json(
          {
            error: 'invalid',
            message: "A published campaign needs the address of the creator's post",
          },
          { status: 422 },
        )
      }
      return Response.json({ ...CAMPAIGN, ...body })
    }
    if (url === '/api/projects/p1/campaigns' && init?.method === 'POST') {
      return Response.json({ ...CAMPAIGN, id: 'k2', state: 'brief' })
    }
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/influencers']}>
      <CopyProvider>
        <InfluencersPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the influencers page', () => {
  it('lists each creator with the profile and the search result it came from', async () => {
    serve([])
    mount()
    const row = await screen.findByRole('row', { name: '@ana_builds' })
    expect(within(row).getByRole('link', { name: '@ana_builds' }).getAttribute('href')).toBe(
      'https://x.com/ana_builds',
    )
    expect(within(row).getByRole('link', { name: t.source }).getAttribute('href')).toBe(
      'https://x.com/ana_builds/status/9',
    )
    expect(within(row).getByText(ANA.fit)).toBeTruthy()
    expect(screen.getByText(t.personSends)).toBeTruthy()
  })

  it('starts a campaign with a creator from the list', async () => {
    const fetch = serve([])
    mount()
    await screen.findByRole('row', { name: '@ana_builds' })
    fireEvent.change(screen.getByLabelText(t.brief), {
      target: { value: 'One post on agent hosting' },
    })
    fireEvent.click(screen.getByRole('button', { name: t.start }))
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/projects/p1/campaigns',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    const call = fetch.mock.calls.find(
      ([u, i]) => u === '/api/projects/p1/campaigns' && i?.method === 'POST',
    )!
    expect(JSON.parse(String(call[1]!.body))).toEqual({
      creatorId: 'c1',
      brief: 'One post on agent hosting',
    })
  })

  it('moves a campaign to published with the post address, and shows why a step was refused', async () => {
    const fetch = serve([CAMPAIGN])
    mount()
    const row = await screen.findByRole('row', { name: t.campaignOf('@ana_builds') })
    expect(within(row).getByText(t.states.agreed)).toBeTruthy()
    fireEvent.click(within(row).getByRole('button', { name: t.moveTo(t.states.published) }))
    expect((await screen.findByRole('alert')).textContent).toContain('needs the address')
    fireEvent.change(within(row).getByLabelText(t.postUrl), {
      target: { value: 'https://x.com/ana_builds/status/10' },
    })
    fireEvent.click(within(row).getByRole('button', { name: t.moveTo(t.states.published) }))
    await waitFor(() => {
      const patch = fetch.mock.calls.filter(([, i]) => i?.method === 'PATCH').at(-1)!
      expect(JSON.parse(String(patch[1]!.body))).toEqual({
        state: 'published',
        postUrl: 'https://x.com/ana_builds/status/10',
      })
    })
  })
})
