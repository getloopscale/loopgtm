// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY, useCopy } from '../lib/copy'

import { ProjectScope } from './ProjectScope'

const project = (id: string, language: 'en' | 'pt-BR') => ({
  id,
  name: `Site ${id}`,
  siteUrl: `https://${id}.example/`,
  language,
  role: 'owner',
  createdAt: '2026-12-02T00:00:00Z',
})

function Heading() {
  const { t } = useCopy()
  return <h1>{t.projects.heading}</h1>
}

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

describe('the language of a project page', () => {
  it('follows the project: a Brazilian Portuguese project turns the interface Portuguese', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([project('br', 'pt-BR')])),
    )
    render(
      <MemoryRouter>
        <CopyProvider>
          <ProjectScope label="x" empty="none">
            {() => <Heading />}
          </ProjectScope>
        </CopyProvider>
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: 'Projetos' }, { timeout: 10_000 }),
    ).toBeTruthy()
  })

  it('stays in English for an English project', async () => {
    window.localStorage.setItem(LANGUAGE_KEY, 'pt-BR')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json([project('us', 'en')])),
    )
    render(
      <MemoryRouter>
        <CopyProvider>
          <ProjectScope label="x" empty="none">
            {() => <Heading />}
          </ProjectScope>
        </CopyProvider>
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: 'Projects' }, { timeout: 10_000 }),
    ).toBeTruthy()
  })
})
