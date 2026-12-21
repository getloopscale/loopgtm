// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'

import { Team } from './Team'

const PROJECT = {
  id: '69144fc7-e7e5-4844-8263-46a63c682e58',
  name: 'LoopScale',
  siteUrl: 'https://www.getloopscale.com/',
  language: 'en' as const,
  linkedinLanguage: null,
  linkedinPage: null,
  linkedinArticleSummaries: true,
  role: 'owner' as const,
  team: true,
  createdAt: '2026-12-02T00:00:00Z',
}

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve() {
  let members = [
    { projectId: PROJECT.id, login: 'ana', role: 'viewer', invitedAt: '2026-12-03T00:00:00Z' },
  ]
  const calls: { method: string; url: string; body?: unknown }[] = []
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    const base = `/api/projects/${PROJECT.id}`
    if (url === `${base}/members` && method === 'GET') return Response.json(members)
    if (url === `${base}/members` && method === 'PUT') {
      members = [
        ...members.filter((m) => m.login !== body.login),
        { projectId: PROJECT.id, ...body, invitedAt: '' },
      ]
      return Response.json(members.at(-1))
    }
    if (url.startsWith(`${base}/members/`) && method === 'DELETE') {
      members = members.filter((m) => m.login !== url.split('/').at(-1))
      return new Response(null, { status: 204 })
    }
    if (url === `${base}/linkedin-language` && method === 'PUT')
      return Response.json({ ...PROJECT, ...body })
    if (url === `${base}/linkedin-article-summaries` && method === 'PUT')
      return Response.json({ ...PROJECT, ...body })
    if (url === `${base}/linkedin-page` && method === 'PUT')
      return Response.json({ ...PROJECT, linkedinPage: '144213261' })
    if (url === `${base}/language` && method === 'PUT')
      return Response.json({ ...PROJECT, ...body })
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return calls
}

const renderTeam = () =>
  render(
    <CopyProvider>
      <Team project={PROJECT} />
    </CopyProvider>,
  )

describe('the team of a project', () => {
  it('lists who was invited and as what', async () => {
    serve()
    renderTeam()
    const row = await screen.findByRole('row', { name: 'ana' })
    expect(row.textContent).toContain('Viewer')
  })

  it('invites a GitHub login as an editor', async () => {
    const calls = serve()
    renderTeam()
    await screen.findByRole('row', { name: 'ana' })
    fireEvent.change(screen.getByLabelText('GitHub login'), { target: { value: 'bruno' } })
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'editor' } })
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }))
    const row = await screen.findByRole('row', { name: 'bruno' })
    expect(row.textContent).toContain('Editor')
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ login: 'bruno', role: 'editor' })
  })

  it('removes a member', async () => {
    const calls = serve()
    renderTeam()
    const row = await screen.findByRole('row', { name: 'ana' })
    fireEvent.click(within(row).getByRole('button', { name: 'Remove ana' }))
    await vi.waitFor(() => expect(screen.queryByRole('row', { name: 'ana' })).toBeNull())
    expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/members/ana'))).toBe(true)
  })

  it('sets the language of the LinkedIn posts apart from the project language', async () => {
    const calls = serve()
    renderTeam()
    fireEvent.change(screen.getByLabelText('LinkedIn posts in'), { target: { value: 'pt-BR' } })
    await vi.waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/linkedin-language'))?.body).toEqual({
        linkedinLanguage: 'pt-BR',
      }),
    )
  })

  it('lets LinkedIn follow the project language again', async () => {
    const calls = serve()
    renderTeam()
    fireEvent.change(screen.getByLabelText('LinkedIn posts in'), { target: { value: '' } })
    await vi.waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/linkedin-language'))?.body).toEqual({
        linkedinLanguage: null,
      }),
    )
  })

  it('sets the LinkedIn company page the bots post on', async () => {
    const calls = serve()
    renderTeam()
    fireEvent.change(screen.getByLabelText('LinkedIn page'), {
      target: { value: 'https://www.linkedin.com/company/144213261/' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save page' }))
    await vi.waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/linkedin-page'))?.body).toEqual({
        linkedinPage: 'https://www.linkedin.com/company/144213261/',
      }),
    )
  })

  it('stops turning every article into a LinkedIn post, so the specialist plans them', async () => {
    const calls = serve()
    renderTeam()
    fireEvent.click(screen.getByLabelText('Turn each published article into a LinkedIn post'))
    await vi.waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/linkedin-article-summaries'))?.body).toEqual({
        linkedinArticleSummaries: false,
      }),
    )
  })

  it('sets the project language', async () => {
    const calls = serve()
    renderTeam()
    await screen.findByRole('row', { name: 'ana' })
    fireEvent.change(screen.getByLabelText('Project language'), { target: { value: 'pt-BR' } })
    await vi.waitFor(() =>
      expect(calls.find((c) => c.url.endsWith('/language'))?.body).toEqual({ language: 'pt-BR' }),
    )
  })
})
