import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AgentBuilder, compileAgentDefinition } from 'loopzero-agents'
import { Provider } from 'loopzero-sdk'
import { writeCredential } from 'loopzero-sdk/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { runOnRuntime } from '../bots/runtime-turn'
import {
  chatgptRejected,
  isChatgptSignInError,
  noteChatgptAnswered,
  noteChatgptRejected,
} from './chatgpt-health'
import { chatgptConnection } from './chatgpt-login'
import { CHATGPT_STORE } from './chatgpt-store'
import { withModelFallback } from './fallback'

const EXPIRED =
  'openai-chatgpt API error: auth_failed (HTTP 401): Your authentication token has expired. Please try refreshing it.'

describe('a ChatGPT sign-in the provider refuses', () => {
  let home: string
  let env: NodeJS.ProcessEnv
  const stored = { read: (() => ({ type: 'oauth' })) as never }

  /** Writes the credential file as a sign-in or a refresh does, `ageMs` ago. */
  const saveCredential = (ageMs = 0) => {
    const path = join(home, 'auth.json')
    writeFileSync(path, '{}', { mode: 0o600 })
    const at = new Date(Date.now() - ageMs)
    utimesSync(path, at, at)
  }

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'chatgpt-health-'))
    env = { NODE_ENV: 'test', LOOPZERO_AUTH_HOME: home }
    saveCredential(60_000)
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('shows as not connected, though the credential is still on disk', () => {
    expect(chatgptConnection({ ...stored, env }).connected).toBe(true)
    noteChatgptRejected(env)
    expect(chatgptRejected(env)).toBe(true)
    expect(chatgptConnection({ ...stored, env }).connected).toBe(false)
  })

  it('shows as connected again once the owner signs in and a new credential is saved', () => {
    noteChatgptRejected(env)
    saveCredential(-1000)
    expect(chatgptConnection({ ...stored, env }).connected).toBe(true)
  })

  it('shows as connected again once the model answers', () => {
    noteChatgptRejected(env)
    noteChatgptAnswered(env)
    expect(chatgptConnection({ ...stored, env }).connected).toBe(true)
  })

  it('is noticed by a model run that fails with it, and cleared by one that answers', async () => {
    const choices = [{ model: 'openai-chatgpt/gpt-6.2-sol' }]
    const failing = withModelFallback(choices, () => Promise.reject(new Error(EXPIRED)), { env })
    await expect(failing).rejects.toThrow(/auth_failed/)
    expect(chatgptRejected(env)).toBe(true)
    await withModelFallback(choices, async () => 'an answer', { env })
    expect(chatgptRejected(env)).toBe(false)
  })

  it('is not blamed for a failure of another kind or of another provider', async () => {
    const run = (model: string, message: string) =>
      withModelFallback([{ model }], () => Promise.reject(new Error(message)), { env }).catch(
        () => undefined,
      )
    await run('openai-chatgpt/gpt-6.2-sol', 'openai-chatgpt API error: overloaded (HTTP 503)')
    await run('google/gemini-flash-latest', 'google API error: auth_failed (HTTP 401)')
    expect(chatgptRejected(env)).toBe(false)
  })

  it('is found in the cause of a wrapped error', () => {
    expect(isChatgptSignInError(new Error('meeting failed', { cause: new Error(EXPIRED) }))).toBe(
      true,
    )
  })

  it('is noticed when the provider gives up on the sign-in after failing to renew it', async () => {
    writeCredential(
      {
        type: 'oauth',
        provider: 'openai',
        access: 'revoked',
        refresh: 'spent',
        expires: Date.now() + 3_600_000,
      },
      CHATGPT_STORE,
      env,
    )
    const seen: string[] = []
    vi.stubEnv('LOOPZERO_AUTH_HOME', home)
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      seen.push(new URL(input instanceof Request ? input.url : input).host)
      return Response.json({ error: { code: 'token_expired' } }, { status: 401 })
    })
    const model = 'openai-chatgpt/gpt-6.2-sol'
    const compiled = compileAgentDefinition(
      AgentBuilder.create()
        .input(z.object({ message: z.string() }))
        .model(model)
        .plugins(Provider.builtins())
        .system('You are a test bot.')
        .build(),
    )
    try {
      const failing = withModelFallback(
        [{ model }],
        () =>
          runOnRuntime(compiled, '__oauth_lazy_token__', {
            sessionId: 'rejected-sign-in',
            message: 'Hello.',
            baseDir: home,
          }),
        { env },
      )
      await expect(failing).rejects.toThrow(/sign in again/)
    } finally {
      vi.unstubAllGlobals()
      vi.unstubAllEnvs()
    }
    expect(new Set(seen)).toEqual(new Set(['chatgpt.com', 'auth.openai.com']))
    expect(chatgptRejected(env)).toBe(true)
  })
})
