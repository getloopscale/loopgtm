import { describe, expect, it, vi } from 'vitest'

vi.mock('../../analytics/project', () => ({
  projectAnalytics: vi.fn(async (projectId: string, weeks: number) => ({
    from: '2026-11-23',
    cloudflare: { state: 'ok', weeks: [] },
    searchConsole: {
      state: 'ok',
      site: 'https://www.getloopscale.com/',
      weeks: [{ week: '2026-11-30', clicks: 0, impressions: 10, position: 9.8 }],
    },
    published: [],
    asked: { projectId, weeks },
  })),
}))

const enqueue = vi.fn(async () => ({ jobId: 'job-1' }))
vi.mock('../../db/job-backend', () => ({ jobBackend: () => ({ enqueue }) }))
vi.mock('../../db', () => ({ getDb: () => ({}) }))
vi.mock('../../ranks/store', () => ({
  rankHistory: vi.fn(async () => [
    {
      id: 'k1',
      keyword: 'deploy ai agent',
      days: [{ day: '2026-12-01', clicks: 0, impressions: 4, position: 11 }],
    },
  ]),
}))

const { analyticsTool, CMO_TOOLS, rankingsTool, startTaskTool } = await import('./cmo')

const PROJECT = '69144fc7-e7e5-4844-8263-46a63c682e58'

describe('rank tracking from the chat', () => {
  it('reads the Google position per keyword and day', async () => {
    expect(CMO_TOOLS.map((t) => t.name)).toContain('rankings')
    const answer = JSON.parse(await rankingsTool.handler({ projectId: PROJECT }))
    expect(answer[0]).toEqual({
      keyword: 'deploy ai agent',
      days: [{ day: '2026-12-01', clicks: 0, impressions: 4, position: 11 }],
    })
  })

  it('starts the rank tracking job', async () => {
    await startTaskTool.handler({ projectId: PROJECT, task: 'track-ranks' })
    expect(enqueue).toHaveBeenCalledWith({ name: 'track-ranks', input: { projectId: PROJECT } })
  })
})

describe('the analytics tool of the CMO', () => {
  it('is one of the chat tools', () => {
    expect(CMO_TOOLS.map((t) => t.name)).toContain('analytics')
  })

  it('answers with the same report as the analytics page, four weeks unless asked', async () => {
    const answer = JSON.parse(
      await analyticsTool.handler({ projectId: '69144fc7-e7e5-4844-8263-46a63c682e58' }),
    )
    expect(answer.searchConsole.weeks[0]).toEqual({
      week: '2026-11-30',
      clicks: 0,
      impressions: 10,
      position: 9.8,
    })
    expect(answer.asked).toEqual({ projectId: '69144fc7-e7e5-4844-8263-46a63c682e58', weeks: 4 })
    const longer = JSON.parse(
      await analyticsTool.handler({ projectId: '69144fc7-e7e5-4844-8263-46a63c682e58', weeks: 12 }),
    )
    expect(longer.asked).toEqual({ projectId: '69144fc7-e7e5-4844-8263-46a63c682e58', weeks: 12 })
  })
})
