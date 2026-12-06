import type { CredentialStore } from 'loopzero-gateway'
import { SlackOAuthError, type SlackInstallation } from 'loopzero-gateway-slack/workspace'
import { describe, expect, it, vi } from 'vitest'

import { finishSlackConnect, SLACK_SCOPES, SLACK_STATE_COOKIE, startSlackConnect } from './install'
import type { SlackWorkspace } from './workspaces'

const env = {
  SLACK_CLIENT_ID: '123.456',
  SLACK_CLIENT_SECRET: 'fixture-client-secret',
  SLACK_SIGNING_SECRET: 'fixture-signing-secret',
  LOOPGTM_DOMAIN: 'gtm.example',
}
const PROJECT = '69144fc7-e7e5-4844-8263-46a63c682e58'

const INSTALLED: SlackInstallation = {
  teamId: 'T1',
  teamName: 'Acme',
  botToken: 'xoxb-fixture',
  botUserId: 'UBOT',
  appId: 'A1',
  scopes: [...SLACK_SCOPES],
}

function memoryStore() {
  const values = new Map<string, string>()
  const store: CredentialStore = {
    get: async (key) => values.get(key),
    set: async (key, value) => void values.set(key, value),
  }
  return { store, values }
}

function callback(query: string, cookie: string): Request {
  return new Request(`https://gtm.example/api/connect/slack/callback?${query}`, {
    headers: { cookie: `${SLACK_STATE_COOKIE}=${cookie}` },
  })
}

/** Starts an install and gives back the state Slack would return and the cookie the browser keeps. */
function started() {
  const response = startSlackConnect(PROJECT, env)
  const url = new URL(response.headers.get('location') ?? '')
  const cookie = /=([^;]*)/.exec(response.headers.get('set-cookie') ?? '')?.[1] ?? ''
  return { response, url, state: url.searchParams.get('state') ?? '', cookie }
}

function finishDeps(change: Partial<Parameters<typeof finishSlackConnect>[1]> = {}) {
  const memory = memoryStore()
  const saved: SlackWorkspace[] = []
  return {
    memory,
    saved,
    deps: {
      env,
      store: memory.store,
      save: async (w: SlackWorkspace) => void saved.push(w),
      projectExists: async () => true,
      exchange: vi.fn(async () => INSTALLED),
      ...change,
    },
  }
}

describe('adding the app to a workspace', () => {
  it("sends the owner to Slack's consent screen with the scopes and a one-time state", () => {
    const { response, url, state, cookie } = started()

    expect(response.status).toBe(302)
    expect(url.origin + url.pathname).toBe('https://slack.com/oauth/v2/authorize')
    expect(url.searchParams.get('scope')).toBe(SLACK_SCOPES.join(','))
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://gtm.example/api/connect/slack/callback',
    )
    expect(cookie).toBe(`${state}.${PROJECT}`)
    expect(response.headers.get('set-cookie')).toContain('HttpOnly')
  })

  it('answers 503 naming what is missing when the Slack app is not set up', async () => {
    const response = startSlackConnect(PROJECT, { LOOPGTM_DOMAIN: 'gtm.example' })

    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({
      missing: ['SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET', 'SLACK_SIGNING_SECRET'],
    })
  })
})

describe('coming back from Slack', () => {
  it('keeps the bot token and links the workspace to the project the install started from', async () => {
    const { state, cookie } = started()
    const f = finishDeps()

    const response = await finishSlackConnect(callback(`code=c-1&state=${state}`, cookie), f.deps)

    expect(response.headers.get('location')).toBe(`/setup?slack=connected#slack-${PROJECT}`)
    expect(f.memory.values.get('bot-token.T1')).toBe('xoxb-fixture')
    expect(f.saved).toEqual([{ teamId: 'T1', projectId: PROJECT, name: 'Acme', botUserId: 'UBOT' }])
    expect(f.deps.exchange).toHaveBeenCalledWith({
      clientId: '123.456',
      clientSecret: 'fixture-client-secret',
      code: 'c-1',
      redirectUri: 'https://gtm.example/api/connect/slack/callback',
    })
  })

  it('links nothing when the state is not the one the install started with', async () => {
    const { cookie } = started()
    const f = finishDeps()

    const response = await finishSlackConnect(callback('code=c-1&state=forged', cookie), f.deps)

    expect(response.headers.get('location')).toBe('/setup?slack=state')
    expect(f.deps.exchange).not.toHaveBeenCalled()
    expect(f.saved).toEqual([])
  })

  it('links nothing when the owner said no on Slack', async () => {
    const { state, cookie } = started()
    const f = finishDeps()

    const response = await finishSlackConnect(
      callback(`error=access_denied&state=${state}`, cookie),
      f.deps,
    )

    expect(response.headers.get('location')).toBe(`/setup?slack=denied#slack-${PROJECT}`)
    expect(f.saved).toEqual([])
  })

  it('links nothing, and keeps no token, when Slack refuses the code', async () => {
    const { state, cookie } = started()
    const f = finishDeps({
      exchange: vi.fn(async () => {
        throw new SlackOAuthError('invalid_code', 'Slack refused the OAuth code exchange')
      }),
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const response = await finishSlackConnect(callback(`code=used&state=${state}`, cookie), f.deps)

    expect(response.headers.get('location')).toBe(`/setup?slack=failed#slack-${PROJECT}`)
    expect(f.memory.values.size).toBe(0)
    expect(logged.mock.calls.join(' ')).toContain('invalid_code')
    expect(logged.mock.calls.join(' ')).not.toContain('fixture-client-secret')
    logged.mockRestore()
  })

  it('links nothing when the project was deleted meanwhile', async () => {
    const { state, cookie } = started()
    const f = finishDeps({ projectExists: async () => false })

    const response = await finishSlackConnect(callback(`code=c-1&state=${state}`, cookie), f.deps)

    expect(response.headers.get('location')).toBe('/setup?slack=failed')
    expect(f.deps.exchange).not.toHaveBeenCalled()
  })
})
