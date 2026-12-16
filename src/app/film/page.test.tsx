// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RootLayout from '../layout'
import { en } from '../lib/copy/en'
import { ptBR } from '../lib/copy/pt-BR'

import { acmeThread } from './acme'
import FilmPage from './page'

function open(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<RootLayout />}>
          <Route path="/film" element={<FilmPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

const fetchSpy = vi.fn(() => Promise.reject(new Error('a film scene must not call the server')))

beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy)
  window.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  fetchSpy.mockClear()
  vi.unstubAllGlobals()
})

describe('film scenes', () => {
  it('draws the team with an avatar for each bot and asks the server for nothing', () => {
    open('/film?scene=team&lang=en')

    const team = screen.getByRole('list', { name: en.bots.team })
    expect(within(team).getAllByRole('listitem')).toHaveLength(7)
    expect(team.querySelectorAll('svg[data-mood]')).toHaveLength(7)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('writes the meeting in the language the address asks for', async () => {
    open('/film?scene=meeting&lang=pt-BR')

    expect(screen.getByText(ptBR.meetings.agendas['weekly-diagnosis'])).toBeTruthy()
    await waitFor(() =>
      expect(document.body.textContent).toContain('cadastros vindos do LinkedIn foram de'),
    )
  })

  it('shows the meeting up to the step and the next bot typing', async () => {
    const firstBot = acmeThread('en').findIndex((item) => item.kind === 'bot')

    open(`/film?scene=meeting&lang=en&step=${firstBot + 1}`)

    await waitFor(() =>
      expect(document.body.textContent).toContain('Signups from LinkedIn went from'),
    )
    expect(document.body.textContent).not.toContain('People searching')
    expect(screen.getByRole('status').textContent).toContain('Atlas')
  })

  it('shows the waiting post with its approve button', () => {
    open('/film?scene=queue&lang=en')

    expect(screen.getByRole('button', { name: en.queue.approve })).toBeTruthy()
    expect(screen.getByText(/another blank board/)).toBeTruthy()
  })

  it('names the scenes it knows when the address asks for another', () => {
    open('/film?scene=pricing')

    expect(screen.getByRole('alert').textContent).toContain('team, meeting, queue')
  })
})
