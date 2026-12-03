import { resolveProvider } from 'loopzero/server/agent'
import { describe, expect, it } from 'vitest'

import chat from './chat'

type Declared = { model: string; plugins?: readonly unknown[] }

describe('the chat agent', () => {
  it('declares the provider its model needs, so the server can resolve it', () => {
    const agent = chat as unknown as Declared
    // The server's own registry knows openrouter, openai, anthropic and ollama only; the ChatGPT
    // subscription provider reaches it through the plugins the agent declares (loopzero#579).
    // A resolution that fails for a missing credential got past "not registered", which is the bug.
    let message = ''
    try {
      resolveProvider(agent.model, { plugins: agent.plugins })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).not.toMatch(/not registered/)
  })
})
