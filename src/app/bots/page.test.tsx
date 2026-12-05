// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BotMessageView, BotView } from '../../shared/panel'
import { CopyProvider, LANGUAGE_KEY } from '../lib/copy'
import { en } from '../lib/copy/en'

import BotsPage from './page'

const t = en.bots
const PROJECT = { id: 'p1', name: 'LoopScale', siteUrl: 'https://x.test/', createdAt: '' }

function bot(handle: string, name: string, role: string): BotView {
  return {
    id: `b-${handle}`,
    handle,
    name,
    stage: 'trends',
    role,
    voice: 'Curious.',
    instructions: 'Read the news.',
    tools: ['list_projects'],
    tasks: [],
    preset: true,
    enabled: true,
  }
}

const TEAM = [
  bot('scout', 'Scout', 'Finds what your market is talking about'),
  bot('quill', 'Quill', 'Writes the posts'),
]

beforeEach(() => window.localStorage.setItem(LANGUAGE_KEY, 'en'))
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function serve(opts: { messages?: Record<string, BotMessageView[]>; reply?: Response } = {}) {
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json([PROJECT])
    if (url === '/api/projects/p1/bots') return Response.json({ bots: TEAM, tools: [] })
    const m = /^\/api\/projects\/p1\/bots\/([a-z]+)\/messages$/.exec(url)
    if (m && !init?.method) return Response.json({ messages: opts.messages?.[m[1]!] ?? [] })
    if (m && init?.method === 'POST')
      return opts.reply ?? Response.json({ reply: `${m[1]} says hi` })
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

const mount = () =>
  render(
    <MemoryRouter initialEntries={['/bots']}>
      <CopyProvider>
        <BotsPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the bots page', () => {
  it('lists the team with each name, handle and role', async () => {
    serve()
    mount()
    const team = await screen.findByRole('list', { name: t.team })
    expect(within(team).getByText('Scout')).toBeTruthy()
    expect(within(team).getByText('@quill')).toBeTruthy()
    expect(within(team).getByText('Writes the posts')).toBeTruthy()
  })

  it('opens the conversation of the first bot', async () => {
    serve({
      messages: {
        scout: [
          { id: 'm1', role: 'owner', channel: 'app', text: 'Any news?', createdAt: '' },
          { id: 'm2', role: 'bot', channel: 'app', text: 'Three stories.', createdAt: '' },
        ],
      },
    })
    mount()
    const log = await screen.findByRole('log', { name: t.conversation('Scout') })
    await waitFor(() => expect(within(log).getByText('Three stories.')).toBeTruthy())
  })

  it('switches to the bot the owner picks', async () => {
    serve({
      messages: {
        quill: [{ id: 'm1', role: 'bot', channel: 'app', text: 'Draft ready.', createdAt: '' }],
      },
    })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: /Quill/ }))
    const log = await screen.findByRole('log', { name: t.conversation('Quill') })
    await waitFor(() => expect(within(log).getByText('Draft ready.')).toBeTruthy())
  })

  it('sends a message to the open bot and shows its reply', async () => {
    const fetch = serve()
    mount()
    const box = await screen.findByRole('textbox', { name: t.message('Scout') })
    fireEvent.change(box, { target: { value: 'What is new this week?' } })
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            url === '/api/projects/p1/bots/scout/messages' &&
            init?.method === 'POST' &&
            init.body === JSON.stringify({ message: 'What is new this week?' }),
        ),
      ).toBe(true),
    )
    expect(await screen.findByText('scout says hi')).toBeTruthy()
  })

  it('says why the bot could not answer', async () => {
    serve({
      reply: Response.json({ error: 'bot_off', message: '@scout is turned off' }, { status: 409 }),
    })
    mount()
    const box = await screen.findByRole('textbox', { name: t.message('Scout') })
    fireEvent.change(box, { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    expect((await screen.findByRole('alert')).textContent).toContain('@scout is turned off')
  })
})
