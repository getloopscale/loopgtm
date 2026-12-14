// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { VideoStudio } from './VideoStudio'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

type Answer = { status?: number; body: unknown }

/** Serves GET /api/studio from `state` and answers each write with the next answer. */
function serve(state: { source: string | null }, writes: Answer[] = []) {
  const fetch = vi.fn(async (_path: string, init?: RequestInit) => {
    if (!init?.method || init.method === 'GET') return Response.json(state)
    const next = writes.shift() ?? { body: state }
    return Response.json(next.body, { status: next.status ?? 200 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const show = () =>
  render(
    <CopyProvider>
      <VideoStudio />
    </CopyProvider>,
  )

describe('the video studio on Setup', () => {
  it('sends the pasted token to the server', async () => {
    const fetch = serve({ source: null })
    show()
    fireEvent.change(await screen.findByLabelText('Token ID'), { target: { value: ' ak-1 ' } })
    fireEvent.change(screen.getByLabelText('Token secret'), { target: { value: 'as-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect Modal' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/studio', expect.anything()))
    const put = fetch.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ tokenId: 'ak-1', tokenSecret: 'as-2' })
  })

  it('shows why the server refused a token', async () => {
    serve({ source: null }, [{ status: 422, body: { error: 'refused', message: 'Modal refused' } }])
    show()
    fireEvent.change(await screen.findByLabelText('Token ID'), { target: { value: 'ak-1' } })
    fireEvent.change(screen.getByLabelText('Token secret'), { target: { value: 'as-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect Modal' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Modal refused')
  })

  it('says the studio is on and offers to remove a saved token', async () => {
    serve({ source: 'setup' })
    show()
    expect(await screen.findByText('On, with the Modal token saved here.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove token' })).toBeTruthy()
    expect(screen.queryByLabelText('Token ID')).toBeNull()
  })

  it('says a token in the environment turns it on', async () => {
    serve({ source: 'environment' })
    show()
    expect(
      await screen.findByText("On, with the Modal token in the server's environment."),
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove token' })).toBeNull()
  })
})
