// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { BrowserProfileField } from './BrowserProfileField'

const BASE = '/api/projects/69144fc7-e7e5-4844-8263-46a63c682e58'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve() {
  const patches: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `${BASE}/bots/talon` && init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)))
        return Response.json({})
      }
      return Response.json({}, { status: 404 })
    }),
  )
  return patches
}

function show(value: string | null, onSaved = vi.fn(async () => undefined)) {
  render(
    <CopyProvider>
      <BrowserProfileField base={BASE} handle="talon" value={value} onSaved={onSaved} />
    </CopyProvider>,
  )
  return onSaved
}

describe('the shared browser profile of a bot', () => {
  it('saves the profile the owner names', async () => {
    const patches = serve()
    const onSaved = show(null)

    fireEvent.change(screen.getByRole('textbox', { name: /shared browser profile/i }), {
      target: { value: 'x-acme' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(patches).toEqual([{ browserProfile: 'x-acme' }])
  })

  it("goes back to the bot's own profile when the box is emptied", async () => {
    const patches = serve()
    show('x-acme')

    fireEvent.change(screen.getByRole('textbox', { name: /shared browser profile/i }), {
      target: { value: '' },
    })
    fireEvent.click(screen.getByRole('button', { name: /save profile/i }))

    await waitFor(() => expect(patches).toEqual([{ browserProfile: null }]))
  })
})
