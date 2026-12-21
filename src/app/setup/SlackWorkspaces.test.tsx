// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { SlackWorkspaces, slackAnchor } from './SlackWorkspaces'

const PROJECT = {
  id: '69144fc7-e7e5-4844-8263-46a63c682e58',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en' as const,
  linkedinLanguage: null,
  linkedinPage: null,
  linkedinArticleSummaries: true,
  role: 'owner' as const,
  team: true,
  createdAt: '2026-12-02T00:00:00Z',
}
const BASE = `/api/projects/${PROJECT.id}/slack`
const CONNECT = `/api/connect/slack?project=${PROJECT.id}`

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

function serve({ configured = true } = {}) {
  let workspaces = [
    {
      teamId: 'T1',
      name: 'Acme',
      answerChannelId: null as string | null,
      publishChannelId: null as string | null,
      installedAt: '2026-12-06T16:35:00Z',
    },
  ]
  const calls: { method: string; url: string; body?: unknown }[] = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (url === BASE && method === 'GET') {
      return Response.json({
        configured,
        connectPath: CONNECT,
        workspaces: configured ? workspaces : [],
      })
    }
    if (url.startsWith(`${BASE}/workspaces/`) && method === 'DELETE') {
      workspaces = workspaces.filter((w) => w.teamId !== url.split('/').at(-1))
      return new Response(null, { status: 204 })
    }
    if (url.startsWith(`${BASE}/workspaces/`) && method === 'PATCH') {
      const channels = JSON.parse(String(init?.body))
      workspaces = workspaces.map((x) => ({ ...x, ...channels }))
      return new Response(null, { status: 204 })
    }
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return calls
}

const renderBlock = () =>
  render(
    <CopyProvider>
      <SlackWorkspaces project={PROJECT} />
    </CopyProvider>,
  )

describe('the Slack workspaces of a project', () => {
  it('lists the connected workspaces and links "Add to Slack" to the install for this project', async () => {
    serve()

    renderBlock()

    const table = await screen.findByRole('table', { name: 'Connected workspaces' })
    expect(within(table).getByRole('row', { name: 'Acme' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Add to Slack' }).getAttribute('href')).toBe(CONNECT)
  })

  it('says what is missing, with no button, while the Slack app is not set up', async () => {
    serve({ configured: false })

    renderBlock()

    expect(await screen.findByText(/SLACK_CLIENT_ID/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Add to Slack' })).toBeNull()
  })

  it('disconnects a workspace only after the owner confirms', async () => {
    const calls = serve()
    renderBlock()

    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect Acme' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))

    expect(await screen.findByText('No workspace is connected yet.')).toBeTruthy()
    expect(calls).toContainEqual({ method: 'DELETE', url: `${BASE}/workspaces/T1` })
  })

  it('tells the owner how the install went when Slack sends them back to this block', async () => {
    serve()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    window.history.replaceState(null, '', `/setup?slack=connected#${slackAnchor(PROJECT.id)}`)

    renderBlock()

    expect((await screen.findByRole('status')).textContent).toContain('Connected.')
    await vi.waitFor(() => expect(scroll).toHaveBeenCalled())
  })

  it('says nothing about an install that came back to another project', async () => {
    serve()
    window.history.replaceState(null, '', '/setup?slack=failed#slack-another-project')

    renderBlock()

    await screen.findByRole('table')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('locks the team to one channel, and opens it again', async () => {
    const calls = serve()
    renderBlock()
    expect(await screen.findByText('Any channel')).toBeTruthy()

    fireEvent.click(
      screen.getByRole('button', { name: 'Choose the one channel the team answers in on Acme' }),
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Channel ID' }), {
      target: { value: 'C0CQ7RJ4XL2' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Only C0CQ7RJ4XL2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Answer in any channel on Acme' }))
    expect(await screen.findByText('Any channel')).toBeTruthy()
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([
      { method: 'PATCH', url: `${BASE}/workspaces/T1`, body: { answerChannelId: 'C0CQ7RJ4XL2' } },
      { method: 'PATCH', url: `${BASE}/workspaces/T1`, body: { answerChannelId: null } },
    ])
  })

  it('sends the publications to a channel the owner picks', async () => {
    const calls = serve()
    renderBlock()
    expect(await screen.findByText('Your direct messages')).toBeTruthy()

    fireEvent.click(
      screen.getByRole('button', { name: 'Choose the channel publications go to on Acme' }),
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Publishing channel ID' }), {
      target: { value: 'C0CQ7RJ4XL2' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Only C0CQ7RJ4XL2')).toBeTruthy()
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([
      { method: 'PATCH', url: `${BASE}/workspaces/T1`, body: { publishChannelId: 'C0CQ7RJ4XL2' } },
    ])
  })

  it('refuses a channel name in place of an ID, with no request', async () => {
    const calls = serve()
    renderBlock()

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'Choose the one channel the team answers in on Acme',
      }),
    )
    fireEvent.change(screen.getByRole('textbox', { name: 'Channel ID' }), {
      target: { value: '#gtm-1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect((await screen.findByRole('alert')).textContent).toMatch(/not a channel ID/)
    expect(calls.filter((c) => c.method === 'PATCH')).toEqual([])
  })
})
