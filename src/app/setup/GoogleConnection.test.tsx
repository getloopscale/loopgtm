// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { GoogleConnection } from './GoogleConnection'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const serve = (status: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      expect(url).toContain('/api/google/status')
      return Response.json(status)
    }),
  )

const show = () =>
  render(
    <CopyProvider>
      <GoogleConnection />
    </CopyProvider>,
  )

const ALL = { searchConsole: true, analytics: true, ads: true }

describe('the Google connection on Setup', () => {
  it('offers to connect Google when it is not connected', async () => {
    serve({ state: 'not_connected', connectPath: '/api/connect/google' })
    show()
    const link = await screen.findByRole('link', { name: 'Connect Google' })
    expect(link.getAttribute('href')).toBe('/api/connect/google')
  })

  it('always offers to connect again once connected, with each permission granted', async () => {
    serve({ state: 'connected', connectPath: '/api/connect/google', permissions: ALL })
    show()
    expect(await screen.findByRole('link', { name: 'Connect Google again' })).toBeTruthy()
    expect(screen.getByRole('row', { name: 'Google Ads' }).textContent).toContain('Granted')
    expect(screen.queryByText('A permission is missing')).toBeNull()
  })

  it('warns that Google has to be connected again when a permission is missing', async () => {
    serve({
      state: 'connected',
      connectPath: '/api/connect/google',
      permissions: { ...ALL, ads: false },
    })
    show()
    const row = await screen.findByRole('row', { name: 'Google Ads' })
    expect(row.textContent).toContain('Missing')
    expect(screen.getByText('A permission is missing')).toBeTruthy()
    expect(screen.getByText(/Connect Google again to grant Google Ads\./)).toBeTruthy()
  })

  it('shows why the connection could not be checked and still offers to connect again', async () => {
    serve({
      state: 'failed',
      connectPath: '/api/connect/google',
      error: 'Google token info failed (400): invalid_token',
    })
    show()
    expect(await screen.findByText(/invalid_token/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Connect Google again' })).toBeTruthy()
  })

  it('names the missing server keys when the OAuth client is not configured', async () => {
    serve({ state: 'not_configured', missing: ['GOOGLE_OAUTH_CLIENT_ID'] })
    show()
    expect(await screen.findByText(/GOOGLE_OAUTH_CLIENT_ID/)).toBeTruthy()
    expect(screen.queryByRole('link')).toBeNull()
  })
})
