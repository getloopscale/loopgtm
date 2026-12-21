// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import { SignupSource } from './SignupSource'

const c = en.signupSource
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
const PATH = `/api/projects/${PROJECT.id}/signups`
const D1 = '3f1c2a4e-5b6d-4e7f-8a9b-0c1d2e3f4a5b'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(start: string | null, refuse?: string) {
  let databaseId = start
  const writes: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url !== PATH) return Response.json({ message: 'no route' }, { status: 404 })
      if (init?.method === 'PUT') {
        if (refuse) return Response.json({ message: refuse }, { status: 400 })
        const body = JSON.parse(String(init.body)) as { databaseId: string | null }
        writes.push(body)
        databaseId = body.databaseId
      }
      return Response.json({ databaseId })
    }),
  )
  return writes
}

const mount = () =>
  render(
    <CopyProvider>
      <SignupSource project={PROJECT} />
    </CopyProvider>,
  )

describe('the sign up source on Setup', () => {
  it('says the project has no sign up source yet', async () => {
    serve(null)
    mount()
    expect(await screen.findByText(c.none)).toBeDefined()
  })

  it('saves the D1 database the sign ups are read from', async () => {
    const writes = serve(null)
    mount()
    await screen.findByText(c.none)
    fireEvent.change(screen.getByRole('textbox', { name: c.label }), {
      target: { value: ` ${D1} ` },
    })
    fireEvent.click(screen.getByRole('button', { name: c.save }))
    expect(await screen.findByText(c.current(D1))).toBeDefined()
    expect(writes).toEqual([{ databaseId: D1 }])
  })

  it('disconnects the sign up source', async () => {
    const writes = serve(D1)
    mount()
    fireEvent.click(await screen.findByRole('button', { name: c.clear }))
    expect(await screen.findByText(c.none)).toBeDefined()
    expect(writes).toEqual([{ databaseId: null }])
  })

  it('shows why the server refused an ID, and keeps the source as it was', async () => {
    serve(null, 'databaseId: Invalid UUID')
    mount()
    await screen.findByText(c.none)
    fireEvent.change(screen.getByRole('textbox', { name: c.label }), {
      target: { value: 'not-an-id' },
    })
    fireEvent.click(screen.getByRole('button', { name: c.save }))
    await waitFor(() => expect(screen.getByText(/Invalid UUID/)).toBeDefined())
    expect(screen.getByText(c.none)).toBeDefined()
  })
})
