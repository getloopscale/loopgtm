import { describe, expect, it } from 'vitest'

import {
  metricQuery,
  MetricUnavailableError,
  runMetric,
  weeksOf,
  type AnalysisSources,
} from './catalog'
import { evalWorld } from './eval/fixture'

const world = evalWorld(new Date('2026-12-09T10:00:00Z'))
const read = (
  query: Parameters<typeof metricQuery.parse>[0],
  sources: AnalysisSources = world.sources,
) => runMetric(sources, metricQuery.parse(query))

describe('the weeks a weekly metric covers', () => {
  it('are complete weeks, Monday first, newest last, and the week in progress only when asked', () => {
    expect(weeksOf('2026-12-09', 3, false)).toEqual(['2026-11-16', '2026-11-23', '2026-11-30'])
    expect(weeksOf('2026-12-09', 2, true)).toEqual(['2026-11-30', '2026-12-07'])
  })
})

describe('traffic', () => {
  it('lists the complete weeks with visits and sign ups, and works out total, latest and change', async () => {
    const result = await read({ metric: 'traffic', weeks: 4 })
    expect(result.rows.map((r) => r.week)).toEqual(world.weeks.slice(-4))
    expect(result.rows.map((r) => r.visits)).toEqual([1240, 650, 820, 905])
    const stat = (key: string, column: string) =>
      result.stats.find((s) => s.key === key && s.column === column)?.value
    expect(stat('total', 'visits')).toBe(3615)
    expect(stat('last', 'visits')).toBe(905)
    expect(stat('previous', 'visits')).toBe(820)
    expect(stat('change', 'visits')).toBe(85)
    expect(stat('change_pct', 'visits')).toBeCloseTo(85 / 820)
    expect(stat('total', 'signups')).toBe(6 + 1 + 5 + 8)
    expect(stat('total', 'conversion')).toBeUndefined()
    expect(result.from).toBe(world.weeks.at(-4))
    expect(result.to).toBe('2026-12-06')
  })

  it('adds the week in progress when asked, and says it is partial', async () => {
    const result = await read({ metric: 'traffic', weeks: 2, include_current_week: true })
    expect(result.rows.map((r) => r.week)).toEqual([world.weeks.at(-1), world.currentWeek])
    expect(result.notes.join(' ')).toContain('in progress')
  })

  it('refuses with the reason when Cloudflare is not configured', async () => {
    const sources: AnalysisSources = {
      ...world.sources,
      analytics: async (weeks) => ({
        ...world.analytics(weeks),
        cloudflare: { state: 'not_configured', missing: ['CLOUDFLARE_API_TOKEN'] },
      }),
    }
    await expect(read({ metric: 'traffic' }, sources)).rejects.toThrow(MetricUnavailableError)
    await expect(read({ metric: 'traffic' }, sources)).rejects.toThrow(/CLOUDFLARE_API_TOKEN/)
  })
})

describe('signups_by_source', () => {
  it('gives one row per week and source, and the total of each source, largest first', async () => {
    const result = await read({ metric: 'signups_by_source', weeks: 8 })
    const totals = result.stats.map((s) => [s.key, s.value])
    expect(totals[0]).toEqual(['total', 32])
    expect(totals[1]).toEqual(['total_organic', 18])
    expect(result.rows.every((r) => typeof r.source === 'string')).toBe(true)
  })
})

describe('clicks_by_channel', () => {
  const withClicks: AnalysisSources = {
    ...world.sources,
    analytics: async (weeks) => ({
      ...world.analytics(weeks),
      shortLinks: {
        state: 'ok',
        weeks: [
          { week: '2026-11-23', channel: 'x', page: 'loopzero', piece: 'series-01', clicks: 9 },
          { week: '2026-11-30', channel: 'devto', page: 'loopzero', piece: 'series-01', clicks: 2 },
          { week: '2026-11-30', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 3 },
          { week: '2026-12-07', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 5 },
        ],
      },
    }),
  }

  it('gives one row per week, channel and post, and the total of each channel, largest first', async () => {
    const result = await read({ metric: 'clicks_by_channel', weeks: 1 }, withClicks)
    expect(result.rows).toEqual([
      { week: '2026-11-30', channel: 'devto', page: 'loopzero', piece: 'series-01', clicks: 2 },
      { week: '2026-11-30', channel: 'x', page: 'loopzero', piece: 'series-02', clicks: 3 },
    ])
    expect(result.stats.map((s) => [s.key, s.value])).toEqual([
      ['total', 5],
      ['total_x', 3],
      ['total_devto', 2],
    ])
  })

  it('refuses with the reason when the site does not count its short links', async () => {
    await expect(read({ metric: 'clicks_by_channel' })).rejects.toThrow(MetricUnavailableError)
    await expect(read({ metric: 'clicks_by_channel' })).rejects.toThrow(/short_link_clicks/)
  })
})

describe('search', () => {
  it('gives clicks, impressions and position, and no total of a position', async () => {
    const result = await read({ metric: 'search', weeks: 2 })
    expect(result.rows.map((r) => r.position)).toEqual([9.1, 8.6])
    expect(result.stats.find((s) => s.key === 'total' && s.column === 'position')).toBeUndefined()
    expect(
      result.stats.find((s) => s.key === 'change' && s.column === 'position')?.value,
    ).toBeCloseTo(-0.5)
  })

  it('says Google is not connected rather than giving zeros', async () => {
    const sources: AnalysisSources = {
      ...world.sources,
      analytics: async (weeks) => ({
        ...world.analytics(weeks),
        searchConsole: { state: 'not_connected' },
      }),
    }
    await expect(read({ metric: 'search' }, sources)).rejects.toThrow(/not connected/)
  })
})

describe('published', () => {
  it('adds the items of each week and channel', async () => {
    const result = await read({ metric: 'published', weeks: 8 })
    expect(result.stats.find((s) => s.key === 'total_blog')?.value).toBe(10)
  })

  it('gives the items of the last complete week and of the week before, every channel added up', async () => {
    const result = await read({ metric: 'published', weeks: 8 })
    const weekTotal = (week: string) =>
      result.rows.filter((r) => r.week === week).reduce((sum, r) => sum + Number(r.items), 0)
    const stat = (key: string) =>
      result.stats.find((s) => s.key === key && s.column === 'items')?.value
    expect(stat('last')).toBe(weekTotal(world.weeks.at(-1)!))
    expect(stat('previous')).toBe(weekTotal(world.weeks.at(-2)!))
    expect(stat('last')).toBeGreaterThan(0)
  })
})

describe('keyword_ranks', () => {
  it('gives each keyword its latest position, its position at the start and the change', async () => {
    const result = await read({ metric: 'keyword_ranks', days: 28 })
    const hosting = result.rows.find((r) => r.keyword === 'agent hosting')!
    expect(hosting.position).toBe(7.5)
    expect(hosting.start_position).toBeCloseTo(15.2)
    expect(hosting.change).toBeCloseTo(7.5 - 15.2)
  })

  it('gives one keyword per day, and names the tracked ones when the keyword is not tracked', async () => {
    const result = await read({ metric: 'keyword_ranks', keyword: 'Agent Hosting', days: 7 })
    expect(result.rows).toHaveLength(8)
    expect(result.rows.at(-1)!.day).toBe(world.today)
    await expect(read({ metric: 'keyword_ranks', keyword: 'cheap hosting' })).rejects.toThrow(
      /not tracked.*agent hosting/,
    )
  })
})

describe('ai_citations', () => {
  it('counts per assistant the prompts whose latest answer cited the site', async () => {
    const result = await read({ metric: 'ai_citations' })
    expect(result.rows).toEqual([
      { engine: 'chatgpt', prompts: 5, cited: 2, named: 3, cited_rate: 0.4 },
      { engine: 'gemini', prompts: 5, cited: 1, named: 1, cited_rate: 0.2 },
    ])
  })

  it('leaves out an answer that failed', async () => {
    const geo = world.geo.map((p, i) =>
      i === 0 ? { ...p, answers: p.answers.map((a) => ({ ...a, error: 'timeout' })) } : p,
    )
    const result = await read(
      { metric: 'ai_citations' },
      { ...world.sources, geo: async () => geo },
    )
    expect(result.rows[0]).toMatchObject({ engine: 'chatgpt', prompts: 4, cited: 1 })
  })
})

describe('post_performance and audit_findings', () => {
  it('list the posts by impressions and the findings by kind', async () => {
    const posts = await read({ metric: 'post_performance' })
    expect(posts.rows[0]).toMatchObject({ impressions: 4210, engagements: 96 })
    const audit = await read({ metric: 'audit_findings' })
    expect(audit.stats[0]).toMatchObject({ key: 'total', value: 19 })
    expect(audit.rows[0]).toEqual({ kind: 'missing_meta_description', findings: 6 })
  })

  it('say there is no data instead of an empty table', async () => {
    const empty = { ...world.sources, posts: async () => [], audit: async () => null }
    await expect(read({ metric: 'post_performance' }, empty)).rejects.toThrow(
      MetricUnavailableError,
    )
    await expect(read({ metric: 'audit_findings' }, empty)).rejects.toThrow(MetricUnavailableError)
  })
})

describe('a metric outside the catalog', () => {
  it('is refused at the boundary, naming the ones that exist', () => {
    const parsed = metricQuery.safeParse({ metric: 'revenue' })
    expect(parsed.success).toBe(false)
    expect(JSON.stringify(parsed.error?.issues)).toContain('traffic')
  })
})

describe('sample analytics', () => {
  it('names every analytics source as sample data, so a citation never passes for a real reading', async () => {
    const sample: AnalysisSources = {
      ...world.sources,
      analytics: async (span) => ({
        ...(await world.sources.analytics(span)),
        sample: 'sample data',
      }),
    }
    for (const metric of ['traffic', 'signups_by_source', 'search'] as const) {
      const result = await read({ metric, weeks: 4 }, sample)
      expect(result.source, metric).toMatch(/, sample data$/)
      expect(result.sample, metric).toBe(true)
    }
    const published = await read({ metric: 'published', weeks: 4 }, sample)
    expect(published.source).not.toMatch(/sample data/)
    expect(published.sample).toBeUndefined()
  })
})
