// Adapted from getloopscale/aifactory (Apache-2.0), src/app/login/page.test.tsx. See NOTICE.
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

describe('the login page in Portuguese', () => {
  it('labels its button and its field in Portuguese', () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
    mount()
    expect(screen.getByRole('button', { name: ptBR.login.submit })).toBeTruthy()
    expect(ptBR.login.submit).toBe('Entrar')
    expect(screen.getByLabelText(ptBR.login.token)).toBeTruthy()
  })
})

describe('signing in', () => {
  it('posts the token with the header LoopZero asks of a change, then opens the app', async () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })))
    vi.stubGlobal('fetch', fetchMock)
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, assign })
    mount()
    fireEvent.change(screen.getByLabelText(en.login.token), { target: { value: 'the-token' } })
    fireEvent.click(screen.getByRole('button', { name: en.login.submit }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/'))
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/panel/login',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ token: 'the-token' }),
        headers: expect.objectContaining({ 'x-loopzero-action': '1' }),
      }),
    )
  })

  it('says why the server refused, and stays on the form', async () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'en')
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'login_refused', message: 'wrong token' }), {
            status: 401,
          }),
      ),
    )
    mount()
    fireEvent.change(screen.getByLabelText(en.login.token), { target: { value: 'nope' } })
    fireEvent.click(screen.getByRole('button', { name: en.login.submit }))
    expect((await screen.findByRole('alert')).textContent).toBe('wrong token')
    expect(screen.getByRole('button', { name: en.login.submit })).toBeDefined()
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
    expect(screen.getByRole('alert').textContent).toBe(en.login.githubErrors.github_not_allowed)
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
