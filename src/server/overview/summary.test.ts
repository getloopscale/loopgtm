import { describe, expect, it } from 'vitest'

import { geoSummary, needsOf } from './summary'

describe('how often each AI assistant cites the site', () => {
  it("counts each prompt's latest answer per engine, skipping failed answers", () => {
    const answer = (
      engine: string,
      askedAt: string,
      domainCited: boolean | null,
      error?: string,
    ) => ({
      engine,
      askedAt: new Date(askedAt),
      domainCited,
      error: error ?? null,
    })
    expect(
      geoSummary([
        {
          answers: [
            answer('chatgpt', '2026-12-06', true),
            answer('chatgpt', '2026-12-01', false),
            answer('gemini', '2026-12-06', false),
          ],
        },
        {
          answers: [
            answer('chatgpt', '2026-12-06', false),
            answer('gemini', '2026-12-06', null, 'quota'),
            answer('gemini', '2026-12-01', true),
          ],
        },
      ]),
    ).toEqual([
      { engine: 'chatgpt', cited: 1, asked: 2 },
      { engine: 'gemini', cited: 1, asked: 2 },
    ])
  })
})

describe('what waits for the owner', () => {
  const base = {
    waitingCards: 0,
    failedCards: 0,
    failedRuns: 0,
    chatgptConnected: true,
    social: [] as { platform: 'linkedin' | 'x'; configured: boolean; connected: boolean }[],
    google: {
      state: 'connected',
      permissions: { searchConsole: true, analytics: true, ads: true },
    } as const,
  }

  it('is empty when everything is in order', () => {
    expect(needsOf(base)).toEqual([])
  })

  it('lists cards to approve first, then failures, then connections', () => {
    expect(
      needsOf({
        ...base,
        waitingCards: 3,
        failedCards: 1,
        failedRuns: 2,
        chatgptConnected: false,
        social: [
          { platform: 'linkedin', configured: true, connected: false },
          { platform: 'x', configured: false, connected: false },
          { platform: 'tiktok', configured: true, connected: false },
        ],
        google: {
          state: 'connected',
          permissions: { searchConsole: true, analytics: true, ads: false },
        },
      }),
    ).toEqual([
      { kind: 'cards', count: 3 },
      { kind: 'failed_cards', count: 1 },
      { kind: 'failed_runs', count: 2 },
      { kind: 'chatgpt' },
      { kind: 'connect', platform: 'linkedin' },
      { kind: 'connect', platform: 'tiktok' },
      { kind: 'google', reason: 'missing_permission' },
    ])
  })

  it('asks to connect Google when it is configured but not connected, and says nothing when it is not configured', () => {
    expect(needsOf({ ...base, google: { state: 'not_connected' } })).toEqual([
      { kind: 'google', reason: 'not_connected' },
    ])
    expect(needsOf({ ...base, google: { state: 'not_configured' } })).toEqual([])
    expect(needsOf({ ...base, google: { state: 'failed' } })).toEqual([
      { kind: 'google', reason: 'failed' },
    ])
  })
})
