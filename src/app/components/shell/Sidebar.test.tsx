// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/Sidebar.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { UIMessage } from 'loopzero/client'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConversationsProvider } from '../../hooks/use-conversations'
import { CopyProvider, LANGUAGE_KEY } from '../../lib/copy'
import { en } from '../../lib/copy/en'
import { STORAGE_KEY, upsertConversation, type Conversation } from '../../lib/conversations'

import { filterChats, initials, Sidebar } from './Sidebar'
import type { SetupAttention } from './SetupCount'

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_KEY, 'en')
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const said = (id: string, text: string): UIMessage[] => [
  { id: `u-${id}`, role: 'user', parts: [{ type: 'text', text }] },
]

function save(...chats: [string, string][]) {
  let list: Conversation[] = []
  chats.forEach(([id, text], i) => (list = upsertConversation(list, id, said(id, text), i + 1)))
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
}

const Where = () => <p aria-label="where">{useLocation().pathname}</p>

const mount = (path = '/projects', setup?: SetupAttention) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <CopyProvider>
        <ConversationsProvider>
          <Sidebar onToggle={vi.fn()} name="paulo" plan="owner" onSignOut={vi.fn()} setup={setup} />
        </ConversationsProvider>
      </CopyProvider>
      <Where />
    </MemoryRouter>,
  )

describe('the places of the menu', () => {
  it('are the ones that work today, in order, and mark the page the owner is on', () => {
    mount('/projects')
    const links = within(screen.getByRole('navigation', { name: en.menu.main })).getAllByRole(
      'link',
    )
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/',
      '/projects',
      '/bots',
      '/meetings',
      '/strategy',
      '/brand',
      '/queue',
      '/calendar',
      '/seo',
      '/geo',
      '/analytics',
      '/influencers',
      '/videos',
      '/automations',
      '/setup',
    ])
    expect(links[1]?.getAttribute('aria-current')).toBe('page')
    expect(links[0]?.getAttribute('aria-current')).toBeNull()
  })

  it('carry the name LoopGTM at the top', () => {
    mount()
    expect(screen.getByText('LoopGTM')).toBeDefined()
  })

  it('lead home to the overview from the name at the top', () => {
    mount('/setup')
    expect(screen.getByRole('link', { name: 'LoopGTM' }).getAttribute('href')).toBe('/')
  })
})

describe('the setup entry of the menu', () => {
  const entry = () => screen.getByRole('link', { name: new RegExp(`^${en.places.setup}`) })

  it('shows no count when nothing needs attention', () => {
    mount()
    expect(entry().textContent).toBe(en.places.setup)
    expect(entry().getAttribute('aria-label')).toBeNull()
  })

  it('shows the count in the destructive tone, named in words', () => {
    mount('/projects', { count: 2 })
    expect(entry().textContent).toContain('2')
    expect(entry().querySelector('[data-tone="destructive"]')).not.toBeNull()
    expect(entry().getAttribute('aria-label')).toContain(en.menu.setupNeedsAttention(2))
  })
})

describe('the chats of the menu', () => {
  it('says there is none yet, and marks New chat on the empty chat', () => {
    mount('/chat')
    expect(screen.getByText(en.menu.noneYet)).toBeDefined()
    expect(screen.getByRole('button', { name: en.menu.newChat }).getAttribute('aria-current')).toBe(
      'page',
    )
  })

  it('lists the saved chats, newest first, and opens one on the chat page', () => {
    save(['a', 'Plan the launch'], ['b', 'Write the post'])
    mount('/setup')
    const titles = screen
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((text) => text === 'Plan the launch' || text === 'Write the post')
    expect(titles).toEqual(['Write the post', 'Plan the launch'])
    fireEvent.click(screen.getByRole('button', { name: 'Plan the launch' }))
    expect(screen.getByLabelText('where').textContent).toBe('/chat')
    expect(
      screen.getByRole('button', { name: 'Plan the launch' }).getAttribute('aria-current'),
    ).toBe('page')
    expect(
      screen.getByRole('button', { name: en.menu.newChat }).getAttribute('aria-current'),
    ).toBeNull()
  })

  it('filters the chats from the search box, and says when none matches', () => {
    save(['a', 'Plan the launch'], ['b', 'Write the post'])
    mount()
    fireEvent.click(screen.getByRole('button', { name: en.menu.searchChats }))
    const box = screen.getByLabelText(en.menu.searchInChats)
    fireEvent.change(box, { target: { value: 'LAUNCH' } })
    expect(screen.getByRole('button', { name: 'Plan the launch' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Write the post' })).toBeNull()
    fireEvent.change(box, { target: { value: 'nothing like it' } })
    expect(screen.getByText(en.menu.noneFound)).toBeDefined()
  })

  it('deletes a chat after the owner confirms, and keeps it when they do not', async () => {
    save(['a', 'Plan the launch'])
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    mount()
    const remove = async () => {
      fireEvent.keyDown(
        screen.getByRole('button', { name: en.chatRow.options('Plan the launch') }),
        { key: 'Enter' },
      )
      fireEvent.click(await screen.findByRole('menuitem', { name: en.chatRow.remove }))
    }
    await remove()
    expect(confirm).toHaveBeenCalledWith(en.chatRow.confirmRemove('Plan the launch'))
    expect(screen.getByRole('button', { name: 'Plan the launch' })).toBeDefined()
    confirm.mockReturnValue(true)
    await remove()
    expect(screen.queryByRole('button', { name: 'Plan the launch' })).toBeNull()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('[]')
  })
})

describe('filterChats', () => {
  const chats = [
    { id: 'a', title: 'Plan the launch', updatedAt: 1, thread: [] },
    { id: 'b', title: 'Write the post', updatedAt: 2, thread: [] },
  ]
  it('keeps every chat for an empty search, and matches words in any case', () => {
    expect(filterChats(chats, '  ')).toBe(chats)
    expect(filterChats(chats, 'POST').map((c) => c.id)).toEqual(['b'])
  })
})

describe('the initials in the account button', () => {
  it('take the first and last name, or the first two letters of one word', () => {
    expect(initials('Ada Lovelace')).toBe('AL')
    expect(initials('Paulo Henrique Vieira Nascimento')).toBe('PN')
    expect(initials('owner')).toBe('OW')
    expect(initials('  ')).toBe('')
  })
})
