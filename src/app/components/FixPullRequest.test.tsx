// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider } from '../lib/copy'
import { en } from '../lib/copy/en'
import { FixPullRequest } from './FixPullRequest'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const mount = (pullRequestUrl: string | null) =>
  render(
    <CopyProvider>
      <FixPullRequest projectId="p1" source="audit" sourceId="f1" pullRequestUrl={pullRequestUrl} />
    </CopyProvider>,
  )

describe('FixPullRequest', () => {
  it('asks the coding agent for a pull request and says it is on it', async () => {
    const calls: { url: string; body: unknown; csrf?: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit = {}) => {
        calls.push({
          url,
          body: JSON.parse(String(init.body)),
          csrf: (init.headers as Record<string, string>)['x-loopzero-action'],
        })
        return new Response(JSON.stringify({ id: 'x' }), { status: 202 })
      }),
    )
    mount(null)
    fireEvent.click(screen.getByRole('button', { name: en.codeFix.open }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(en.codeFix.asked))
    expect(calls).toEqual([
      { url: '/api/projects/p1/fixes', body: { source: 'audit', sourceId: 'f1' }, csrf: '1' },
    ])
  })

  it('shows why the request failed and lets the owner try again', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'not_found', message: 'No audit item' }), {
            status: 404,
          }),
      ),
    )
    mount(null)
    fireEvent.click(screen.getByRole('button', { name: en.codeFix.open }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('No audit item'))
    expect(screen.getByRole('button', { name: en.codeFix.open })).not.toHaveProperty(
      'disabled',
      true,
    )
  })

  it('links the pull request once it is open, instead of the button', () => {
    mount('https://github.com/o/r/pull/9')
    expect(screen.getByRole('link', { name: en.codeFix.view }).getAttribute('href')).toBe(
      'https://github.com/o/r/pull/9',
    )
    expect(screen.queryByRole('button')).toBeNull()
  })
})
