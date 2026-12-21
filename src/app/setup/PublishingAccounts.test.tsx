// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProjectView, PublishingAccountsView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { PublishingAccounts } from './PublishingAccounts'

const PROJECT: ProjectView = {
  id: 'p',
  name: 'Acme',
  siteUrl: 'https://acme.example/',
  createdAt: '2026-12-02T00:00:00Z',
  role: 'owner',
  team: true,
  language: 'en',
  linkedinLanguage: null,
  linkedinArticleSummaries: false,
  linkedinPage: '42',
}

const VIEW: PublishingAccountsView = {
  xConnection: 'acme',
  choices: [
    { handle: 'talon', name: 'Talon', browserAccount: 'someperson', withConnection: false },
  ],
  accounts: [
    {
      platform: 'x',
      name: '@acmedevs',
      url: 'https://x.com/acmedevs',
      via: 'browser',
      profile: 'x-acmedevs',
      bots: [{ name: 'Herald', use: 'posts' }],
      status: 'signed_out',
      lastPost: null,
      fixPath: '/bots?bot=herald',
    },
    {
      platform: 'linkedin',
      name: null,
      url: null,
      via: 'connection',
      profile: null,
      bots: [],
      status: 'blocked',
      lastPost: null,
      fixPath: null,
    },
  ],
}

const HERALD = { handle: 'herald', name: 'Herald', stage: 'launch', preset: true, look: null }

const patches: { url: string; body: unknown }[] = []
beforeEach(() => {
  window.localStorage.setItem(LANGUAGE_KEY, 'en')
  patches.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        patches.push({ url, body: JSON.parse(String(init.body)) })
        return Response.json({})
      }
      if (url.endsWith('/bots')) return Response.json({ bots: [HERALD] })
      return Response.json(VIEW)
    }),
  )
  render(
    <CopyProvider>
      <PublishingAccounts project={PROJECT} />
    </CopyProvider>,
  )
})
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe('who posts where, on Setup', () => {
  it('names the account and its bot, and links to the sign-in when it dropped', async () => {
    const row = await screen.findByRole('row', { name: 'X @acmedevs' })
    expect(row.textContent).toContain('Herald (posts)')
    expect(row.textContent).toContain('Signed out')
    expect(screen.getByRole('link', { name: 'Sign in again' }).getAttribute('href')).toBe(
      '/bots?bot=herald',
    )
  })

  it('shows the logo of the place and the face of the bot', async () => {
    const row = await screen.findByRole('row', { name: 'X @acmedevs' })
    expect(row.querySelector('[data-platform="x"]')).not.toBeNull()
    await waitFor(() => expect(row.querySelectorAll('td')[2]?.querySelector('svg')).not.toBeNull())
  })

  it('says nothing goes out from the personal LinkedIn profile', async () => {
    const row = await screen.findByRole('row', { name: 'LinkedIn Your personal profile' })
    expect(row.textContent).toContain('Not used')
    expect(row.textContent).toContain('Nobody')
  })

  it('changes the account a bot posts on X as', async () => {
    const select = await screen.findByLabelText('Talon posts on X as')
    fireEvent.change(select, { target: { value: 'connection' } })
    await waitFor(() =>
      expect(patches).toEqual([
        { url: '/api/projects/p/bots/talon', body: { postsWithXConnection: true } },
      ]),
    )
  })
})
