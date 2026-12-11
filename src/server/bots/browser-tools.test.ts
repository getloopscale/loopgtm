import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'

import type { BrowserMode, BrowserService, BrowserSession } from '../browser/service'
import { BrowserBusyError } from '../browser/service'
import { browserTools, computerLink } from './browser-tools'
import type { RoutineDestination } from './routine-delivery'

const BOT = { id: '00000000-0000-4000-8000-0000000000aa', name: 'Scout', handle: 'scout' }
const OTHER = '00000000-0000-4000-8000-0000000000bb'
const LINK = 'https://gtm.example.com/bots?project=p&bot=scout&tab=computer'

/** The browser service in memory: one Chrome at a time, as the real one. */
function fakeService(session: BrowserSession = { state: 'off' }) {
  const state = { session, touched: 0, stopped: 0, profiles: [] as (string | null | undefined)[] }
  const service: BrowserService = {
    viewerUrl: '/computer/',
    current: async () => state.session,
    async start(botId: string, mode: BrowserMode, profile?: string | null) {
      state.profiles.push(profile)
      if (state.session.state === 'on' && state.session.botId !== botId) {
        throw new BrowserBusyError(state.session.botId)
      }
      state.session = { state: 'on', botId, mode, startedAt: 't', lastUsedAt: 't', cdpPort: 9223 }
      return state.session
    },
    async stop() {
      state.stopped++
      state.session = { state: 'off' }
    },
    async touch() {
      state.touched++
    },
    cdpEndpoint: async () => 'http://172.20.0.5:9223',
    signedIn: async () => true,
  }
  return { service, state }
}

const on = (botId: string, mode: BrowserMode): BrowserSession => ({
  state: 'on',
  botId,
  mode,
  startedAt: 't',
  lastUsedAt: 't',
})

function tools(
  service: BrowserService,
  opts: {
    destination?: RoutineDestination | null
    page?: Partial<Page>
    browserProfile?: string | null
  } = {},
) {
  const sent: { text: string; channel: unknown }[] = []
  let connects = 0
  const built = browserTools(
    { ...BOT, browserProfile: opts.browserProfile ?? null },
    {
      service,
      askDestination:
        opts.destination === undefined ? { platform: 'telegram', chatId: 42 } : opts.destination,
      outbox: {
        send: async (req) => {
          sent.push({ text: req.text ?? '', channel: req.channel })
        },
      },
      computerLink: LINK,
      connect: async () => {
        connects++
        return { page: (opts.page ?? {}) as Page, close: async () => undefined }
      },
    },
  )
  const byName = (name: string) => {
    const found = built.find((t) => t.name === name)
    if (!found) throw new Error(`no tool ${name}`)
    return found
  }
  return { byName, sent, connects: () => connects }
}

describe('the browser tools', () => {
  it("turn on the shared profile the bot names, so its sign-in is the account's", async () => {
    const { service, state } = fakeService()
    const { byName } = tools(service, { browserProfile: 'x-acme' })

    await byName('browser_start').handler({ goal: 'reply on X' })

    expect(state.profiles).toEqual(['x-acme'])
  })

  it('refuse to open a page before browser_start turned the browser on', async () => {
    const { service } = fakeService()
    const { byName, connects } = tools(service)

    const said = await byName('browser_open').handler({ url: 'https://example.com' })

    expect(said).toBe('Your browser is not on. Call browser_start with your goal first.')
    expect(connects()).toBe(0)
  })

  it('refuse every step while the owner holds the browser, without reaching Chrome', async () => {
    const { service } = fakeService(on(BOT.id, 'login'))
    const { byName, connects } = tools(service)

    const said = await byName('browser_click').handler({ ref: 'e3' })

    expect(said).toBe(
      'The owner has control of your browser now. Wait until they give it back, then try again.',
    )
    expect(connects()).toBe(0)
  })

  it('do not take the browser from a teammate that has it', async () => {
    const { service, state } = fakeService(on(OTHER, 'agent'))
    const { byName } = tools(service)

    const said = await byName('browser_start').handler({ goal: 'find the submit form' })

    expect(said).toContain('Another teammate is using the browser now')
    expect(state.session).toEqual(on(OTHER, 'agent'))
  })

  it('turn the bot Chrome on in agent mode and give the owner the link to watch', async () => {
    const { service, state } = fakeService()
    const { byName } = tools(service)

    const said = await byName('browser_start').handler({ goal: 'find the submit form' })

    expect(state.session).toMatchObject({ state: 'on', botId: BOT.id, mode: 'agent' })
    expect(said).toContain(LINK)
  })

  it('refuse to type into a password field and leave it empty', async () => {
    const { service } = fakeService(on(BOT.id, 'agent'))
    let filled = false
    const field = {
      getAttribute: async (name: string) => (name === 'type' ? 'password' : null),
      fill: async () => {
        filled = true
      },
    }
    const page = {
      ariaSnapshot: async () => '- textbox "Password" [ref=e8]',
      getByRef: () => field,
    }
    const { byName } = tools(service, { page: page as unknown as Partial<Page> })

    const said = await byName('browser_type').handler({ ref: 'e8', text: 'hunter2' })

    expect(said).toContain('That is a password field')
    expect(filled).toBe(false)
  })

  it('refuse a ref the page no longer has instead of clicking something else', async () => {
    const { service } = fakeService(on(BOT.id, 'agent'))
    let clicked = false
    const page = {
      ariaSnapshot: async () => '- button "Sign in" [ref=e9]',
      getByRef: () => ({
        click: async () => {
          clicked = true
        },
      }),
    }
    const { byName } = tools(service, { page: page as unknown as Partial<Page> })

    const said = await byName('browser_click').handler({ ref: 'e3' })

    expect(said).toContain('The page has no e3 now')
    expect(clicked).toBe(false)
  })

  it('ask the owner where the conversation is, with the link to the computer', async () => {
    const { service } = fakeService(on(BOT.id, 'agent'))
    const { byName, sent } = tools(service)

    await byName('browser_ask_owner').handler({ reason: 'sign in to Product Hunt' })

    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toContain('sign in to Product Hunt')
    expect(sent[0]!.text).toContain(LINK)
  })

  it('tell the bot to say it in the conversation when no chat reaches the owner', async () => {
    const { service } = fakeService(on(BOT.id, 'agent'))
    const { byName, sent } = tools(service, { destination: null })

    const said = await byName('browser_ask_owner').handler({ reason: 'solve a captcha' })

    expect(sent).toHaveLength(0)
    expect(said).toContain(LINK)
  })

  it('do not turn off a Chrome the owner holds', async () => {
    const { service, state } = fakeService(on(BOT.id, 'login'))
    const { byName } = tools(service)

    await byName('browser_stop').handler({})

    expect(state.stopped).toBe(0)
  })
})

describe('computerLink', () => {
  it("opens the bot's conversation and screen side by side in the project", () => {
    expect(computerLink('p1', 'scout', { LOOPGTM_DOMAIN: 'gtm.example.com' })).toBe(
      'https://gtm.example.com/bots?project=p1&bot=scout&view=side',
    )
  })
})
