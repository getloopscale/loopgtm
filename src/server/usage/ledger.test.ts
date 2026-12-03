import { describe, expect, it } from 'vitest'

import { usageOfRun } from './ledger'

describe('the usage of one agent run', () => {
  it('keeps the tokens and the price the SDK reported', () => {
    expect(
      usageOfRun({ cost: 0.0123, tokens: 1500, tokensInput: 1200, tokensOutput: 300 }),
    ).toEqual({
      inputTokens: 1200,
      outputTokens: 300,
      costUsd: 0.0123,
    })
  })

  it('records an unknown cost as null, never as free', () => {
    expect(
      usageOfRun({ cost: 0, costUnknown: true, tokens: 900, tokensInput: 700, tokensOutput: 200 }),
    ).toEqual({ inputTokens: 700, outputTokens: 200, costUsd: null })
  })

  it('puts the whole count in input when the SDK gave no split', () => {
    expect(usageOfRun({ cost: 0.5, tokens: 40 })).toEqual({
      inputTokens: 40,
      outputTokens: 0,
      costUsd: 0.5,
    })
  })
})
