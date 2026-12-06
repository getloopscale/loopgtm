import { describe, expect, it } from 'vitest'

import { searchX, xSearchConfig } from './search'

const reply = {
  output: [
    { type: 'custom_tool_call', name: 'x_keyword_search' },
    {
      type: 'message',
      content: [{ type: 'output_text', text: 'Two hosting services shut down this week.' }],
    },
  ],
  citations: ['https://x.com/a/status/1', 'https://x.com/b/status/2'],
  usage: {
    input_tokens: 7821,
    output_tokens: 1419,
    cost_in_usd_ticks: 615_765_500,
    server_side_tool_usage_details: { x_search_calls: 1, x_posts_fetched: 10 },
  },
}

describe('asking xAI to search X', () => {
  it('sends the question with the x_search tool, limited to the recent days', async () => {
    let sent: { url: string; body: Record<string, unknown>; auth: string | null } | null = null
    await searchX('What do vibe coders say about deploys?', {
      apiKey: 'xai-test',
      model: 'grok-4.3',
      days: 7,
      now: new Date('2026-12-06T10:00:00Z'),
      fetch: async (url, init) => {
        sent = {
          url: String(url),
          body: JSON.parse(String(init?.body)),
          auth: new Headers(init?.headers).get('authorization'),
        }
        return Response.json(reply)
      },
    })
    expect(sent!.url).toBe('https://api.x.ai/v1/responses')
    expect(sent!.auth).toBe('Bearer xai-test')
    expect(sent!.body).toMatchObject({
      model: 'grok-4.3',
      tools: [{ type: 'x_search', from_date: '2026-11-29' }],
    })
  })

  it('returns the answer, the posts it cites, the posts it read and what it cost', async () => {
    const result = await searchX('q', {
      apiKey: 'k',
      model: 'grok-4.3',
      days: 7,
      fetch: async () => Response.json(reply),
    })
    expect(result).toEqual({
      answer: 'Two hosting services shut down this week.',
      citations: ['https://x.com/a/status/1', 'https://x.com/b/status/2'],
      postsRead: 10,
      inputTokens: 7821,
      outputTokens: 1419,
      // xAI reports cost in ticks of one ten-billionth of a dollar.
      costUsd: 0.06157655,
    })
  })

  it('fails with what xAI says when it refuses the call', async () => {
    await expect(
      searchX('q', {
        apiKey: 'k',
        model: 'grok-4.3',
        days: 7,
        fetch: async () => Response.json({ error: 'Your team has no credits' }, { status: 403 }),
      }),
    ).rejects.toThrow(/xAI x_search failed \(403\).*no credits/)
  })
})

describe('the configuration of X search', () => {
  it('needs XAI_API_KEY, and caps the month at US$10 unless told otherwise', () => {
    expect(xSearchConfig({})).toBeNull()
    expect(xSearchConfig({ XAI_API_KEY: 'k' })).toEqual({
      apiKey: 'k',
      model: 'grok-4.3',
      days: 7,
      monthlyCapUsd: 10,
    })
    expect(
      xSearchConfig({ XAI_API_KEY: 'k', XAI_SEARCH_MODEL: 'grok-4.7', XAI_MONTHLY_USD: '25' }),
    ).toMatchObject({ model: 'grok-4.7', monthlyCapUsd: 25 })
  })
})
