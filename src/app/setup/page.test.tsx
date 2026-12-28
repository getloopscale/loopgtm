// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { ptBR } from '../lib/copy/pt-BR'

import SetupPage from './page'

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const PROJECT = {
  id: 'p',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  createdAt: '2026-12-02T00:00:00Z',
}

function serve(connected: boolean, projects: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/panel/chatgpt')
        return new Response(JSON.stringify({ connected, login: { status: 'idle' } }))
      if (url === '/api/projects') return new Response(JSON.stringify(projects))
      return new Response('{}', { status: 404 })
    }),
  )
}

const mount = () =>
  render(
    <MemoryRouter>
      <CopyProvider>
        <SetupPage />
      </CopyProvider>
    </MemoryRouter>,
  )

const rowOf = (label: string) => screen.getByText(label).closest('li') as HTMLElement

describe('the setup page', () => {
  it('names each missing part and gives the way to fix it', async () => {
    serve(false, [])
    mount()
    await waitFor(() => expect(screen.getByText(en.setup.notReadyTitle)).toBeDefined())
    const chatgpt = rowOf(en.setup.items.chatgpt.label)
    expect(within(chatgpt).getByText(en.setup.status.missing)).toBeDefined()
    expect(within(chatgpt).getByText(en.setup.items.chatgpt.missing)).toBeDefined()
    expect(within(chatgpt).getByRole('button', { name: en.chatgpt.connect })).toBeDefined()
    const project = rowOf(en.setup.items.project.label)
    expect(within(project).getByText(en.setup.items.project.missing)).toBeDefined()
    expect(
      within(project).getByRole('link', { name: en.setup.items.project.link }).getAttribute('href'),
    ).toBe('/projects')
  })

  it('says it is ready, and offers no fix, when ChatGPT is connected and a project exists', async () => {
    serve(true, [PROJECT])
    mount()
    await waitFor(() => expect(screen.getByText(en.setup.readyDescription)).toBeDefined())
    // The notice and the two items say the same word.
    expect(screen.getAllByText(en.setup.readyTitle)).toHaveLength(3)
    expect(screen.queryByRole('button', { name: en.chatgpt.connect })).toBeNull()
    expect(screen.queryByRole('link', { name: en.setup.items.project.link })).toBeNull()
  })

  it('speaks Portuguese', async () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
    serve(true, [])
    mount()
    await waitFor(() => expect(screen.getByText(ptBR.setup.notReadyTitle)).toBeDefined())
    expect(screen.getByRole('heading', { name: ptBR.setup.title })).toBeDefined()
    expect(screen.getByText(ptBR.setup.items.project.missing)).toBeDefined()
  })
})
