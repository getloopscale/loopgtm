// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/Rail.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConversationsProvider } from '../../hooks/use-conversations'
import { CopyProvider, LANGUAGE_KEY } from '../../lib/copy'
import { en } from '../../lib/copy/en'
import { ptBR } from '../../lib/copy/pt-BR'

import { Rail } from './Rail'
import type { SetupAttention } from './SetupCount'

// The tests read their expected text from the dictionary of the language they run in.
let t = ptBR
beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
  t = ptBR
})
afterEach(cleanup)

const Where = () => <p aria-label="where">{useLocation().pathname}</p>

function mount(path = '/projects', over: { setup?: SetupAttention } = {}) {
  const props = {
    onExpand: vi.fn(),
    name: 'paulo',
    onSignOut: vi.fn(),
    ...over,
  }
  render(
    <MemoryRouter initialEntries={[path]}>
      <CopyProvider>
        <ConversationsProvider>
          <Rail {...props} />
        </ConversationsProvider>
      </CopyProvider>
      <Where />
    </MemoryRouter>,
  )
  return props
}

describe('the folded menu', () => {
  it('has the places of the open menu in the same order, each named for the screen reader', () => {
    mount()
    for (const name of [t.menu.show, t.menu.newChat, t.menu.searchChats, t.menu.account])
      expect(screen.getByRole('button', { name })).toBeDefined()
    const places: [string, string][] = [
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
    ]
    const links = within(screen.getByRole('navigation')).getAllByRole('link')
    expect(links.map((l) => [l.getAttribute('aria-label'), l.getAttribute('href')])).toEqual(places)
  })

  it('says the name of an item beside it when it takes the focus', async () => {
    mount()
    fireEvent.focus(screen.getByRole('link', { name: t.places.setup }))
    expect((await screen.findByRole('tooltip')).textContent).toBe(t.places.setup)
  })

  it('brings the whole menu back from the logo', () => {
    const props = mount()
    fireEvent.click(screen.getByRole('button', { name: t.menu.show }))
    expect(props.onExpand).toHaveBeenCalledTimes(1)
    expect(props.onExpand.mock.calls.every(([search]) => search === undefined)).toBe(true)
  })

  it('opens the menu with the search box when search is pressed', () => {
    const props = mount()
    fireEvent.click(screen.getByRole('button', { name: t.menu.searchChats }))
    expect(props.onExpand).toHaveBeenCalledWith(true)
  })

  it('starts a new chat from the strip, without opening the menu', () => {
    const props = mount('/setup')
    fireEvent.click(screen.getByRole('button', { name: t.menu.newChat }))
    expect(screen.getByLabelText('where').textContent).toBe('/chat')
    expect(props.onExpand).not.toHaveBeenCalled()
  })

  it('marks the place the owner is in, and only that one', () => {
    mount('/setup')
    expect(screen.getByRole('link', { name: t.places.setup }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(screen.getByRole('link', { name: t.places.setup }).className).toContain('font-medium')
    expect(
      screen.getByRole('link', { name: t.places.projects }).getAttribute('aria-current'),
    ).toBeNull()
    expect(
      screen.getByRole('button', { name: t.menu.newChat }).getAttribute('aria-current'),
    ).toBeNull()
  })

  it('marks the place for a page inside it, and "Novo chat" only on the chat', () => {
    mount('/projects/abc')
    expect(screen.getByRole('link', { name: t.places.projects }).getAttribute('aria-current')).toBe(
      'page',
    )
    cleanup()
    mount('/chat')
    expect(screen.getByRole('button', { name: t.menu.newChat }).getAttribute('aria-current')).toBe(
      'page',
    )
    for (const name of [t.places.projects, t.places.setup]) {
      expect(screen.getByRole('link', { name }).getAttribute('aria-current')).toBeNull()
    }
  })

  it('signs out from the account at the bottom', async () => {
    const props = mount()
    fireEvent.keyDown(screen.getByRole('button', { name: t.menu.account }), { key: 'Enter' })
    fireEvent.click(await screen.findByRole('menuitem', { name: t.menu.signOut }))
    expect(props.onSignOut).toHaveBeenCalled()
  })

  it('speaks English when the language is English', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    t = en
    mount()
    for (const name of [t.menu.show, t.menu.newChat, t.menu.searchChats, t.menu.account])
      expect(screen.getByRole('button', { name })).toBeDefined()
    for (const name of [t.places.projects, t.places.setup])
      expect(screen.getByRole('link', { name })).toBeDefined()
    expect(screen.queryByRole('link', { name: ptBR.places.projects })).toBeNull()
  })
})

describe('the setup icon of the folded menu', () => {
  it('shows no mark when nothing needs attention', () => {
    mount('/projects')
    const link = screen.getByRole('link', { name: t.places.setup })
    expect(link.textContent).toBe('')
    expect(link.querySelector('[data-tone]')).toBeNull()
  })

  it('marks it in the destructive tone, and names the count in words', () => {
    mount('/projects', { setup: { count: 2 } })
    const link = screen.getByRole('link', {
      name: `${t.places.setup}, ${t.menu.setupNeedsAttention(2)}`,
    })
    // The count is in the name and in the tooltip; on the icon it is a mark in the tone.
    expect(link.textContent).toBe('')
    expect(link.querySelector('[data-tone="destructive"]')).not.toBeNull()
  })
})
