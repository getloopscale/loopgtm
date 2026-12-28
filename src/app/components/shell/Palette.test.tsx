// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/Palette.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { builtinThemes, ThemeProvider } from 'loopzero-ui'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConversationsProvider } from '../../hooks/use-conversations'
import { CopyProvider, LANGUAGE_KEY } from '../../lib/copy'
import { en } from '../../lib/copy/en'
import { ptBR } from '../../lib/copy/pt-BR'
import { STORAGE_KEY, upsertConversation } from '../../lib/conversations'

import { Palette } from './Palette'

beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_KEY, 'en')
  // cmdk scrolls the chosen item into view and watches its list, which jsdom has no way to do.
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const Where = () => <p aria-label="where">{useLocation().pathname}</p>

function mount(open = true) {
  const onOpenChange = vi.fn()
  render(
    <CopyProvider>
      <ThemeProvider themes={builtinThemes} defaultTheme="loopscale" defaultMode="dark">
        <MemoryRouter initialEntries={['/projects']}>
          <ConversationsProvider>
            <Palette open={open} onOpenChange={onOpenChange} />
          </ConversationsProvider>
          <Where />
        </MemoryRouter>
      </ThemeProvider>
    </CopyProvider>,
  )
  return onOpenChange
}

describe('the palette', () => {
  it('asks the server for nothing, open or closed', () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    mount(false)
    expect(screen.queryByPlaceholderText(en.palette.placeholder)).toBeNull()
    cleanup()
    mount(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('lists the places with their keys, and only the places that work', () => {
    mount()
    expect(screen.getByPlaceholderText(en.palette.placeholder)).toBeDefined()
    for (const name of [
      en.places.projects,
      en.places.strategy,
      en.places.queue,
      en.places.calendar,
      en.places.seo,
      en.places.geo,
      en.places.analytics,
      en.places.automations,
      en.places.setup,
      en.places.chat,
    ])
      expect(screen.getByText(name)).toBeDefined()
    expect(screen.getByText('G then P')).toBeDefined()
    expect(screen.getByText('G then D')).toBeDefined()
    expect(screen.getByText('G then Q')).toBeDefined()
    expect(screen.getByText('G then A')).toBeDefined()
    expect(screen.getByText('G then O')).toBeDefined()
    expect(screen.getByText('G then G')).toBeDefined()
    expect(screen.getByText('G then U')).toBeDefined()
    expect(screen.getByText('G then S')).toBeDefined()
  })

  it('goes to the place that was chosen and closes', () => {
    const onOpenChange = mount()
    fireEvent.click(screen.getByText(en.places.setup))
    expect(screen.getByLabelText('where').textContent).toBe('/setup')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('lists a saved conversation and opens it on the chat', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(
        upsertConversation(
          [],
          'c-1',
          [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'Draft the launch post' }] }],
          1,
        ),
      ),
    )
    mount()
    fireEvent.click(screen.getByText('Draft the launch post'))
    expect(screen.getByLabelText('where').textContent).toBe('/chat')
  })

  it('changes the language from its action', async () => {
    mount()
    fireEvent.click(screen.getByText(en.topBar.switchLanguage))
    await waitFor(() => expect(screen.getByPlaceholderText(ptBR.palette.placeholder)).toBeDefined())
  })
})
