import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  chatgptRejected,
  isChatgptSignInError,
  noteChatgptAnswered,
  noteChatgptRejected,
} from './chatgpt-health'
import { chatgptConnection } from './chatgpt-login'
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
})
