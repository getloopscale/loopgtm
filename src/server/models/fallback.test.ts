import { RateLimitError } from 'loopzero-sdk/errors'
import { describe, expect, it } from 'vitest'

import {
  isModelLimitError,
  isProviderBusyError,
  modelChoices,
  withModelFallback,
  type ModelChoice,
} from './fallback'

const primary: ModelChoice = { model: 'openai-chatgpt/gpt-6.2-sol' }
const reserve: ModelChoice = { model: 'google/gemini-flash-latest', apiKey: 'g-key' }

describe('telling a usage limit from other failures', () => {
  it('knows a rate limit and a spent quota, however the run wraps them', () => {
    expect(isModelLimitError(new RateLimitError('slow down', { code: 'openai_rate_limit' }))).toBe(
      true,
    )
    expect(
      isModelLimitError(new Error('Delegation failed', { cause: new RateLimitError('x') })),
    ).toBe(true)
    expect(isModelLimitError(new Error('google API error: rate_limit (HTTP 429)'))).toBe(true)
    expect(isModelLimitError(new Error('You have hit your usage limit. Try again later.'))).toBe(
      true,
    )
    expect(isModelLimitError(new Error('insufficient_quota'))).toBe(true)
    // The SDK may keep the provider's error as text in `cause`.
    expect(
      isModelLimitError(new Error('failed', { cause: 'openai API error: rate_limit (HTTP 429)' })),
    ).toBe(true)
  })

  it('leaves every other failure alone', () => {
    expect(isModelLimitError(new Error('google API error: invalid_request (HTTP 400)'))).toBe(false)
    expect(isModelLimitError(new Error('@scout cannot start "geo"'))).toBe(false)
    expect(isModelLimitError(new Error('failed', { cause: 'unknown (HTTP 404)' }))).toBe(false)
  })
})

describe('telling a provider that is too busy from other failures', () => {
  it('knows an overloaded or unavailable provider, also as the cause of a wrapped error', () => {
    expect(
      isProviderBusyError(
        new Error(
          'Delegation to agent "x" failed: Our servers are currently overloaded. Please try again later. (server_is_overloaded)',
        ),
      ),
    ).toBe(true)
    expect(
      isProviderBusyError(new Error('failed', { cause: 'service_unavailable (HTTP 503)' })),
    ).toBe(true)
  })

  it('leaves a usage limit, a refusal and a crash to their own handling', () => {
    expect(isProviderBusyError(new RateLimitError('slow down'))).toBe(false)
    expect(isProviderBusyError(new Error('Invalid input for submit_result: summary'))).toBe(false)
    expect(isProviderBusyError(new Error('worker killed'))).toBe(false)
  })
})

describe('the models a bot may run on', () => {
  it('is the main model, then Gemini with its key when GEMINI_API_KEY is set', () => {
    expect(modelChoices({ GEMINI_API_KEY: 'g-key' })).toEqual([
      { model: 'openai-chatgpt/gpt-6.2-sol' },
      { model: 'google/gemini-flash-latest', apiKey: 'g-key' },
    ])
  })

  it('takes the reserve from LLM_FALLBACK_MODEL, with the key its provider reads', () => {
    expect(
      modelChoices({
        LLM_FALLBACK_MODEL: 'openrouter/qwen/qwen3',
        OPENROUTER_API_KEY: 'or-key',
      })[1],
    ).toEqual({ model: 'openrouter/qwen/qwen3', apiKey: 'or-key' })
  })

  it('has no reserve when it is turned off or its key is missing', () => {
    expect(modelChoices({ GEMINI_API_KEY: 'g-key', LLM_FALLBACK_MODEL: 'none' })).toHaveLength(1)
    expect(modelChoices({})).toHaveLength(1)
    expect(modelChoices({ LLM_FALLBACK_MODEL: 'openrouter/qwen/qwen3' })).toHaveLength(1)
  })
})

describe('running on the reserve model', () => {
  it('answers on the reserve when the main model hits its limit, and says which one answered', async () => {
    const tried: ModelChoice[] = []
    const out = await withModelFallback([primary, reserve], async (choice) => {
      tried.push(choice)
      if (choice === primary) throw new RateLimitError('429 from the provider')
      return 'answer'
    })
    expect(out).toEqual({
      value: 'answer',
      model: 'google/gemini-flash-latest',
      fellBackFrom: primary.model,
    })
    expect(tried).toEqual([primary, reserve])
  })

  it('stays on the main model when it answers', async () => {
    const out = await withModelFallback([primary, reserve], async () => 'answer')
    expect(out).toEqual({ value: 'answer', model: primary.model, fellBackFrom: null })
  })

  it('does not change model for a failure that is not a limit', async () => {
    let calls = 0
    await expect(
      withModelFallback([primary, reserve], async () => {
        calls++
        throw new Error('invalid_request (HTTP 400)')
      }),
    ).rejects.toThrow(/HTTP 400/)
    expect(calls).toBe(1)
  })

  it('does not run again once a tool was called, so nothing the bot did happens twice', async () => {
    let calls = 0
    await expect(
      withModelFallback(
        [primary, reserve],
        async () => {
          calls++
          throw new RateLimitError('limit after a tool call')
        },
        { toolWasCalled: () => true },
      ),
    ).rejects.toThrow(/limit after a tool call/)
    expect(calls).toBe(1)
  })

  it('fails naming both models when the reserve fails too', async () => {
    await expect(
      withModelFallback([primary, reserve], async (choice) => {
        throw new RateLimitError(`${choice.model} is out`)
      }),
    ).rejects.toThrow(/google\/gemini-flash-latest is out/)
  })
})
