import { describe, expect, it, vi } from 'vitest'

import {
  INSTRUCTIONS_CATEGORY,
  loopmemBotMemory,
  MemorySettingsError,
  memorySettings,
  NOTES_CATEGORY,
  REPORTED_CATEGORY,
} from './bot-memory'

/** A LoopMem server that answers from a list of stored notes, and records what it was sent. */
function fakeLoopmem(stored: { text: string; category: string; validUntil?: string }[]) {
  const sent: { url: string; body: unknown }[] = []
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const body = init.body ? JSON.parse(String(init.body)) : undefined
    sent.push({ url, body })
    if (url.includes('/v1/scopes/agent/')) {
      const category = new URL(url).searchParams.get('category')
      const items = stored
        .filter((m) => m.category === category)
        .map((m, i) => ({ id: `m${i}`, text: m.text, category: m.category }))
      return Response.json({ items })
    }
    if (url.endsWith('/v1/recall')) {
      return Response.json({
        results: stored
          .filter((m) => m.category === NOTES_CATEGORY)
          .map((m, i) => ({ id: `r${i}`, text: m.text, score: 0.9 })),
      })
    }
    return Response.json({ items: [{ id: 'new', text: 'stored' }] }, { status: 201 })
  })
  return { fetch, sent }
}

describe('memory settings', () => {
  it('turns the memory off when no LoopMem address is set', () => {
    expect(memorySettings({})).toBeNull()
  })

  it('refuses an address without the key that opens it', () => {
    expect(() => memorySettings({ LOOPMEM_URL: 'http://loopmem:8080' })).toThrow(
      MemorySettingsError,
    )
  })

  it('reads the address and the key', () => {
    expect(memorySettings({ LOOPMEM_URL: 'http://loopmem:8080/', LOOPMEM_API_KEY: ' k ' })).toEqual(
      { baseUrl: 'http://loopmem:8080', apiKey: 'k' },
    )
  })
})

describe('the memory a bot reads before a turn', () => {
  it("gives the bot's current instructions and the notes that match the question", async () => {
    const { fetch, sent } = fakeLoopmem([
      { text: 'Answer about traffic in Portuguese.', category: INSTRUCTIONS_CATEGORY },
      { text: 'The main competitor is Render.', category: NOTES_CATEGORY },
      { text: 'https://news.example/old', category: REPORTED_CATEGORY },
    ])
    const memory = loopmemBotMemory(
      { baseUrl: 'http://loopmem:8080', apiKey: 'k' },
      { fetch, enqueue: vi.fn() },
    )
    const read = await memory.read('bot-1', 'Who do we compete with?')
    expect(read).toEqual({
      instructions: ['Answer about traffic in Portuguese.'],
      notes: ['The main competitor is Render.'],
      reported: ['https://news.example/old'],
    })
    const recall = sent.find((s) => s.url.endsWith('/v1/recall'))
    expect(recall?.body).toMatchObject({ agentId: 'bot-1', query: 'Who do we compete with?' })
  })

  it("hands an owner's message to the queue instead of waiting for the extraction", async () => {
    const enqueue = vi.fn(async () => {})
    const { fetch } = fakeLoopmem([])
    const memory = loopmemBotMemory(
      { baseUrl: 'http://loopmem:8080', apiKey: 'k' },
      { fetch, enqueue },
    )
    await memory.noteOwnerMessage({
      botId: 'bot-1',
      messageId: 'msg-1',
      text: 'From now on, no emojis.',
    })
    expect(enqueue).toHaveBeenCalledWith({
      botId: 'bot-1',
      messageId: 'msg-1',
      text: 'From now on, no emojis.',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps an instruction as it is, and retires the one it replaces', async () => {
    const { fetch, sent } = fakeLoopmem([
      { text: 'Report weekly visits as a bar chart.', category: INSTRUCTIONS_CATEGORY },
    ])
    const memory = loopmemBotMemory(
      { baseUrl: 'http://loopmem:8080', apiKey: 'k' },
      { fetch, enqueue: vi.fn() },
    )
    const result = await memory.rememberInstruction('bot-1', {
      text: 'Report weekly visits as a line chart.',
      replaces: 'Report weekly visits as a bar chart.',
    })
    expect(result).toEqual({ replaced: true })
    const remember = sent.find((s) => s.url.endsWith('/v1/remember'))
    expect(remember?.body).toMatchObject({
      agentId: 'bot-1',
      text: 'Report weekly visits as a line chart.',
      infer: false,
      category: INSTRUCTIONS_CATEGORY,
    })
    const forget = sent.find((s) => s.url.endsWith('/v1/forget'))
    expect(forget?.body).toEqual({ memoryId: 'm0' })
  })
})

describe('what a bot already reported', () => {
  it('keeps each address once, so the next run can leave it out', async () => {
    const { fetch, sent } = fakeLoopmem([])
    const memory = loopmemBotMemory(
      { baseUrl: 'http://loopmem:8080', apiKey: 'k' },
      { fetch, enqueue: vi.fn() },
    )
    await memory.noteReported('bot-1', ['https://news.example/a', 'https://news.example/a'])
    const stored = sent.filter((s) => s.url.endsWith('/v1/remember')).map((s) => s.body)
    expect(stored).toEqual([
      expect.objectContaining({
        agentId: 'bot-1',
        text: 'https://news.example/a',
        category: REPORTED_CATEGORY,
        infer: false,
        idempotencyKey: 'reported:bot-1:https://news.example/a',
      }),
    ])
  })
})
