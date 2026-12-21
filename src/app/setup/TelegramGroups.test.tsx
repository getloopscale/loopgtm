// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { TelegramGroups, telegramAnchor } from './TelegramGroups'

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
const BASE = `/api/projects/${PROJECT.id}/telegram`
const LINK = 'https://t.me/loopgtm_cmo_bot?startgroup=abc'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve({ configured = true } = {}) {
  let groups = [{ chatId: -100, title: 'Growth', linkedAt: '2026-12-06T16:35:00Z' }]
  const calls: { method: string; url: string }[] = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    calls.push({ method, url })
    if (url === BASE && method === 'GET') {
      return Response.json({
        configured,
        botUsername: configured ? 'loopgtm_cmo_bot' : null,
        groups: configured ? groups : [],
      })
    }
    if (url === `${BASE}/invites` && method === 'POST') {
      return Response.json({ url: LINK, expiresAt: '2026-12-06T18:00:00Z' }, { status: 201 })
    }
    if (url.startsWith(`${BASE}/groups/`) && method === 'DELETE') {
      groups = groups.filter((g) => String(g.chatId) !== url.split('/').at(-1))
      return new Response(null, { status: 204 })
    }
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return calls
}

const renderGroups = () =>
  render(
    <CopyProvider>
      <TelegramGroups project={PROJECT} />
    </CopyProvider>,
  )

describe('the Telegram groups of a project', () => {
  it('lists the linked groups and names the bot people mention', async () => {
    serve()
    renderGroups()
    expect(await screen.findByRole('row', { name: 'Growth' })).toBeTruthy()
    expect(screen.getByText(/mentions @loopgtm_cmo_bot/)).toBeTruthy()
  })

  it('makes a one-time link that opens Telegram, and copies it', async () => {
    const calls = serve()
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    renderGroups()
    await screen.findByRole('row', { name: 'Growth' })
    fireEvent.click(screen.getByRole('button', { name: 'Add to a group' }))
    const open = await screen.findByRole('link', { name: 'Open Telegram' })
    expect(open.getAttribute('href')).toBe(LINK)
    expect(screen.getByLabelText('Invite link').textContent).toBe(LINK)
    expect(screen.getByText(/^Works once, until/)).toBeTruthy()
    expect(calls.some((c) => c.method === 'POST' && c.url === `${BASE}/invites`)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    await screen.findByRole('button', { name: 'Copied' })
    expect(writeText).toHaveBeenCalledWith(LINK)
  })

  it('unlinks a group only after the owner confirms', async () => {
    const calls = serve()
    renderGroups()
    const row = await screen.findByRole('row', { name: 'Growth' })
    fireEvent.click(within(row).getByRole('button', { name: 'Unlink Growth' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    fireEvent.click(within(row).getByRole('button', { name: 'Unlink' }))
    await vi.waitFor(() => expect(screen.queryByRole('row', { name: 'Growth' })).toBeNull())
    expect(calls.some((c) => c.method === 'DELETE' && c.url === `${BASE}/groups/-100`)).toBe(true)
  })

  it('keeps the group when the owner changes their mind', async () => {
    const calls = serve()
    renderGroups()
    const row = await screen.findByRole('row', { name: 'Growth' })
    fireEvent.click(within(row).getByRole('button', { name: 'Unlink Growth' }))
    fireEvent.click(within(row).getByRole('button', { name: 'Keep' }))
    expect(within(row).getByRole('button', { name: 'Unlink Growth' })).toBeTruthy()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('says what is missing when the server has no bot, and offers no link', async () => {
    serve({ configured: false })
    renderGroups()
    expect(await screen.findByText(/TELEGRAM_BOT_TOKEN/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add to a group' })).toBeNull()
  })

  it('scrolls to the block of the project the address names', async () => {
    serve()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    window.location.hash = `#${telegramAnchor(PROJECT.id)}`
    renderGroups()
    await vi.waitFor(() => expect(scroll).toHaveBeenCalled())
    expect(document.getElementById(telegramAnchor(PROJECT.id))).toBeTruthy()
    window.location.hash = ''
  })
})
