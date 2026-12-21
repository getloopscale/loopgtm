// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import { SiteRepository } from './SiteRepository'

const c = en.siteRepository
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
const PATH = `/api/projects/${PROJECT.id}/site-repo`
const INSTALL = 'https://github.com/apps/loopgtm/installations/new'

type Repo = { owner: string; name: string; base: string }

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(start: Repo | null, opts: { refuse?: string; configured?: boolean } = {}) {
  let repo = start
  const writes: unknown[] = []
  const configured = opts.configured ?? true
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `${PATH}/reachable`) {
        return Response.json({
          configured,
          installUrl: configured ? INSTALL : null,
          truncated: false,
          repos: configured
            ? [
                { owner: 'getloopscale', name: 'website', defaultBranch: 'main', private: false },
                { owner: 'acme', name: 'site', defaultBranch: 'trunk', private: true },
              ]
            : [],
        })
      }
      if (url !== PATH) return Response.json({ message: 'no route' }, { status: 404 })
      if (init?.method === 'PUT') {
        if (opts.refuse) return Response.json({ message: opts.refuse }, { status: 422 })
        const body = JSON.parse(String(init.body)) as { repo: Repo | null }
        writes.push(body)
        repo = body.repo
      }
      return Response.json({ repo, installUrl: configured ? INSTALL : null })
    }),
  )
  return writes
}

const mount = () =>
  render(
    <CopyProvider>
      <SiteRepository project={PROJECT} />
    </CopyProvider>,
  )

describe('the repository of a project on Setup', () => {
  it('says no repository is connected, with the link that installs the App', async () => {
    serve(null)
    mount()

    expect(await screen.findByText(c.none)).toBeDefined()
    expect(screen.getByRole('link', { name: c.install }).getAttribute('href')).toBe(INSTALL)
  })

  it('connects a repository picked from the ones the App reaches, into its default branch', async () => {
    const writes = serve(null)
    mount()
    await screen.findByRole('option', { name: 'acme/site' })

    fireEvent.change(screen.getByRole('combobox', { name: c.pick }), {
      target: { value: 'acme/site' },
    })
    fireEvent.click(screen.getByRole('button', { name: c.connect }))

    expect(await screen.findByText(c.current('acme/site', 'trunk'))).toBeDefined()
    expect(writes).toEqual([{ repo: { owner: 'acme', name: 'site', base: 'trunk' } }])
  })

  it('disconnects the repository', async () => {
    const writes = serve({ owner: 'getloopscale', name: 'website', base: 'workspace' })
    mount()

    fireEvent.click(await screen.findByRole('button', { name: c.disconnect }))

    expect(await screen.findByText(c.none)).toBeDefined()
    expect(writes).toEqual([{ repo: null }])
  })

  it('shows why the server refused a repository', async () => {
    serve(null, { refuse: 'The LoopGTM GitHub App is not installed on acme/site.' })
    mount()
    await screen.findByRole('option', { name: 'acme/site' })

    fireEvent.change(screen.getByRole('combobox', { name: c.pick }), {
      target: { value: 'acme/site' },
    })
    fireEvent.click(screen.getByRole('button', { name: c.connect }))

    await waitFor(() => expect(screen.getByText(/not installed on acme\/site/)).toBeDefined())
    expect(screen.getByText(c.none)).toBeDefined()
  })

  it('says the server has no GitHub App when none is set', async () => {
    serve(null, { configured: false })
    mount()

    expect(await screen.findByText(c.noApp)).toBeDefined()
  })
})
