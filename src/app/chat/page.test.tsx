// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatThread, ChatMessage } from 'loopzero-ui'
import { type UIMessage } from 'loopzero/client'

import { Sidebar } from '../components/shell/Sidebar'
import { ConversationsProvider } from '../hooks/use-conversations'
import { en } from '../lib/copy/en'
import { STARTERS, WELCOME_HEADLINE } from '../lib/constants'
import { STORAGE_KEY, upsertConversation } from '../lib/conversations'
import { toRenderable } from '../lib/renderable'
import Page from './page'

/** The page as the layout mounts it: inside the router and the conversation list. */
function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/chat']}>
      <ConversationsProvider>
        <Sidebar onToggle={() => {}} name="owner" plan="owner" onSignOut={() => {}} />
        <Page />
      </ConversationsProvider>
    </MemoryRouter>,
  )
}

const SAVED: UIMessage[] = [
  { id: 'u-0', role: 'user', parts: [{ type: 'text', text: 'Draft the launch email' }] },
  { id: 'a-0', role: 'assistant', parts: [{ type: 'text', text: 'Tell me what is due.' }] },
]

/**
 * Guards the chat page against `loopzero-ui` API drift (issue #80): a fresh scaffold must both
 * type-check AND render. Renders the real React tree in jsdom.
 */
describe('default chat page', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('opens on the welcome screen: one line, the message box and things to try', () => {
    renderApp()
    expect(screen.getByRole('heading', { name: WELCOME_HEADLINE })).toBeDefined()
    expect(screen.getByLabelText('Message')).toBeDefined()
    for (const starter of STARTERS) expect(screen.getByText(starter.title)).toBeDefined()
    expect(screen.getByText(en.menu.noneYet)).toBeDefined()
  })

  it('lists a saved conversation and shows its messages when it is opened', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(upsertConversation([], 'conversation-1', SAVED, 1)),
    )
    const { container } = renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Draft the launch email' }))
    expect(container.querySelector('[data-loopzero-chat-message="user"]')).not.toBeNull()
    expect(container.querySelector('[data-loopzero-chat-message="assistant"]')).not.toBeNull()
    expect(screen.queryByRole('heading', { name: WELCOME_HEADLINE })).toBeNull()
  })

  it('goes back to the welcome screen on New chat', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(upsertConversation([], 'conversation-1', SAVED, 1)),
    )
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Draft the launch email' }))
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
    expect(screen.getByRole('heading', { name: WELCOME_HEADLINE })).toBeDefined()
  })

  it('removes a conversation from the list and from the browser when it is deleted', async () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(upsertConversation([], 'conversation-1', SAVED, 1)),
    )
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderApp()
    fireEvent.keyDown(
      screen.getByRole('button', { name: en.chatRow.options('Draft the launch email') }),
      { key: 'Enter' },
    )
    fireEvent.click(await screen.findByRole('menuitem', { name: en.chatRow.remove }))
    expect(screen.queryByRole('button', { name: 'Draft the launch email' })).toBeNull()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('[]')
  })

  it('a streamed message renders through the conversion the app actually uses', () => {
    // Typed as what `useAgent()` RETURNS, not as what `<ChatMessage>` takes. Those are different
    // types on purpose, and a scaffold that conflated them failed its own typecheck twice
    // (getloopscale/loopzero#80, #396). `toRenderable` is the seam, and this is what exercises it.
    const assistant: UIMessage = {
      id: 'a-0',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Reading src/index.ts', state: 'done' }],
    }
    const { container } = render(
      <ChatThread>
        <ChatMessage message={toRenderable(assistant)} />
      </ChatThread>,
    )
    expect(container.querySelector('[data-slot="chat-message"]')).not.toBeNull()
    expect(container.querySelector('[data-loopzero-chat-message="assistant"]')).not.toBeNull()
  })
})
