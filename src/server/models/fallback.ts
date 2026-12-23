import { runWithApiErrorHandling } from 'loopzero-agents'
import { RateLimitError } from 'loopzero-sdk/errors'

import { watchChatgptSignIn } from './chatgpt-health'
import { agentModel } from './model'

/** A model to run on, with its own key when its provider needs one the main model does not. */
export type ModelChoice = { model: string; apiKey?: string }

/** The reserve when `LLM_FALLBACK_MODEL` is not set and `GEMINI_API_KEY` is: answered on 2026-12-06. */
export const DEFAULT_FALLBACK_MODEL = 'google/gemini-flash-latest'

/** The variable each provider of a reserve model reads its key from. */
const KEY_ENV: Record<string, string> = {
  google: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
}

/**
 * The models a turn may run on, in order: the main model, then the reserve when one is set and its
 * key is there. `LLM_FALLBACK_MODEL=none` turns the reserve off.
 */
export function modelChoices(env: NodeJS.ProcessEnv = process.env): ModelChoice[] {
  const main: ModelChoice = { model: agentModel(env) }
  const reserve = env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL
  if (reserve === 'none' || reserve === main.model) return [main]
  const keyEnv = KEY_ENV[reserve.split('/')[0] ?? '']
  const apiKey = keyEnv ? env[keyEnv] : undefined
  return apiKey ? [main, { model: reserve, apiKey }] : [main]
}

const LIMIT_TEXT = /\b429\b|rate[ _-]?limit|usage limit|insufficient_quota|quota exceeded/i

/**
 * Whether a run failed because its provider refused more calls for now (HTTP 429, a rate limit, a
 * spent quota or the subscription's usage limit). The run may wrap the provider error, so the whole
 * chain of causes is checked.
 */
export function isModelLimitError(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    if (e instanceof RateLimitError) return true
    if (typeof e === 'string') return LIMIT_TEXT.test(e)
    if (!(e instanceof Error)) return false
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /rate_limit/.test(code)) return true
    if (LIMIT_TEXT.test(e.message)) return true
    e = e.cause
  }
  return false
}

const BUSY_TEXT = /\boverloaded\b|service[_ ]unavailable|\bHTTP 50[23]\b/i

/**
 * Whether a run failed because its provider was too busy to answer (overloaded, HTTP 503). Unlike a
 * usage limit, the same model is worth a second try a few seconds later.
 */
export function isProviderBusyError(error: unknown): boolean {
  for (let e: unknown = error, depth = 0; e && depth < 5; depth++) {
    if (typeof e === 'string') return BUSY_TEXT.test(e)
    if (!(e instanceof Error)) return false
    if (BUSY_TEXT.test(e.message)) return true
    e = e.cause
  }
  return false
}

/**
 * Runs a turn on the first model, and again from the start on the next one when it hit a usage
 * limit. A turn that already called a tool is not run again, so nothing it did happens twice.
 * Returns the answer, the model that gave it and the model it fell back from, if any.
 */
export async function withModelFallback<R>(
  choices: readonly ModelChoice[],
  run: (choice: ModelChoice) => Promise<R>,
  opts: { toolWasCalled?: () => boolean; env?: NodeJS.ProcessEnv } = {},
): Promise<{ value: R; model: string; fellBackFrom: string | null }> {
  if (choices.length === 0) throw new Error('withModelFallback needs at least one model')
  let index = 0
  const value = await runWithApiErrorHandling(
    () => {
      const choice = choices[index]!
      return watchChatgptSignIn(choice.model, () => run(choice), opts.env)
    },
    {
      maxAttempts: choices.length,
      processApiError: ({ error }) => {
        const retry =
          index + 1 < choices.length && isModelLimitError(error) && !opts.toolWasCalled?.()
        if (retry) index++
        return { retry }
      },
    },
  )
  return {
    value,
    model: choices[index]!.model,
    fellBackFrom: index > 0 ? choices[0]!.model : null,
  }
}
