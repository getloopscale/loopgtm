// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/components/shell/TopBar.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { builtinThemes, ThemeProvider } from 'loopzero-ui'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../../lib/copy'
import { en } from '../../lib/copy/en'
import { ptBR } from '../../lib/copy/pt-BR'
import { WidthContext } from '../../lib/media'

import { inWork, TopBar } from './TopBar'

let t = ptBR
beforeEach(() => {
  window.localStorage.clear()
  window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
  t = ptBR
})
afterEach(cleanup)

function Frame({ path = '/', children }: { path?: string; children: ReactNode }) {
  return (
    <CopyProvider>
      <ThemeProvider themes={builtinThemes} defaultTheme="loopscale" defaultMode="dark">
        <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
      </ThemeProvider>
    </CopyProvider>
  )
}

const mount = (path: string) =>
  render(
    <Frame path={path}>
      <TopBar />
    </Frame>,
  )

describe('inWork', () => {
  it('is false for the chat, true for everything else', () => {
    expect(inWork('/chat')).toBe(false)
    for (const path of ['/', '/projects', '/strategy', '/setup', '/projects/abc'])
      expect(inWork(path)).toBe(true)
  })
})

describe('the bar on top', () => {
  it('selects the tab of where the owner is', () => {
    mount('/chat')
    expect(screen.getByRole('tab', { name: t.topBar.chat }).getAttribute('aria-selected')).toBe(
      'true',
    )
    expect(screen.getByRole('tab', { name: t.topBar.work }).getAttribute('aria-selected')).toBe(
      'false',
    )
    cleanup()
    mount('/setup')
    expect(screen.getByRole('tab', { name: t.topBar.work }).getAttribute('aria-selected')).toBe(
      'true',
    )
  })

  it('leads the chat tab to the chat and the work tab to the overview', () => {
    mount('/chat')
    expect(screen.getByRole('tab', { name: t.topBar.chat }).getAttribute('href')).toBe('/chat')
    expect(screen.getByRole('tab', { name: t.topBar.work }).getAttribute('href')).toBe('/')
  })

  it('says where the owner is, as the names of the menu', () => {
    mount('/setup')
    const where = screen.getByRole('navigation', { name: t.topBar.where })
    expect(where.textContent).toBe(`${t.menu.groups.workspace}${t.places.setup}`)
    cleanup()
    mount('/strategy')
    expect(screen.getByRole('navigation', { name: t.topBar.where }).textContent).toBe(
      `${t.menu.groups.workspace}${t.places.strategy}`,
    )
    cleanup()
    mount('/calendar')
    expect(screen.getByRole('navigation', { name: t.topBar.where }).textContent).toBe(
      `${t.menu.groups.workspace}${t.places.calendar}`,
    )
    cleanup()
    mount('/automations')
    expect(screen.getByRole('navigation', { name: t.topBar.where }).textContent).toBe(
      `${t.menu.groups.workspace}${t.places.automations}`,
    )
    cleanup()
    mount('/')
    expect(screen.getByRole('navigation', { name: t.topBar.where }).textContent).toBe(
      `${t.menu.groups.workspace}${t.places.overview}`,
    )
    cleanup()
    mount('/chat')
    expect(screen.queryByRole('navigation', { name: t.topBar.where })).toBeNull()
  })

  it('switches between light and dark', () => {
    mount('/')
    fireEvent.click(screen.getByRole('button', { name: t.topBar.lightTheme }))
    expect(screen.getByRole('button', { name: t.topBar.darkTheme })).toBeDefined()
  })
})

describe('the language switch', () => {
  it('switches the text of the bar and keeps the choice in localStorage', () => {
    mount('/')
    expect(screen.getByRole('button', { name: ptBR.topBar.lightTheme })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: ptBR.topBar.switchLanguage }))
    expect(window.localStorage.getItem(LANGUAGE_KEY)).toBe('en')
    expect(screen.getByRole('button', { name: en.topBar.lightTheme })).toBeDefined()
    expect(screen.getByRole('button', { name: en.topBar.switchLanguage })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: en.topBar.switchLanguage }))
    expect(window.localStorage.getItem(LANGUAGE_KEY)).toBe('pt-BR')
  })
})

describe('the work tab', () => {
  it('has a Portuguese name of its own', () => {
    mount('/projects')
    expect(ptBR.topBar.work).not.toBe(en.topBar.work)
    expect(screen.getByRole('tab', { name: ptBR.topBar.work })).toBeDefined()
  })
})

describe('the bar on a phone', () => {
  it('has a menu button that asks the shell to open the menu, and has none when wide', () => {
    const onMenu = vi.fn()
    const bar = (width: 'compact' | 'expanded') => (
      <Frame>
        <WidthContext.Provider value={width}>
          <TopBar onMenu={onMenu} />
        </WidthContext.Provider>
      </Frame>
    )
    const wide = render(bar('expanded'))
    expect(screen.queryByRole('button', { name: ptBR.topBar.openMenu })).toBeNull()
    wide.unmount()
    render(bar('compact'))
    fireEvent.click(screen.getByRole('button', { name: ptBR.topBar.openMenu }))
    expect(onMenu).toHaveBeenCalled()
  })
})

describe('the search of the bar', () => {
  it('opens the palette and says the key that does the same', () => {
    const onSearch = vi.fn()
    render(
      <Frame path="/projects">
        <TopBar onSearch={onSearch} />
      </Frame>,
    )
    const button = screen.getByRole('button', { name: t.palette.open })
    expect(button.textContent).toContain(t.palette.key)
    fireEvent.click(button)
    expect(onSearch).toHaveBeenCalledOnce()
  })

  it('is not there for a page that has no palette', () => {
    mount('/projects')
    expect(screen.queryByRole('button', { name: t.palette.open })).toBeNull()
  })
})
