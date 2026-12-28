// Adapted from getloopscale/loopfactory (Apache-2.0), src/app/login/page.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'
import { ptBR } from '../lib/copy/pt-BR'

import Page from './page'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

const mount = () =>
  render(
    <CopyProvider>
      <Page />
    </CopyProvider>,
  )

describe('the login page', () => {
  it('offers GitHub and Google as the ways in, with no token or password field', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    const { container } = mount()
    expect(screen.getByRole('link', { name: en.login.github })).toBeDefined()
    expect(screen.getByRole('link', { name: en.login.google }).getAttribute('href')).toBe(
      '/api/auth/google',
    )
    expect(container.querySelector('input')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says what LoopGTM is beside the sign in, with a picture of the queue', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    mount()
    expect(screen.getByRole('heading', { level: 1, name: en.login.title })).toBeDefined()
    expect(
      screen.getByRole('heading', { level: 2, name: en.login.headline.replace(/-/g, '\u2011') }),
    ).toBeDefined()
    expect(screen.getByRole('img', { name: en.login.showcase })).toBeDefined()
    for (const point of en.login.points) expect(screen.getByText(point)).toBeDefined()
  })

  it('names the GitHub sign in in Portuguese', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
    mount()
    expect(screen.getByRole('link', { name: ptBR.login.github })).toBeDefined()
  })
})

describe('signing in with GitHub', () => {
  it('offers GitHub first, through the server route that starts it', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    mount()
    expect(screen.getByRole('link', { name: en.login.github }).getAttribute('href')).toBe(
      '/api/auth/github',
    )
  })

  it('says why GitHub did not sign the owner in', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    window.history.replaceState(null, '', '/login?error=github_not_allowed')
    mount()
    expect(screen.getByRole('alert').textContent).toBe(en.login.signInErrors.github_not_allowed)
    window.history.replaceState(null, '', '/login')
  })

  it('says why Google did not sign the owner in', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    window.history.replaceState(null, '', '/login?error=google_not_allowed')
    mount()
    expect(screen.getByRole('alert').textContent).toBe(en.login.signInErrors.google_not_allowed)
    window.history.replaceState(null, '', '/login')
  })

  it('shows nothing for an error code it does not know', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    window.history.replaceState(null, '', '/login?error=<b>made-up</b>')
    mount()
    expect(screen.queryByRole('alert')).toBeNull()
    window.history.replaceState(null, '', '/login')
  })
})
