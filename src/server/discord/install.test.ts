import { DiscordOAuthError, type DiscordInstallation } from 'loopzero-gateway-discord'
import { describe, expect, it, vi } from 'vitest'

import type { DiscordInstall } from './guilds'
import { DISCORD_STATE_COOKIE, finishDiscordConnect, startDiscordConnect } from './install'

const env = {
  DISCORD_CLIENT_ID: '123456789012345678',
  DISCORD_CLIENT_SECRET: 'fixture-client-secret',
  DISCORD_BOT_TOKEN: 'fixture-bot-token',
  LOOPGTM_DOMAIN: 'gtm.example',
}
const PROJECT = '69144fc7-e7e5-4844-8263-46a63c682e58'

const INSTALLED: DiscordInstallation = { guildId: '987654321098765432', guildName: 'Acme' }

function callback(query: string, cookie: string): Request {
  return new Request(`https://gtm.example/api/connect/discord/callback?${query}`, {
    headers: { cookie: `${DISCORD_STATE_COOKIE}=${cookie}` },
  })
}

/** Starts an install and gives back the state Discord would return and the cookie the browser keeps. */
function started() {
  const response = startDiscordConnect(PROJECT, env)
  const url = new URL(response.headers.get('location') ?? '')
  const cookie = /=([^;]*)/.exec(response.headers.get('set-cookie') ?? '')?.[1] ?? ''
  return { response, url, state: url.searchParams.get('state') ?? '', cookie }
}

function finishDeps(change: Partial<Parameters<typeof finishDiscordConnect>[1]> = {}) {
  const saved: DiscordInstall[] = []
  return {
    saved,
    deps: {
      env,
      save: async (g: DiscordInstall) => void saved.push(g),
      projectExists: async () => true,
      exchange: vi.fn(async () => INSTALLED),
      ...change,
    },
  }
}

describe('adding the bot to a server', () => {
  it("sends the owner to Discord's consent screen with a one-time state", () => {
    const { response, url, state, cookie } = started()

    expect(response.status).toBe(302)
    expect(url.origin + url.pathname).toBe('https://discord.com/oauth2/authorize')
    expect(url.searchParams.get('scope')).toBe('bot')
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://gtm.example/api/connect/discord/callback',
    )
    expect(cookie).toBe(`${state}.${PROJECT}`)
    expect(response.headers.get('set-cookie')).toContain('HttpOnly')
  })

  it('answers 503 naming what is missing when the Discord bot is not set up', async () => {
    const response = startDiscordConnect(PROJECT, { LOOPGTM_DOMAIN: 'gtm.example' })

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      missing: ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN'],
    })
  })
})

describe('coming back from Discord', () => {
  it('links the server the bot joined to the project the install started from', async () => {
    const { state, cookie } = started()
    const f = finishDeps()

    const response = await finishDiscordConnect(callback(`code=c-1&state=${state}`, cookie), f.deps)

    expect(response.headers.get('location')).toBe(`/setup?discord=connected#discord-${PROJECT}`)
    expect(f.saved).toEqual([{ guildId: INSTALLED.guildId, projectId: PROJECT, name: 'Acme' }])
    expect(f.deps.exchange).toHaveBeenCalledWith({
      clientId: env.DISCORD_CLIENT_ID,
      clientSecret: 'fixture-client-secret',
      code: 'c-1',
      redirectUri: 'https://gtm.example/api/connect/discord/callback',
    })
  })

  it('links nothing when the state is not the one the install started with', async () => {
    const { cookie } = started()
    const f = finishDeps()

    const response = await finishDiscordConnect(callback('code=c-1&state=forged', cookie), f.deps)

    expect(response.headers.get('location')).toBe('/setup?discord=state')
    expect(f.deps.exchange).not.toHaveBeenCalled()
    expect(f.saved).toEqual([])
  })

  it('links nothing when the owner said no on Discord', async () => {
    const { state, cookie } = started()
    const f = finishDeps()

    const response = await finishDiscordConnect(
      callback(`error=access_denied&state=${state}`, cookie),
      f.deps,
    )

    expect(response.headers.get('location')).toBe(`/setup?discord=denied#discord-${PROJECT}`)
    expect(f.saved).toEqual([])
  })

  it('links nothing, and logs the code, when Discord refuses the exchange', async () => {
    const { state, cookie } = started()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const f = finishDeps({
      exchange: vi.fn(async () => {
        throw new DiscordOAuthError('invalid_grant', 'Discord refused the code: invalid_grant')
      }),
    })

    const response = await finishDiscordConnect(callback(`code=c-1&state=${state}`, cookie), f.deps)

    expect(response.headers.get('location')).toBe(`/setup?discord=failed#discord-${PROJECT}`)
    expect(f.saved).toEqual([])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('invalid_grant'))
    log.mockRestore()
  })

  it('links nothing when the project was deleted meanwhile', async () => {
    const { state, cookie } = started()
    const f = finishDeps({ projectExists: async () => false })

    const response = await finishDiscordConnect(callback(`code=c-1&state=${state}`, cookie), f.deps)

    expect(response.headers.get('location')).toBe('/setup?discord=failed')
    expect(f.deps.exchange).not.toHaveBeenCalled()
  })

  it('sends the owner back saying the bot is not set up when its credentials are missing', async () => {
    const f = finishDeps({ env: { LOOPGTM_DOMAIN: 'gtm.example' } })

    const response = await finishDiscordConnect(callback('code=c-1&state=s', 'x.y'), f.deps)

    expect(response.headers.get('location')).toBe('/setup?discord=not_configured')
  })
})
