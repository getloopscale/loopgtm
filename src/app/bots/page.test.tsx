// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { BotMessageView, BotRoutineView, BotView, ComputerView } from '../../shared/panel'
import type { TeamDoing } from '../../shared/bot-doing'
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
    look: null,
    browserProfile: null,
    lastMessage: null,
    unread: 0,
  }
}

const TEAM = [
  bot('scout', 'Scout', 'Finds what your market is talking about'),
  bot('quill', 'Quill', 'Writes the posts'),
]

const TEMPLATES = [
  {
    id: 'lens',
    name: 'Lens',
    role: 'Watches your competitors',
    look: { shape: 'round' as const, color: 'sky' as const },
  },
]

/** Whether the page may animate: the letter-by-letter answer runs only when it may. */
function allowMotion(allowed: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !allowed && query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
}

beforeEach(() => {
  window.localStorage.setItem(LANGUAGE_KEY, 'en')
  // Tests read whole answers: written out letter by letter, an answer takes some 17 renders, which
  // under the load of the whole suite outlasted the wait for it (#159). One test below writes out.
  allowMotion(false)
})
afterEach(() => {
  cleanup()
  window.localStorage.clear()
  vi.unstubAllGlobals()
})

function routine(over: Partial<BotRoutineView> = {}): BotRoutineView {
  return {
    id: 'r1',
    botId: 'b-scout',
    instruction: 'Send me the news that matters today.',
    schedule: '0 9 * * 1-5',
    timezone: 'America/Sao_Paulo',
    enabled: true,
    lastFiredAt: null,
    createdAt: '',
    runs: [],
    ...over,
  }
}

function serve(
  opts: {
    messages?: Record<string, BotMessageView[]>
    reply?: Response
    routines?: BotRoutineView[]
    team?: BotView[]
    created?: BotView
    readRefused?: boolean
    computer?: ComputerView
    computerRefused?: boolean
    projects?: object[]
  } = {},
) {
  let computer: ComputerView = opts.computer ?? { state: 'off' }
  let team = opts.team ?? TEAM
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/projects') return Response.json(opts.projects ?? [PROJECT])
    if (url === '/api/projects/p1/bots' && init?.method === 'POST') {
      team = [...team, opts.created!]
      return Response.json(opts.created, { status: 201 })
    }
    if (url === '/api/projects/p1/bots')
      return Response.json({ bots: team, tools: [], templates: TEMPLATES })
    if (/^\/api\/projects\/p1\/bots\/[a-z]+$/.test(url) && init?.method === 'PATCH')
      return Response.json({ ...team[0], ...JSON.parse(String(init.body)) })
    if (/^\/api\/projects\/p1\/bots\/[a-z]+$/.test(url) && init?.method === 'DELETE')
      return Response.json({ deleted: true })
    if (url === '/api/projects/p1/bots/scout/routines' && !init?.method)
      return Response.json({ routines: opts.routines ?? [] })
    if (url.startsWith('/api/projects/p1/bots/scout/routines') && init?.method)
      return Response.json({ ok: true }, { status: init.method === 'POST' ? 201 : 200 })
    if (url === '/api/projects/p1/bots/scout/computer') {
      if (opts.computerRefused) return Response.json({ message: 'owner only' }, { status: 403 })
      if (init?.method === 'POST') {
        const { action } = JSON.parse(String(init.body)) as { action: string }
        computer =
          action === 'stop'
            ? { state: 'off' }
            : action === 'take'
              ? { state: 'owner', viewerUrl: '/computer/vnc.html?view_only=0', since: '' }
              : { state: 'watching', viewerUrl: '/computer/vnc.html?view_only=1', since: '' }
      }
      return Response.json(computer)
    }
    if (/^\/api\/projects\/p1\/bots\/[a-z]+\/read$/.test(url))
      return opts.readRefused
        ? Response.json({ message: 'only the owner can do this' }, { status: 403 })
        : Response.json({ read: true })
    const w = /^\/api\/projects\/p1\/bots\/([a-z]+)\/welcome$/.exec(url)
    if (w && init?.method === 'POST')
      return Response.json({
        reply: `Hi, I am ${w[1]}. What should I watch first?\n\n\`\`\`choices\nPricing\nProduct news\n\`\`\``,
      })
    const m = /^\/api\/projects\/p1\/bots\/([a-z]+)\/messages$/.exec(url)
    if (m && !init?.method) return Response.json({ messages: opts.messages?.[m[1]!] ?? [] })
    if (m && init?.method === 'POST')
      return opts.reply ?? Response.json({ reply: `${m[1]} says hi` })
    return Response.json({ message: 'no route' }, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

/** One message of a conversation sent in the app. */
function message(id: string, role: 'owner' | 'bot', text: string): BotMessageView {
  return { id, role, channel: 'app', fromHandle: null, text, createdAt: '' }
}

/** The body of the first request sent to `url` with `method`, read as JSON. */
function sentBody(fetch: ReturnType<typeof serve>, url: string, method: string): unknown {
  const call = fetch.mock.calls.find(([u, init]) => u === url && init?.method === method)
  return call ? JSON.parse(String(call[1]!.body)) : undefined
}

const mount = (at = '/bots') =>
  render(
    <MemoryRouter initialEntries={[at]}>
      <CopyProvider>
        <BotsPage />
      </CopyProvider>
    </MemoryRouter>,
  )

describe('the bots page', () => {
  it('shows the team of the team project, even when another project is chosen', async () => {
    const fetch = serve({
      projects: [
        { id: 'p2', name: 'LoopZero', siteUrl: 'https://z.test/', createdAt: '', team: false },
        { ...PROJECT, team: true },
      ],
    })
    mount('/bots?project=p2')
    const team = await screen.findByRole('list', { name: t.team })
    expect(within(team).getByText('Scout')).toBeTruthy()
    expect(fetch.mock.calls.some(([url]) => String(url).startsWith('/api/projects/p2/'))).toBe(
      false,
    )
  })

  it('lists the team with each name, handle and role', async () => {
    serve()
    mount()
    const team = await screen.findByRole('list', { name: t.team })
    expect(within(team).getByText('Scout')).toBeTruthy()
    expect(within(team).getByText('@quill')).toBeTruthy()
    expect(within(team).getByText('Writes the posts')).toBeTruthy()
  })

  it('leads from the team to the setup of its Telegram groups', async () => {
    serve()
    mount()
    await screen.findByRole('list', { name: t.team })
    const link = screen.getByRole('link', { name: t.addToTelegram })
    expect(link.getAttribute('href')).toBe('/setup#telegram-p1')
  })

  it('shows the newest message of a bot and how many of its replies are unread', async () => {
    const quill = {
      ...TEAM[1]!,
      lastMessage: {
        role: 'bot' as const,
        text: '## Two drafts\nAre in the queue.',
        createdAt: new Date().toISOString(),
      },
      unread: 2,
    }
    serve({ team: [TEAM[0]!, quill] })
    mount()
    const team = await screen.findByRole('list', { name: t.team })
    expect(within(team).getByText('Two drafts')).toBeTruthy()
    expect(within(team).getByLabelText(t.unread(2))).toBeTruthy()
  })

  it('shows the words of a link in the preview, not its address', async () => {
    const compass = {
      ...TEAM[1]!,
      lastMessage: {
        role: 'bot' as const,
        text: 'Yes: [Gojent](https://gojent.com/) fits the developer persona.',
        createdAt: new Date().toISOString(),
      },
    }
    serve({ team: [TEAM[0]!, compass] })
    mount()
    const team = await screen.findByRole('list', { name: t.team })
    expect(within(team).getByText('Yes: Gojent fits the developer persona.')).toBeTruthy()
  })

  it('leaves the answers a bot offered out of its preview', async () => {
    const quill = {
      ...TEAM[1]!,
      lastMessage: {
        role: 'bot' as const,
        text: 'Which day suits you?\n```choices\nMonday\nFriday\n```',
        createdAt: new Date().toISOString(),
      },
    }
    serve({ team: [TEAM[0]!, quill] })
    mount()
    const team = await screen.findByRole('list', { name: t.team })
    expect(within(team).getByText('Which day suits you?')).toBeTruthy()
    expect(within(team).queryByText(/Monday/)).toBeNull()
  })

  it('marks the open conversation as read', async () => {
    const fetch = serve()
    mount()
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) => url === '/api/projects/p1/bots/scout/read' && init?.method === 'POST',
        ),
      ).toBe(true),
    )
  })

  it('shows a team member no error when only the owner may mark it read', async () => {
    const fetch = serve({ readRefused: true })
    mount()
    await waitFor(() =>
      expect(fetch.mock.calls.some(([url]) => url === '/api/projects/p1/bots/scout/read')).toBe(
        true,
      ),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('sends a message that starts with another handle to that bot and opens it', async () => {
    const fetch = serve()
    mount()
    const box = await screen.findByRole('textbox', { name: t.message('Scout') })
    fireEvent.change(box, { target: { value: '@quill write a post about the launch' } })
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    await screen.findByRole('log', { name: t.conversation('Quill') })
    await waitFor(() => {
      const sent = fetch.mock.calls.find(
        ([url, init]) => url === '/api/projects/p1/bots/quill/messages' && init?.method === 'POST',
      )
      expect(JSON.parse(String(sent?.[1]?.body))).toEqual({
        message: 'write a post about the launch',
      })
    })
    expect(
      fetch.mock.calls.some(
        ([url, init]) => url === '/api/projects/p1/bots/scout/messages' && init?.method === 'POST',
      ),
    ).toBe(false)
  })

  it('opens the conversation of the first bot', async () => {
    serve({
      messages: {
        scout: [
          {
            id: 'm1',
            role: 'owner',
            channel: 'app',
            fromHandle: null,
            text: 'Any news?',
            createdAt: '',
          },
          {
            id: 'm2',
            role: 'bot',
            channel: 'app',
            fromHandle: null,
            text: 'Three stories.',
            createdAt: '',
          },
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
        quill: [
          {
            id: 'm1',
            role: 'bot',
            channel: 'app',
            fromHandle: null,
            text: 'Draft ready.',
            createdAt: '',
          },
        ],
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

  it('says what the bot is doing while it answers, in the list and in the conversation', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const fetch = serve()
      const base = fetch.getMockImplementation()!
      let doing: TeamDoing = { scout: 'searching', quill: 'writing' }
      fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/projects/p1/doing') return Response.json({ doing })
        if (url === '/api/projects/p1/bots/scout/messages' && init?.method === 'POST')
          return new Promise<Response>(() => undefined)
        return base(url, init)
      })
      mount()
      const box = await screen.findByRole('textbox', { name: t.message('Scout') })
      expect(fetch.mock.calls.some(([url]) => url.endsWith('/doing'))).toBe(false)

      fireEvent.change(box, { target: { value: 'What is new?' } })
      fireEvent.click(screen.getByRole('button', { name: t.send }))

      // In the team list and under the message. Quill answers nobody here, so it stays as it was.
      expect(await screen.findAllByText(t.doing.searching('Scout'))).toHaveLength(2)
      expect(screen.queryByText(t.doing.writing('Quill'))).toBeNull()

      doing = {}
      await vi.advanceTimersByTimeAsync(2_000)
      await waitFor(() => expect(screen.getAllByText(t.thinking('Scout'))).toHaveLength(2))
    } finally {
      vi.useRealTimers()
    }
  })

  it('writes a new answer out letter by letter when the owner allows motion', async () => {
    allowMotion(true)
    serve({ reply: Response.json({ reply: 'A longer answer that takes a moment to write.' }) })
    mount()
    const box = await screen.findByRole('textbox', { name: t.message('Scout') })
    fireEvent.change(box, { target: { value: 'Hello' } })
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    const log = await screen.findByRole('log', { name: t.conversation('Scout') })
    // Every state the log goes through, whatever the timing: the partial ones prove the writing out.
    const seen: string[] = []
    const watch = new MutationObserver(() => seen.push(log.textContent ?? ''))
    watch.observe(log, { childList: true, subtree: true, characterData: true })
    const whole = 'A longer answer that takes a moment to write.'
    await waitFor(() => expect(log.textContent).toContain(whole), { timeout: 15_000 })
    watch.disconnect()
    expect(seen.some((text) => text.includes('A lo') && !text.includes(whole))).toBe(true)
  })

  it('sends the answer the owner clicks among those the bot offered', async () => {
    const fetch = serve({
      messages: {
        scout: [
          message(
            'm1',
            'bot',
            'What should I watch first?\n\n```choices\nPricing\nA) Product news\n```',
          ),
        ],
      },
    })
    mount()
    const answers = await screen.findByRole('group', { name: t.answers('Scout') })
    expect(await screen.findByText('What should I watch first?')).toBeTruthy()
    expect(screen.queryByText(/```choices/)).toBeNull()
    fireEvent.click(within(answers).getByRole('button', { name: /Product news/ }))
    await waitFor(() =>
      expect(sentBody(fetch, '/api/projects/p1/bots/scout/messages', 'POST')).toEqual({
        message: 'Product news',
      }),
    )
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: t.answers('Scout') })).toBeNull(),
    )
  })

  it('puts the cursor in the message box when none of the offered answers fits', async () => {
    serve({
      messages: { scout: [message('m1', 'bot', 'How often?\n```choices\nDaily\nWeekly\n```')] },
    })
    mount()
    const answers = await screen.findByRole('group', { name: t.answers('Scout') })
    fireEvent.click(within(answers).getByRole('button', { name: t.somethingElse }))
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: t.message('Scout') }))
  })

  it('offers no answers to click on a message the owner already answered', async () => {
    serve({
      messages: {
        scout: [
          message('m1', 'bot', 'How often?\n```choices\nDaily\nWeekly\n```'),
          message('m2', 'owner', 'Weekly'),
        ],
      },
    })
    mount()
    await screen.findByText('How often?')
    expect(screen.queryByRole('group', { name: t.answers('Scout') })).toBeNull()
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

  // Seen in production: Chrome dropped the request with ERR_NETWORK_CHANGED while the server went on
  // and stored the answer, which the conversation then showed above "The bot could not answer".
  it('shows the answer that arrives after the connection dropped, with no error left under it', async () => {
    const fetch = serve()
    const served = fetch.getMockImplementation()!
    let sent = false
    fetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/projects/p1/bots/scout/messages' && init?.method === 'POST') {
        sent = true
        throw new TypeError('Failed to fetch')
      }
      if (url === '/api/projects/p1/bots/scout/messages' && sent)
        return Response.json({
          messages: [message('m1', 'owner', 'hi'), message('m2', 'bot', 'Here are the numbers.')],
        })
      return served(url, init)
    })
    mount()
    const box = await screen.findByRole('textbox', { name: t.message('Scout') })
    fireEvent.change(box, { target: { value: 'hi' } })
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    expect(await screen.findByText('Here are the numbers.')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('lists the routines of the open bot and says when each one runs', async () => {
    serve({ routines: [routine()] })
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: t.routines }))
    const list = await screen.findByRole('list', { name: t.routines })
    await waitFor(() =>
      expect(within(list).getByText('Send me the news that matters today.')).toBeTruthy(),
    )
    expect(within(list).getByText(/Monday to Friday at 09:00/)).toBeTruthy()
  })

  it('gives the open bot a routine with the instruction and the schedule picked', async () => {
    const fetch = serve()
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: t.routines }))
    const instruction = await screen.findByRole('textbox', { name: t.instruction })
    fireEvent.change(instruction, { target: { value: 'Every morning, the three top stories.' } })
    fireEvent.click(screen.getByRole('button', { name: t.addRoutine }))
    await waitFor(() => {
      const post = fetch.mock.calls.find(
        ([url, init]) => url === '/api/projects/p1/bots/scout/routines' && init?.method === 'POST',
      )
      expect(post).toBeTruthy()
      expect(JSON.parse(String(post![1]!.body))).toMatchObject({
        instruction: 'Every morning, the three top stories.',
        schedule: '0 9 * * *',
      })
    })
  })

  it('offers an analyst the weekly report, every Monday at 9, as a routine to add', async () => {
    const fetch = serve({
      team: [{ ...bot('scout', 'Scout', 'Measures the channels'), tools: ['analytics'] }],
    })
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: t.routines }))
    fireEvent.click(await screen.findByRole('button', { name: t.weeklyReport }))
    expect(
      (screen.getByRole('textbox', { name: t.instruction }) as HTMLTextAreaElement).value,
    ).toBe(t.weeklyReportInstruction)
    fireEvent.click(screen.getByRole('button', { name: t.addRoutine }))
    await waitFor(() =>
      expect(sentBody(fetch, '/api/projects/p1/bots/scout/routines', 'POST')).toMatchObject({
        instruction: t.weeklyReportInstruction,
        schedule: '0 9 * * 1',
      }),
    )
  })

  it('leaves the weekly report out for a bot that reads no numbers', async () => {
    serve()
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: t.routines }))
    await screen.findByRole('textbox', { name: t.instruction })
    expect(screen.queryByRole('button', { name: t.weeklyReport })).toBeNull()
  })

  it('runs a routine now when the owner tests it', async () => {
    const fetch = serve({ routines: [routine()] })
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: t.routines }))
    fireEvent.click(await screen.findByRole('button', { name: t.test }))
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            url === '/api/projects/p1/bots/scout/routines/r1/test' && init?.method === 'POST',
        ),
      ).toBe(true),
    )
  })

  it('pauses a routine without deleting it', async () => {
    const fetch = serve({ routines: [routine()] })
    mount()
    fireEvent.click(await screen.findByRole('tab', { name: t.routines }))
    fireEvent.click(await screen.findByRole('button', { name: t.pause }))
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) =>
            url === '/api/projects/p1/bots/scout/routines/r1' &&
            init?.method === 'PATCH' &&
            init.body === JSON.stringify({ enabled: false }),
        ),
      ).toBe(true),
    )
  })

  it('says which teammate handed a task to the open bot', async () => {
    serve({
      messages: {
        scout: [
          {
            id: 'm1',
            role: 'owner',
            channel: 'handoff',
            fromHandle: 'quill',
            text: 'Find a source for this claim.',
            createdAt: '',
          },
        ],
      },
    })
    mount()
    const log = await screen.findByRole('log', { name: t.conversation('Scout') })
    await waitFor(() => expect(within(log).getByText(t.from('quill'))).toBeTruthy())
  })

  it('adds a suggested teammate under the name the owner gives it, and opens its conversation', async () => {
    const lens = { ...bot('rivals', 'Rivals', 'Watches your competitors'), preset: false }
    const fetch = serve({ created: lens })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.newBot }))
    const sheet = await screen.findByRole('dialog', { name: t.newBot })
    fireEvent.click(within(sheet).getByRole('radio', { name: /Lens/ }))
    fireEvent.change(within(sheet).getByRole('textbox', { name: t.name }), {
      target: { value: 'Rivals' },
    })
    fireEvent.click(within(sheet).getByRole('button', { name: t.addToTeam }))
    await screen.findByRole('log', { name: t.conversation('Rivals') })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sentBody(fetch, '/api/projects/p1/bots', 'POST')).toEqual({
      template: 'lens',
      name: 'Rivals',
      look: { shape: 'round', color: 'sky' },
    })
  })

  it('has a new bot greet the owner first, with no message from the owner before it', async () => {
    const lens = { ...bot('rivals', 'Rivals', 'Watches your competitors'), preset: false }
    const fetch = serve({ created: lens })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.newBot }))
    const sheet = await screen.findByRole('dialog', { name: t.newBot })
    fireEvent.click(within(sheet).getByRole('radio', { name: /Lens/ }))
    fireEvent.change(within(sheet).getByRole('textbox', { name: t.name }), {
      target: { value: 'Rivals' },
    })
    fireEvent.click(within(sheet).getByRole('button', { name: t.addToTeam }))
    const log = await screen.findByRole('log', { name: t.conversation('Rivals') })
    expect(await within(log).findByText('Hi, I am rivals. What should I watch first?')).toBeTruthy()
    expect(await screen.findByRole('group', { name: t.answers('Rivals') })).toBeTruthy()
    const welcomes = fetch.mock.calls.filter(
      ([url, init]) => url === '/api/projects/p1/bots/rivals/welcome' && init?.method === 'POST',
    )
    expect(welcomes).toHaveLength(1)
    expect(sentBody(fetch, '/api/projects/p1/bots/rivals/messages', 'POST')).toBeUndefined()
  })

  it('does not greet when the owner opens a bot that was not just created', async () => {
    const fetch = serve()
    mount()
    await screen.findByRole('log', { name: t.conversation('Scout') })
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/welcome'))).toBe(false)
  })

  it('makes a bot of the owner with the name, face and job the owner gave it', async () => {
    const sage = { ...bot('sage', 'Sage', 'Answers questions on Reddit'), preset: false }
    const fetch = serve({ created: sage })
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.newBot }))
    const sheet = await screen.findByRole('dialog', { name: t.newBot })
    const add = () => within(sheet).getByRole('button', { name: /^Add/ })
    fireEvent.change(within(sheet).getByRole('textbox', { name: t.name }), {
      target: { value: 'Sage' },
    })
    expect(add()).toHaveProperty('disabled', true)
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Dome' }))
    fireEvent.click(within(sheet).getByRole('radio', { name: 'Sky' }))
    fireEvent.change(within(sheet).getByRole('textbox', { name: t.whatItDoes }), {
      target: { value: 'Someone who answers developer questions on Reddit' },
    })
    fireEvent.click(add())
    await screen.findByRole('log', { name: t.conversation('Sage') })
    expect(sentBody(fetch, '/api/projects/p1/bots', 'POST')).toEqual({
      description: 'Someone who answers developer questions on Reddit',
      name: 'Sage',
      look: { shape: 'dome', color: 'sky' },
    })
  })

  it('closes the New bot window with Escape without adding anyone', async () => {
    const fetch = serve()
    mount()
    fireEvent.click(await screen.findByRole('button', { name: t.newBot }))
    const sheet = await screen.findByRole('dialog', { name: t.newBot })
    fireEvent.keyDown(sheet, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(sentBody(fetch, '/api/projects/p1/bots', 'POST')).toBeUndefined()
  })

  it('saves the name, role and face the owner changes in the profile', async () => {
    const fetch = serve()
    mount()
    await screen.findByRole('log', { name: t.conversation('Scout') })
    fireEvent.click(screen.getByRole('tab', { name: t.profile }))
    fireEvent.change(await screen.findByRole('textbox', { name: t.name }), {
      target: { value: 'Scouty' },
    })
    fireEvent.change(screen.getByRole('textbox', { name: t.role }), {
      target: { value: 'Finds the news' },
    })
    fireEvent.click(screen.getByRole('radio', { name: 'Pink' }))
    fireEvent.click(screen.getByRole('button', { name: t.save }))
    await screen.findByText(t.saved)
    expect(sentBody(fetch, '/api/projects/p1/bots/scout', 'PATCH')).toEqual({
      name: 'Scouty',
      role: 'Finds the news',
      voice: 'Curious.',
      instructions: 'Read the news.',
      look: { shape: 'round', color: 'pink' },
      enabled: true,
      tasks: [],
    })
  })

  it('takes a task off a bot from its profile', async () => {
    const quill = {
      ...bot('quill', 'Quill', 'Writes'),
      tasks: ['linkedin-posts', 'reddit-replies'],
    }
    const fetch = serve({ team: [quill] })
    mount()
    await screen.findByRole('log', { name: t.conversation('Quill') })
    fireEvent.click(screen.getByRole('tab', { name: t.profile }))
    const task = await screen.findByRole('checkbox', { name: 'linkedin-posts' })
    expect(task.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(task)
    fireEvent.click(screen.getByRole('button', { name: t.save }))
    await screen.findByText(t.saved)
    expect(sentBody(fetch, '/api/projects/p1/bots/quill', 'PATCH')).toMatchObject({
      tasks: ['reddit-replies'],
    })
  })

  it('offers to delete only a bot the owner created', async () => {
    const sage = { ...bot('sage', 'Sage', 'Answers questions on Reddit'), preset: false }
    const fetch = serve({ team: [...TEAM, sage] })
    mount()
    await screen.findByRole('log', { name: t.conversation('Scout') })
    expect(screen.queryByRole('button', { name: t.deleteBot })).toBeNull()
    fireEvent.click(await screen.findByRole('button', { name: /Sage/ }))
    fireEvent.click(await screen.findByRole('button', { name: t.deleteBot }))
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    fireEvent.click(await screen.findByRole('button', { name: t.confirmDelete('Sage') }))
    await waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, init]) => url === '/api/projects/p1/bots/sage' && init?.method === 'DELETE',
        ),
      ).toBe(true),
    )
  })

  it("opens a bot's computer from the link the bot sends", async () => {
    serve({ team: [TEAM[1]!, TEAM[0]!] })
    mount('/bots?project=p1&bot=scout&tab=computer')

    expect(await screen.findByText(t.computerOff('Scout'))).toBeTruthy()
    expect(screen.getByRole('tab', { name: t.computer }).getAttribute('aria-selected')).toBe('true')
  })

  it('hands the screen to the owner on Take over, with keyboard and mouse', async () => {
    const fetch = serve()
    mount('/bots?bot=scout&tab=computer')
    fireEvent.click(await screen.findByRole('button', { name: t.computerTake }))

    const screenFrame = await screen.findByTitle(t.computerScreen('Scout'))

    expect(sentBody(fetch, '/api/projects/p1/bots/scout/computer', 'POST')).toEqual({
      action: 'take',
    })
    expect(screenFrame.getAttribute('src')).toContain('view_only=0')
    expect(screen.getByRole('button', { name: t.computerRelease('Scout') })).toBeTruthy()
  })

  it('names the teammate that has the browser and offers no screen', async () => {
    serve({ computer: { state: 'busy', botHandle: 'quill', botName: 'Quill' } })
    mount('/bots?bot=scout&tab=computer')

    expect(await screen.findByText(t.computerBusy('Quill'))).toBeTruthy()
    expect(screen.queryByTitle(t.computerScreen('Scout'))).toBeNull()
  })

  it('tells a team member that only the owner opens the browser', async () => {
    serve({ computerRefused: true })
    mount('/bots?bot=scout&tab=computer')

    expect(await screen.findByText(t.computerOwnerOnly)).toBeTruthy()
    expect(screen.queryByRole('button', { name: t.computerTake })).toBeNull()
  })

  it('lets the bot use the browser by adding it to its tools', async () => {
    const fetch = serve()
    mount('/bots?bot=scout&tab=computer')

    fireEvent.click(
      await screen.findByRole('checkbox', { name: new RegExp(t.computerAllow('Scout')) }),
    )

    await waitFor(() =>
      expect(sentBody(fetch, '/api/projects/p1/bots/scout', 'PATCH')).toEqual({
        tools: ['list_projects', 'browser'],
      }),
    )
  })

  it('shows a message once while the bot works, after the conversation reads it back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      let stored: BotMessageView[] = []
      const fetch = serve()
      const base = fetch.getMockImplementation()!
      // The answer takes longer than a read of the conversation, as a turn with the browser does.
      fetch.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url === '/api/projects/p1/bots/scout/messages' && !init?.method)
          return Response.json({ messages: stored })
        if (url === '/api/projects/p1/bots/scout/messages' && init?.method === 'POST') {
          stored = [message('m1', 'owner', 'Open the site')]
          return new Promise<Response>(() => undefined)
        }
        return base(url, init)
      })
      mount('/bots?bot=scout')
      const box = await screen.findByRole('textbox', { name: t.message('Scout') })
      fireEvent.change(box, { target: { value: 'Open the site' } })
      fireEvent.click(screen.getByRole('button', { name: t.send }))
      await screen.findByText('Open the site')

      await vi.advanceTimersByTimeAsync(10_000)

      await waitFor(() =>
        expect(
          fetch.mock.calls.filter(([u, i]) => u.endsWith('/messages') && !i?.method).length,
        ).toBeGreaterThan(1),
      )
      const log = screen.getByRole('log', { name: t.conversation('Scout') })
      expect(within(log).getAllByText('Open the site')).toHaveLength(1)
      expect(within(log).getByText(t.thinking('Scout'))).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  describe('side by side', () => {
    const owner = {
      state: 'owner' as const,
      viewerUrl: '/computer/vnc.html?view_only=0',
      since: '',
    }

    it('opens over the page from the link the bot sends, with the chat and the screen', async () => {
      serve({ messages: { scout: [message('m1', 'bot', 'Sign in to X for me, please.')] } })
      mount('/bots?project=p1&bot=scout&view=side')

      const dialog = await screen.findByRole('dialog', { name: t.computerSideBySide('Scout') })

      expect(within(dialog).getByRole('textbox', { name: t.message('Scout') })).toBeTruthy()
      expect(await within(dialog).findByText('Sign in to X for me, please.')).toBeTruthy()
      expect(await within(dialog).findByText(t.computerScreenOff('Scout'))).toBeTruthy()
    })

    it('offers the screen from the chat while the browser is on', async () => {
      serve({ computer: { ...owner, state: 'watching' } })
      mount('/bots?bot=scout')

      expect(await screen.findByText(t.computerOnBar('Scout'))).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: t.computerExpand }))

      const dialog = await screen.findByRole('dialog', { name: t.computerSideBySide('Scout') })
      expect(within(dialog).getByTitle(t.computerScreen('Scout'))).toBeTruthy()
    })

    it('tells a bot that was waiting to carry on when the owner gives the browser back', async () => {
      const fetch = serve({
        computer: owner,
        messages: { scout: [message('m1', 'bot', 'Sign in to X for me, please.')] },
      })
      mount('/bots?bot=scout&view=side')
      const dialog = await screen.findByRole('dialog', { name: t.computerSideBySide('Scout') })
      await within(dialog).findByText('Sign in to X for me, please.')

      fireEvent.click(within(dialog).getByRole('button', { name: t.computerRelease('Scout') }))

      await waitFor(() =>
        expect(sentBody(fetch, '/api/projects/p1/bots/scout/messages', 'POST')).toEqual({
          message: t.computerContinue,
        }),
      )
      expect(sentBody(fetch, '/api/projects/p1/bots/scout/computer', 'POST')).toEqual({
        action: 'release',
      })
    })

    it('sends nothing on give back when the last word was the owner', async () => {
      const fetch = serve({
        computer: owner,
        messages: { scout: [message('m1', 'owner', 'Thanks, I will look later.')] },
      })
      mount('/bots?bot=scout&view=side')
      const dialog = await screen.findByRole('dialog', { name: t.computerSideBySide('Scout') })
      await within(dialog).findByText('Thanks, I will look later.')

      fireEvent.click(within(dialog).getByRole('button', { name: t.computerRelease('Scout') }))

      await waitFor(() =>
        expect(sentBody(fetch, '/api/projects/p1/bots/scout/computer', 'POST')).toEqual({
          action: 'release',
        }),
      )
      expect(sentBody(fetch, '/api/projects/p1/bots/scout/messages', 'POST')).toBeUndefined()
    })

    it('closes on Escape and leaves the conversation where it was', async () => {
      serve()
      mount('/bots?bot=scout&view=side')
      await screen.findByRole('dialog', { name: t.computerSideBySide('Scout') })
      // The dialog listens for Escape from the effect that also locks the page scroll. Under the
      // full suite's load the dialog can be on screen before that effect has run (#14).
      await waitFor(() => expect(document.body.style.overflow).toBe('hidden'))

      fireEvent.keyDown(document, { key: 'Escape' })

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(screen.getByRole('textbox', { name: t.message('Scout') })).toBeTruthy()
    })
  })
})
