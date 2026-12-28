// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/layout.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RootLayout, { HIDDEN_KEY } from './layout'
import { LANGUAGE_KEY } from './lib/copy'
import { en } from './lib/copy/en'
import { ptBR } from './lib/copy/pt-BR'
import { announceQueueChange } from './lib/queue'

// The setup and the queue are read only once `/api/panel/me` named the owner, so what they show comes
// two reads after the render; under a loaded test run that can take longer than the default second.

// The expected text comes from the dictionary of the language the test runs in.
let t = ptBR

type Calls = { url: string; method: string; csrf?: string }[]

function serve(routes: Record<string, unknown>) {
  const calls: Calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET'
      calls.push({
        url,
        method,
        csrf: (init.headers as Record<string, string> | undefined)?.['x-loopzero-action'],
      })
      const body = routes[`${method} ${url}`]
      return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200 })
    }),
  )
  return calls
}

const PROJECT = {
  id: 'p',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  createdAt: '2026-12-02T00:00:00Z',
}

/** Signed in, ChatGPT connected and one project: nothing waits. */
const ready = {
  'GET /api/panel/me': { owner: true },
  'GET /api/panel/chatgpt': { connected: true, login: { status: 'idle' } },
  'GET /api/projects': [PROJECT],
  'GET /api/queue': [],
  'POST /api/panel/logout': { ok: true },
}

const card = (id: string, status: string) => ({
  draft: { id, status, channel: 'x', agent: 'x', body: `card ${id}` },
  projectName: 'LoopScale',
})

/** Signed in and set up, with two cards waiting and three that wait for nothing. */
const waiting = {
  ...ready,
  'GET /api/queue': [
    card('a', 'draft'),
    card('b', 'failed'),
    card('c', 'draft'),
    card('d', 'needs_check'),
    card('e', 'published'),
  ],
}

/** Signed in, with both setup items missing. */
const fresh = {
  ...ready,
  'GET /api/panel/chatgpt': { connected: false, login: { status: 'idle' } },
  'GET /api/projects': [],
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<RootLayout />}>
          <Route path="/" element={<p>the overview</p>} />
          <Route path="/chat" element={<p>the chat</p>} />
          <Route path="/projects" element={<p>the projects</p>} />
          <Route path="/setup" element={<p>the setup</p>} />
          <Route path="/login" element={<p>the login</p>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
  t = ptBR
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the layout', () => {
  it('shows the menu to the owner, with only the places that work today', async () => {
    serve(ready)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    const places = within(screen.getByRole('navigation', { name: t.menu.main })).getAllByRole(
      'link',
    )
    expect(places.map((l) => [l.textContent, l.getAttribute('href')])).toEqual([
      [t.places.overview, '/'],
      [t.places.projects, '/projects'],
      [t.places.bots, '/bots'],
      [t.places.meetings, '/meetings'],
      [t.places.strategy, '/strategy'],
      [t.places.brand, '/brand'],
      [t.places.queue, '/queue'],
      [t.places.calendar, '/calendar'],
      [t.places.seo, '/seo'],
      [t.places.geo, '/geo'],
      [t.places.analytics, '/analytics'],
      [t.places.influencers, '/influencers'],
      [t.places.videos, '/videos'],
      [t.places.automations, '/automations'],
      [t.places.setup, '/setup'],
    ])
    expect(screen.getByRole('button', { name: t.menu.newChat })).toBeDefined()
  })

  it('counts the setup items that are missing on the Setup entry', async () => {
    serve(fresh)
    renderAt('/projects')
    const name = `${t.places.setup}, ${t.menu.setupNeedsAttention(2)}`
    const link = await screen.findByRole('link', { name })
    expect(link.querySelector('[data-tone="destructive"]')?.textContent).toBe('2')
    const bar = screen.getByRole('contentinfo', { name: t.statusBar.label })
    expect(within(bar).getByRole('link', { name: t.statusBar.projects(0) })).toBeDefined()
    // A missing setup item is not a card: the status bar counts only what waits in the queue.
    expect(within(bar).getByRole('link', { name: t.statusBar.waiting(0) })).toBeDefined()
  })

  it('counts in the status bar only the cards that wait for a decision, and leads to the queue', async () => {
    serve(waiting)
    renderAt('/projects')
    const bar = await screen.findByRole('contentinfo', { name: t.statusBar.label })
    const link = await within(bar).findByRole('link', { name: t.statusBar.waiting(2) })
    expect(link.getAttribute('href')).toBe('/queue')
  })

  it('counts again as soon as a page says it changed a card', async () => {
    const routes: Record<string, unknown> = { ...waiting }
    serve(routes)
    renderAt('/projects')
    const bar = await screen.findByRole('contentinfo', { name: t.statusBar.label })
    await within(bar).findByRole('link', { name: t.statusBar.waiting(2) })
    routes['GET /api/queue'] = [card('a', 'draft')]
    act(() => announceQueueChange())
    expect(await within(bar).findByRole('link', { name: t.statusBar.waiting(1) })).toBeDefined()
  })

  it('shows no count while the setup is fine', async () => {
    serve(ready)
    renderAt('/projects')
    await waitFor(() => expect(screen.getByText(t.statusBar.projects(1))).toBeDefined())
    expect(screen.getByRole('link', { name: t.places.setup }).textContent).toBe(t.places.setup)
    expect(screen.getByText(t.statusBar.waiting(0))).toBeDefined()
  })

  it('marks the item of the menu the owner is in, and "Novo chat" only on the chat', async () => {
    serve(ready)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    const current = () =>
      [...screen.getAllByRole('link'), ...screen.getAllByRole('button')]
        .filter((l) => l.getAttribute('aria-current') === 'page')
        .map((l) => l.textContent)
    expect(current()).toEqual([t.menu.newChat])
    fireEvent.click(screen.getByRole('link', { name: t.places.projects }))
    await waitFor(() => expect(screen.getByText('the projects')).toBeDefined())
    expect(current()).toEqual([t.places.projects])
  })

  it('folds the menu into a strip of icons, remembers it, and brings the menu back', async () => {
    serve(ready)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByRole('link', { name: t.places.projects })).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: t.menu.hide }))
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
    expect(screen.getByRole('complementary', { name: t.menu.folded })).toBeDefined()
    expect(screen.queryByText(t.menu.recent)).toBeNull()
    expect(window.localStorage.getItem(HIDDEN_KEY)).toBe('1')
    expect(HIDDEN_KEY).toBe('loopgtm.menu.hidden')
    fireEvent.click(screen.getByRole('button', { name: t.menu.show }))
    expect(screen.getByRole('complementary', { name: t.menu.label })).toBeDefined()
    expect(screen.getByText(t.menu.recent)).toBeDefined()
    expect(window.localStorage.getItem(HIDDEN_KEY)).toBe('0')
  })

  it("opens the menu with the search box showing when the strip's search is pressed", async () => {
    window.localStorage.setItem(HIDDEN_KEY, '1')
    serve(ready)
    renderAt('/chat')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: t.menu.searchChats })).toBeDefined(),
    )
    fireEvent.click(screen.getByRole('button', { name: t.menu.searchChats }))
    expect(screen.getByLabelText(t.menu.searchInChats)).toBeDefined()
  })

  it('has two tabs, and the second one is selected on the pages of LoopGTM', async () => {
    serve(ready)
    renderAt('/setup')
    await waitFor(() => expect(screen.getByText('the setup')).toBeDefined())
    expect(screen.getByRole('tab', { name: t.topBar.work }).getAttribute('aria-selected')).toBe(
      'true',
    )
    expect(screen.getByRole('tab', { name: t.topBar.chat }).getAttribute('aria-selected')).toBe(
      'false',
    )
  })

  it('sends someone who is not signed in to the login, and shows no menu', async () => {
    serve({ 'GET /api/panel/me': { owner: false } })
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the login')).toBeDefined())
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
    expect(screen.queryByRole('button', { name: t.menu.account })).toBeNull()
    expect(screen.queryByRole('contentinfo', { name: t.statusBar.label })).toBeNull()
  })

  it('shows the login itself without bouncing, and shows loading until it knows who is there', async () => {
    serve({ 'GET /api/panel/me': { owner: false } })
    renderAt('/login')
    await waitFor(() => expect(screen.getByText('the login')).toBeDefined())
    cleanup()

    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise(() => {})),
    )
    renderAt('/chat')
    expect(screen.getByText(t.layout.loading)).toBeDefined()
  })

  it('asks a visitor who is not signed in for nothing but who they are', async () => {
    const calls = serve({ 'GET /api/panel/me': { owner: false } })
    renderAt('/login')
    await waitFor(() => expect(screen.getByText('the login')).toBeDefined())
    await new Promise((settle) => setTimeout(settle, 50))
    expect(calls.map((call) => call.url)).toEqual(['/api/panel/me'])
  })

  it('sends someone already signed in away from the login, to the overview', async () => {
    serve({ ...ready, 'GET /api/panel/me': { owner: true } })
    renderAt('/login')
    await waitFor(() => expect(screen.getByText('the overview')).toBeDefined())
    expect(screen.queryByText('the login')).toBeNull()
  })

  it('shows the name the owner signed in with in the account menu', async () => {
    serve({
      ...ready,
      'GET /api/panel/me': { owner: true, name: 'Ada Lovelace', picture: '/api/panel/avatar' },
    })
    renderAt('/projects')
    const account = await screen.findByRole('button', { name: t.menu.account })
    expect(account.textContent).toContain('Ada Lovelace')
  })

  it('signs out through the server, with the header it asks for, and goes to the login', async () => {
    const calls = serve(ready)
    renderAt('/projects')
    await waitFor(() => expect(screen.getByRole('button', { name: t.menu.account })).toBeDefined())

    fireEvent.keyDown(screen.getByRole('button', { name: t.menu.account }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: t.menu.signOut }))

    await waitFor(() => expect(calls.some((c) => c.url === '/api/panel/logout')).toBe(true))
    expect(calls.find((c) => c.url === '/api/panel/logout')).toMatchObject({
      method: 'POST',
      csrf: '1',
    })
    await waitFor(() => expect(screen.getByText('the login')).toBeDefined())
  })

  it('shows the menu in English and in pt-BR, with the items of each', async () => {
    for (const [language, copy] of [
      ['en', en],
      ['pt-BR', ptBR],
    ] as const) {
      window.localStorage.setItem(LANGUAGE_KEY, language)
      serve(ready)
      renderAt('/chat')
      await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
      for (const name of [copy.places.projects, copy.places.setup])
        expect(screen.getByRole('link', { name })).toBeDefined()
      expect(screen.getByRole('button', { name: copy.menu.newChat })).toBeDefined()
      cleanup()
    }
  })

  it('switches the language from the top bar, and the menu changes with it', async () => {
    serve(ready)
    renderAt('/chat')
    await waitFor(() =>
      expect(screen.getByRole('link', { name: ptBR.places.projects })).toBeDefined(),
    )
    fireEvent.click(screen.getByRole('button', { name: ptBR.topBar.switchLanguage }))
    expect(screen.getByRole('link', { name: en.places.projects })).toBeDefined()
    expect(screen.queryByRole('link', { name: ptBR.places.projects })).toBeNull()
    expect(window.localStorage.getItem(LANGUAGE_KEY)).toBe('en')
  })

  it('opens the palette on Ctrl K for the owner only', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    Element.prototype.scrollIntoView = vi.fn()
    serve(ready)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(await screen.findByPlaceholderText(t.palette.placeholder)).toBeDefined()
  })
})

describe('the owner is told when something waits', () => {
  it('puts the count in the title and a dot on the favicon', async () => {
    serve(waiting)
    renderAt('/chat')
    await waitFor(() => expect(document.title).toBe('(2) LoopGTM'))
    expect(document.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(
      '/favicon-attention.svg',
    )
    cleanup()
    serve(ready)
    renderAt('/chat')
    await waitFor(() => expect(document.title).toBe('LoopGTM'))
    expect(document.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe('/favicon.svg')
  })
})

function widthOf(px: number) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: px >= Number(/min-width: (\d+)px/.exec(query)?.[1]),
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  )
}

describe('the layout on a phone', () => {
  it('shows no menu until the button is pressed, and closes it after a navigation', async () => {
    serve(ready)
    widthOf(390)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
    expect(screen.queryByRole('navigation', { name: t.menu.main })).toBeNull()
    expect(screen.queryByRole('contentinfo', { name: t.statusBar.label })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t.topBar.openMenu }))
    expect(screen.getByRole('complementary', { name: t.menu.label })).toBeDefined()
    fireEvent.click(screen.getByRole('link', { name: t.places.projects }))
    await waitFor(() => expect(screen.getByText('the projects')).toBeDefined())
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
  })

  it('closes the menu on Escape and on a tap outside it', async () => {
    serve(ready)
    widthOf(390)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: t.topBar.openMenu }))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t.topBar.openMenu }))
    fireEvent.click(screen.getByRole('button', { name: t.topBar.closeMenu }))
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
  })

  it('keeps the rail on a tablet and the menu beside the page on a desk', async () => {
    serve(ready)
    widthOf(800)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    expect(screen.queryByRole('button', { name: t.topBar.openMenu })).toBeNull()
    expect(screen.queryByRole('complementary', { name: t.menu.label })).toBeNull()
    expect(screen.getByRole('complementary', { name: t.menu.folded })).toBeDefined()
    cleanup()
    widthOf(1280)
    renderAt('/chat')
    await waitFor(() => expect(screen.getByText('the chat')).toBeDefined())
    expect(screen.getByRole('complementary', { name: t.menu.label })).toBeDefined()
  })
})
