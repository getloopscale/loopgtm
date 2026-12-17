// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { Connections } from './Connections'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const serve = (connected: boolean, configured = true, platform = 'linkedin') =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json([{ platform, configured, connected, connectPath: `/api/connect/${platform}` }]),
    ),
  )

const show = () =>
  render(
    <CopyProvider>
      <Connections />
    </CopyProvider>,
  )

describe('the social connections on Setup', () => {
  it('offers to connect a platform that is not connected yet', async () => {
    serve(false)
    show()
    const link = await screen.findByRole('link', { name: 'Connect LinkedIn' })
    expect(link.getAttribute('href')).toBe('/api/connect/linkedin')
  })

  it('says a platform is connected and offers to connect it again', async () => {
    serve(true)
    show()
    const row = await screen.findByRole('row', { name: 'LinkedIn' })
    expect(row.textContent).toContain('Connected')
    expect(row.querySelector('[data-platform="linkedin"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'Connect LinkedIn again' })).toBeTruthy()
  })

  it('offers to connect one more TikTok account once one is connected', async () => {
    serve(true, true, 'tiktok')
    show()
    const row = await screen.findByRole('row', { name: 'TikTok' })
    expect(row.querySelector('[data-platform="tiktok"]')).not.toBeNull()
    const link = screen.getByRole('link', { name: 'Connect another TikTok account' })
    expect(link.getAttribute('href')).toBe('/api/connect/tiktok')
  })

  it('says which platform still lacks its app keys', async () => {
    serve(false, false)
    show()
    const row = await screen.findByRole('row', { name: 'LinkedIn' })
    expect(row.textContent).toContain('App keys missing')
    expect(screen.queryByRole('link', { name: 'Connect LinkedIn' })).toBeNull()
  })
})
