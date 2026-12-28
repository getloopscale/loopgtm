// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { AutopilotSwitch } from './AutopilotSwitch'

const BASE = '/api/projects/69144fc7-e7e5-4844-8263-46a63c682e58'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(start: boolean) {
  let on = start
  const puts: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== `${BASE}/autopilot`) return Response.json({}, { status: 404 })
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { autopilot: boolean }
        puts.push(body)
        on = body.autopilot
      }
      return Response.json({ autopilot: on })
    }),
  )
  return puts
}

describe('the autopilot switch', () => {
  it('shows the project off autopilot, and turns it on', async () => {
    const puts = serve(false)
    render(
      <CopyProvider>
        <AutopilotSwitch base={BASE} />
      </CopyProvider>,
    )
    const box = await screen.findByRole('switch', { name: /autopilot/i })
    expect(box.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(box)

    await waitFor(() => expect(box.getAttribute('aria-checked')).toBe('true'))
    expect(puts).toEqual([{ autopilot: true }])
  })

  it('shows a project already on autopilot', async () => {
    serve(true)
    render(
      <CopyProvider>
        <AutopilotSwitch base={BASE} />
      </CopyProvider>,
    )
    const box = await screen.findByRole('switch', { name: /autopilot/i })
    expect(box.getAttribute('aria-checked')).toBe('true')
  })
})
