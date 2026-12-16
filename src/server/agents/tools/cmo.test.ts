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

const researchKeywords = vi.fn()
vi.mock('../../keywords/research', async (original) => ({
  ...(await original<typeof import('../../keywords/research')>()),
  researchKeywords,
}))

vi.mock('../../codefix/store', () => ({
  CodeFixError: class extends Error {},
  queueCodeFix: vi.fn(
    async (
      _db: unknown,
      input: { source: string; sourceId: string },
      job: (id: string) => unknown,
    ) => {
      await job('fix-1')
      return { id: 'fix-1', ...input }
    },
  ),
}))
vi.mock('../../writer/run', () => ({
  queueArticle: vi.fn(async (_db: unknown, _input: unknown, job: (id: string) => unknown) => {
    await job('article-1')
    return { id: 'article-1' }
  }),
}))

vi.mock('../../news/store', () => ({
  topNews: vi.fn(async () => [
    {
      title: 'Agent hosting gets cheaper',
      summary: 'Prices fell.',
      url: 'https://news.example/a',
      sources: ['Hacker News'],
      publishedAt: new Date('2026-12-05T10:00:00Z'),
    },
  ]),
}))

vi.mock('../../video/make', () => ({
  queueVideoVersions: vi.fn(async (_db: unknown, _input: unknown, job: (id: string) => unknown) => {
    await job('video-1')
    await job('video-2')
    return [
      { id: 'video-1', language: 'pt-BR' },
      { id: 'video-2', language: 'en' },
    ]
  }),
}))

const {
  analyticsTool,
  CMO_TOOLS,
  fixTool,
  keywordResearchTool,
  makeVideoTool,
  rankingsTool,
  readNewsTool,
  startTaskTool,
  writeArticleTool,
} = await import('./cmo')
const { readdirSync } = await import('node:fs')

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

describe('keyword research from the chat', () => {
  it('answers with the ideas, their volume and the gaps for the topic asked', async () => {
    expect(CMO_TOOLS.map((t) => t.name)).toContain('keyword_research')
    researchKeywords.mockResolvedValueOnce({ gaps: 1, keywords: [{ keyword: 'agent hosting' }] })

    const answer = JSON.parse(
      String(
        await keywordResearchTool.handler({ projectId: PROJECT, keywords: ['agent hosting'] }),
      ),
    )

    expect(researchKeywords).toHaveBeenCalledWith({}, PROJECT, {
      keywords: ['agent hosting'],
      url: undefined,
    })
    expect(answer).toEqual({ gaps: 1, keywords: [{ keyword: 'agent hosting' }] })
  })

  it('tells the owner to connect Google again when the sign in lacks Google Ads', async () => {
    const { GoogleAdsScopeMissingError } = await import('../../google/keyword-planner')
    researchKeywords.mockRejectedValueOnce(new GoogleAdsScopeMissingError())

    const answer = await keywordResearchTool.handler({
      projectId: PROJECT,
      competitorUrl: 'https://render.com/',
    })

    expect(answer).toBe(
      'Keyword research is not available: The Google sign in does not include Google Ads: press "Connect Google again" on the Setup page',
    )
  })

  it('lets any other failure reach the turn', async () => {
    researchKeywords.mockRejectedValueOnce(new Error('Keyword Planner request failed (500)'))
    await expect(
      keywordResearchTool.handler({ projectId: PROJECT, keywords: ['x y'] }),
    ).rejects.toThrow('Keyword Planner request failed (500)')
  })
})

describe('the news from the chat', () => {
  it("reads the week's top stories with their address and sources", async () => {
    const answer = JSON.parse(String(await readNewsTool.handler({ projectId: PROJECT })))
    expect(answer).toEqual([
      {
        title: 'Agent hosting gets cheaper',
        summary: 'Prices fell.',
        url: 'https://news.example/a',
        sources: ['Hacker News'],
        publishedAt: '2026-12-05T10:00:00.000Z',
      },
    ])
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

describe('every agent task over MCP', () => {
  // Jobs that are not an agent's task: they publish an approved card, run what an automation
  // already chose or the agents of a week one after the other, answer a chat message, apply a button pressed on Telegram or follow a Telegram
  // group that became a supergroup, or sum up on X a blog article the owner just approved.
  const NOT_AGENT_TASKS = [
    'bot-approval',
    // Queued by propose_brand_change and generate-brand, after a proposal is stored.
    'brand-preview',
    'bot-handoff',
    'bot-reminder',
    'discord-reply',
    'linkedin-article-summary',
    // Queued when a LinkedIn card with a link is published, to post the link as its first comment.
    'linkedin-first-comment',
    // Queued when an approved meeting action card is published.
    'meeting-action',
    // Queued by POST /api/projects/:id/meetings; a chat tool to call one comes later.
    'meeting-run',
    // Queued by the owner's question in a running meeting, keyed by the message.
    'meeting-answer',
    'publish-draft',
    'remember-owner-message',
    'routine-delivery',
    'run-automation',
    'run-routine',
    'run-week',
    'ship-article',
    // Queued by the slack-cards cron when an article goes online.
    'slack-article-live',
    'slack-card',
    'slack-card-press',
    'slack-card-refresh',
    'slack-reply',
    'telegram-card',
    'telegram-button',
    'telegram-migrate',
    'telegram-reply',
    'x-article-summary',
  ]

  it('can start each agent job from a chat tool, so Claude Code reaches all of them', async () => {
    enqueue.mockClear()
    for (const task of [
      'crawl',
      'write-documents',
      'seo-audit',
      'geo',
      'track-ranks',
      'marketing-mix',
      'news',
      'trend-check',
      'post-metrics',
      'github-metrics',
      'x-posts',
      'linkedin-posts',
      'reddit-replies',
      'release-posts',
      'find-creators',
      'brand',
    ] as const) {
      await startTaskTool.handler({ projectId: PROJECT, task })
    }
    await writeArticleTool.handler({ projectId: PROJECT, topic: 'how to deploy an agent' })
    await makeVideoTool.handler({ projectId: PROJECT, topic: 'going online' })
    await fixTool.handler({ source: 'audit', sourceId: PROJECT })
    const started = new Set(
      enqueue.mock.calls
        .map((call) => (call as unknown[])[0])
        .map((j) => (j as { name: string }).name),
    )
    const jobs = readdirSync(new URL('../../jobs', import.meta.url))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .map((f) => f.replace(/\.ts$/, ''))
      .filter((name) => !NOT_AGENT_TASKS.includes(name))
    expect([...started].sort()).toEqual(jobs.sort())
    expect(CMO_TOOLS.map((t) => t.name)).toContain('fix_with_pull_request')
    expect(enqueue).toHaveBeenCalledWith({
      name: 'draft-social',
      input: { projectId: PROJECT, channel: 'linkedin' },
    })
    expect(enqueue).toHaveBeenCalledWith({
      name: 'draft-social',
      input: { projectId: PROJECT, channel: 'x' },
    })
  })

  it('asks the coding agent for a pull request on an audit finding or a GEO gap', async () => {
    enqueue.mockClear()
    const answer = await fixTool.handler({ source: 'geo', sourceId: PROJECT })
    expect(enqueue).toHaveBeenCalledWith({ name: 'code-fix', input: { fixId: 'fix-1' } })
    expect(answer).toContain('fix-1')
  })
})
