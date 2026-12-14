import { describe, expect, it } from 'vitest'

import { viewerPage } from './computer'
import {
  browserConfig,
  browserService,
  BrowserBusyError,
  BrowserServiceError,
  type BrowserConfig,
} from './service'

const CONFIG: BrowserConfig = {
  serviceUrl: 'http://browser:8091',
  cdpUrl: null,
  viewerUrl: '/computer/',
}

/** A fetch that answers each call with the next response and records what was asked. */
function scripted(...responses: { status: number; body: unknown }[]) {
  const calls: { url: string; method: string; body?: string }[] = []
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body as string })
    const next = responses.shift()
    if (!next) throw new Error('no scripted response left')
    return Response.json(next.body, { status: next.status })
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

describe('browserConfig', () => {
  it('is null when LOOPGTM_BROWSER_URL is empty, so the instance runs without a browser', () => {
    expect(browserConfig({})).toBeNull()
  })

  it('puts the viewer behind /computer/ unless told otherwise', () => {
    expect(browserConfig({ LOOPGTM_BROWSER_URL: 'http://browser:8091/' })).toEqual(CONFIG)
  })
})

describe('the browser service client', () => {
  it('turns a 409 into BrowserBusyError naming the bot that has the browser', async () => {
    const { fetch } = scripted({ status: 409, body: { error: 'busy', botId: 'bot-b' } })
    const service = browserService(CONFIG, { fetch })

    const started = service.start('00000000-0000-4000-8000-0000000000aa', 'agent')

    await expect(started).rejects.toEqual(new BrowserBusyError('bot-b'))
  })

  it('asks for a page to open with the session when given one', async () => {
    const { fetch, calls } = scripted({
      status: 200,
      body: {
        state: 'on',
        botId: 'bot-a',
        mode: 'login',
        startedAt: '2026-12-14T00:00:00Z',
        lastUsedAt: '2026-12-14T00:00:00Z',
      },
    })
    const service = browserService(CONFIG, { fetch })

    await service.start(
      '00000000-0000-4000-8000-0000000000aa',
      'login',
      'app-x',
      'https://app.x.test/',
    )

    expect(JSON.parse(calls[0]!.body!)).toEqual({
      botId: '00000000-0000-4000-8000-0000000000aa',
      mode: 'login',
      profile: 'app-x',
      url: 'https://app.x.test/',
    })
  })

  it('says which call failed and what the service answered', async () => {
    const { fetch } = scripted({
      status: 503,
      body: { error: 'Chrome DevTools did not get ready' },
    })
    const service = browserService(CONFIG, { fetch })

    const started = service.start('00000000-0000-4000-8000-0000000000aa', 'agent')

    await expect(started).rejects.toThrow(
      new BrowserServiceError(
        'POST /sessions on the browser service answered 503: Chrome DevTools did not get ready',
      ),
    )
  })

  it('reaches Chrome by IP on the port the session reports, since Chrome refuses a host name', async () => {
    const { fetch } = scripted({
      status: 200,
      body: {
        state: 'on',
        botId: 'b',
        mode: 'agent',
        startedAt: 't',
        lastUsedAt: 't',
        cdpPort: 9223,
      },
    })
    const service = browserService(CONFIG, { fetch, resolve: async () => '172.20.0.5' })

    const endpoint = await service.cdpEndpoint()

    expect(endpoint).toBe('http://172.20.0.5:9223')
  })

  it('refuses a DevTools address when the Chrome that is on is in login mode', async () => {
    const { fetch } = scripted({
      status: 200,
      body: { state: 'on', botId: 'b', mode: 'login', startedAt: 't', lastUsedAt: 't' },
    })
    const service = browserService(CONFIG, { fetch, resolve: async () => '172.20.0.5' })

    await expect(service.cdpEndpoint()).rejects.toThrow('No Chrome is on in agent mode')
  })
})

describe('viewerPage', () => {
  it('points noVNC at the WebSocket under the same prefix behind Caddy', () => {
    const page = new URL(viewerPage('/computer/', true), 'https://gtm.example.com')

    expect(page.pathname).toBe('/computer/vnc.html')
    expect(page.searchParams.get('path')).toBe('computer/websockify')
    expect(page.searchParams.get('view_only')).toBe('1')
  })

  it('uses the root WebSocket path for a viewer served on its own port in development', () => {
    const page = new URL(viewerPage('http://127.0.0.1:54333', false))

    expect(page.searchParams.get('path')).toBe('websockify')
    expect(page.searchParams.get('view_only')).toBe('0')
  })
})
