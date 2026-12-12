// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider } from '../lib/copy'
import { en } from '../lib/copy/en'
import type { CodeFixView } from '../../shared/panel'
import { CodeFixAttempts, FixPullRequest, latestAttempts } from './FixPullRequest'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const attempt = (over: Partial<CodeFixView>): CodeFixView => ({
  id: 'a1',
  source: 'audit',
  sourceId: 'f1',
  state: 'failed',
  summary: null,
  pullRequestUrl: null,
  error: null,
  createdAt: '2026-12-12T10:00:00.000Z',
  finishedAt: '2026-12-12T10:02:00.000Z',
  ...over,
})

const mount = (pullRequestUrl: string | null, last: CodeFixView | null = null) =>
  render(
    <CopyProvider>
      <CodeFixAttempts attempts={latestAttempts(last ? [last] : [])}>
        <FixPullRequest
          projectId="p1"
          source="audit"
          sourceId="f1"
          pullRequestUrl={pullRequestUrl}
        />
      </CodeFixAttempts>
    </CopyProvider>,
  )

describe('the latest fix attempt of each item', () => {
  it('keeps the newest attempt of each item from a list sorted newest first', () => {
    const newest = attempt({ id: 'a2', state: 'working' })
    const older = attempt({ id: 'a1' })
    const other = attempt({ id: 'b1', sourceId: 'f2' })
    const latest = latestAttempts([newest, older, other])
    expect(latest.get('f1')?.id).toBe('a2')
    expect(latest.get('f2')?.id).toBe('b1')
  })
})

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

  it('says the last attempt failed and why, and keeps the button to try again', () => {
    mount(null, attempt({ error: 'The model gave no answer after 3 attempts.' }))
    const alert = screen.getByRole('alert').textContent
    expect(alert).toContain(en.codeFix.failed)
    expect(alert).toContain(en.codeFix.reasons.noAnswer)
    expect(screen.getByRole('button', { name: en.codeFix.open })).toBeTruthy()
  })

  it('shows a failure reason it does not know as the coding agent wrote it', () => {
    mount(null, attempt({ error: 'The push to main was rejected' }))
    expect(screen.getByRole('alert').textContent).toContain('The push to main was rejected')
  })

  it('says the last attempt found nothing to change, with its summary', () => {
    mount(null, attempt({ state: 'no_change', summary: 'The title is already set' }))
    const status = screen.getByRole('status').textContent
    expect(status).toContain(en.codeFix.noChange)
    expect(status).toContain('The title is already set')
  })

  it('says the agent is on it while the last attempt is still working', () => {
    mount(null, attempt({ state: 'working', finishedAt: null }))
    expect(screen.getByRole('status').textContent).toBe(en.codeFix.asked)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
