// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { TeamRulesDialog } from './TeamRulesDialog'

const BASE = '/api/projects/69144fc7-e7e5-4844-8263-46a63c682e58'
const DEFAULT = '- Deliver complete work, and be proactive.'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(start: string | null) {
  let rules = start
  const puts: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== `${BASE}/team-rules`) return Response.json({}, { status: 404 })
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { rules: string | null }
        puts.push(body)
        rules = body.rules
      }
      return Response.json({
        rules: rules ?? DEFAULT,
        custom: rules !== null,
        defaultRules: DEFAULT,
      })
    }),
  )
  return puts
}

function open(onClose = vi.fn()) {
  render(
    <CopyProvider>
      <TeamRulesDialog base={BASE} onClose={onClose} />
    </CopyProvider>,
  )
  return onClose
}

describe('the team rules window', () => {
  it('shows the default rules when the owner wrote none', async () => {
    serve(null)
    open()
    expect(await screen.findByDisplayValue(DEFAULT)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Use the default' })).toBeNull()
  })

  it("saves the owner's own rules and closes", async () => {
    const puts = serve(null)
    const onClose = open()
    const box = await screen.findByDisplayValue(DEFAULT)
    fireEvent.change(box, { target: { value: 'Ask before each draft.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(puts).toEqual([{ rules: 'Ask before each draft.' }])
  })

  it('goes back to the default rules when the owner had their own', async () => {
    const puts = serve('Ask before each draft.')
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Use the default' }))
    expect(await screen.findByDisplayValue(DEFAULT)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(puts).toEqual([{ rules: null }]))
  })
})
