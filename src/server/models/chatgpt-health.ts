import { existsSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { authFilePath, credentialHome } from 'loopzero-sdk/auth'

import { CHATGPT_STORE } from './chatgpt-store'

/**
 * Whether OpenAI still takes the owner's ChatGPT sign-in. The credential stays on disk when OpenAI
 * stops taking it, so its presence says nothing: from 2026-12-19 every model call failed with a 401
 * while Setup said "Connected" (#338). A refused call leaves this mark next to the credential,
 * where a restart and every process of the app see it. An answer from the model removes it, and a
 * credential saved after it, by a new sign-in or a refresh, outdates it.
 */
const MARK = 'chatgpt-rejected'

const PROVIDER = 'openai-chatgpt'

const markPath = (env: NodeJS.ProcessEnv) => join(credentialHome(CHATGPT_STORE, env), MARK)

/** Whether the last ChatGPT call was refused for its sign-in, with no new credential since. */
export function chatgptRejected(env: NodeJS.ProcessEnv = process.env): boolean {
  const mark = statSync(markPath(env), { throwIfNoEntry: false })
  if (!mark) return false
  const credential = statSync(authFilePath(CHATGPT_STORE, env), { throwIfNoEntry: false })
  return !credential || credential.mtimeMs <= mark.mtimeMs
}

/** Keeps that OpenAI refused the sign-in. Without a credential directory there is no sign-in to mark. */
export function noteChatgptRejected(env: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(credentialHome(CHATGPT_STORE, env))) return
  writeFileSync(markPath(env), new Date().toISOString(), { mode: 0o600 })
}

/** Forgets an earlier refusal: the model answered. */
export function noteChatgptAnswered(env: NodeJS.ProcessEnv = process.env): void {
  rmSync(markPath(env), { force: true })
}

/** Whether a model runs on the owner's ChatGPT subscription. */
export function runsOnChatgpt(model: string): boolean {
  return model.startsWith(`${PROVIDER}/`)
}

/**
 * How the provider says it: a 401 passed through, or, since `loopzero-sdk` 0.15, the error it throws
 * once renewing the token did not help either.
 */
const SIGN_IN_TEXT = /\bauth_failed\b|\bHTTP 401\b|\brejected the stored sign-in\b/i

/** Whether a run failed because the provider refused its sign-in, however the run wraps the error. */
export function isChatgptSignInError(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    if (typeof e === 'string') return SIGN_IN_TEXT.test(e)
    if (!(e instanceof Error)) return false
    if (SIGN_IN_TEXT.test(e.message)) return true
    e = e.cause
  }
  return false
}

/** Runs one model call and keeps whether ChatGPT took the sign-in. The call's outcome is unchanged. */
export async function watchChatgptSignIn<R>(
  model: string,
  call: () => Promise<R>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<R> {
  if (!runsOnChatgpt(model)) return call()
  try {
    const answer = await call()
    noteChatgptAnswered(env)
    return answer
  } catch (error) {
    if (isChatgptSignInError(error)) noteChatgptRejected(env)
    throw error
  }
}
