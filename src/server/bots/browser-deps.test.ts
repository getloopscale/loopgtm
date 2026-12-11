import { beforeEach, describe, expect, it, vi } from 'vitest'

const built = vi.hoisted(() => ({ outboxes: 0, sent: 0 }))

vi.mock('./routine-outbox', () => ({
  routineOutbox: () => {
    built.outboxes++
    return {
      send: async () => {
        built.sent++
      },
    }
  },
}))

vi.mock('../browser/service', async (original) => ({
  ...(await original<typeof import('../browser/service')>()),
  defaultBrowserService: () => ({ viewerUrl: '/computer/' }),
}))

const { browserDeps } = await import('./browser-tools')

describe("a turn's browser", () => {
  beforeEach(() => {
    built.outboxes = 0
    built.sent = 0
  })

  it('builds no job queue for a turn in which the bot never asks the owner', () => {
    browserDeps(
      { projectId: 'p1', handle: 'scout', channel: 'app', chatKey: null },
      { TELEGRAM_OWNER_ID: '42' },
    )

    expect(built.outboxes).toBe(0)
  })

  it('hands a question for the owner to the job queue when the bot asks', async () => {
    const deps = browserDeps(
      { projectId: 'p1', handle: 'scout', channel: 'app', chatKey: null },
      { TELEGRAM_OWNER_ID: '42' },
    )

    await deps!.outbox.send(
      {
        platform: 'telegram',
        channel: { id: '42', type: 'dm' },
        text: 'Sign in, please',
        format: 'markdown',
      },
      { key: 'k1' },
    )

    expect(built.sent).toBe(1)
  })
})
