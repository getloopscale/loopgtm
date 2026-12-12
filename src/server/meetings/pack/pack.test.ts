import { describe, expect, it } from 'vitest'

import type { OverviewView } from '../../../shared/panel'
import { MetricUnavailableError, type AnalysisSources } from '../../analysis/catalog'
import { lookupCitation, type CitationBench } from '../../analysis/citations'
import { diagnose } from '../../overview/diagnosis'
import { buildPack, packBench, type PackDeps } from './build'
import { packFacts } from './facts'
import { overviewResult } from './overview'
import { queueResult } from './queue'

const DAYS = Array.from({ length: 28 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 14 + i)).toISOString().slice(0, 10),
)
const TODAY = '2026-12-12'

/** 28 days of visits: 10 a day in the 7 before the last 7, then 7 a day. */
const VISITS = DAYS.map((_, i) => (i >= 21 ? 7 : i >= 14 ? 10 : 3))

function overview(over: Partial<OverviewView> = {}): OverviewView {
  const base = {
    days: DAYS,
    visits: { state: 'ok' as const, value: { daily: VISITS } },
    signups: { state: 'ok' as const, value: { daily: DAYS.map(() => 1) } },
    search: {
      state: 'ok' as const,
      value: {
        impressions: DAYS.map((_, i) => (i === 27 ? null : 20)),
        clicks: DAYS.map((_, i) => (i === 27 ? null : 1)),
        position: DAYS.map((_, i) => (i === 27 ? null : i >= 20 ? 9 : 6)),
      },
    },
    published: {
      days: [{ day: DAYS[25]!, channels: [{ channel: 'x', count: 2 }] }],
      weeks: [],
    },
    geo: { state: 'missing' as const, reason: 'no_prompts' },
    audit: { state: 'missing' as const, reason: 'no_audit' },
    ...over,
  }
  return {
    projectId: 'p1',
    generatedAt: `${TODAY}T08:00:00Z`,
    activity: [],
    ...base,
    diagnosis: diagnose({ ...base, needs: [] }),
  }
}

function bench(result: ReturnType<typeof overviewResult>): CitationBench {
  return { result: (ref) => (ref === 'q1' ? { result } : undefined), charts: [] }
}

describe('the overview result of a pack', () => {
  it('reads the last 7 complete days and the 7 before, as the diagnosis does', () => {
    const view = overview()
    const result = overviewResult(view)
    const b = bench(result)
    expect(lookupCitation(b, 'q1', 'last', 'visits')?.value).toBe(49)
    expect(lookupCitation(b, 'q1', 'previous', 'visits')?.value).toBe(70)
    expect(lookupCitation(b, 'q1', 'change_pct', 'visits')?.value).toBe(
      view.diagnosis.areas.visits.change,
    )
  })

  it('marks the position as lower is better', () => {
    const result = overviewResult(overview())
    expect(result.columns.find((c) => c.key === 'position')?.lowerIsBetter).toBe(true)
  })

  it('gives no 14 day total, which would mean nothing', () => {
    const result = overviewResult(overview())
    expect(result.stats.some((s) => s.key === 'total')).toBe(false)
  })

  it('leaves visits out with the reason when Cloudflare is not connected', () => {
    const result = overviewResult(
      overview({ visits: { state: 'missing', reason: 'not_configured' } }),
    )
    expect(lookupCitation(bench(result), 'q1', 'last', 'visits')).toBeNull()
    expect(result.notes.join(' ')).toMatch(/visits.*not_configured/i)
  })
})

describe('the queue result of a pack', () => {
  it('counts the cards waiting and failed now, and what goes out in the next 7 days', () => {
    const result = queueResult({
      today: TODAY,
      waiting: 4,
      failed: 1,
      scheduled: [{ channel: 'x' }, { channel: 'x' }, { channel: 'linkedin' }],
    })
    const b: CitationBench = { result: () => ({ result }), charts: [] }
    expect(lookupCitation(b, 'q7', 'now', 'waiting')?.value).toBe(4)
    expect(lookupCitation(b, 'q7', 'now', 'failed')?.value).toBe(1)
    expect(lookupCitation(b, 'q7', 'now', 'scheduled_x')?.value).toBe(2)
    expect(result.columns.find((c) => c.key === 'failed')?.lowerIsBetter).toBe(true)
  })
})

describe('the facts of a pack', () => {
  it('turns every figure and every cell into a fact with its period and source', () => {
    const result = overviewResult(overview())
    const facts = packFacts(
      { ref: 'q1', origin: { kind: 'overview' }, result, readAt: new Date() },
      { today: TODAY },
    )
    const last = facts.find((f) => f.id === 'q1.last.visits')
    expect(last).toMatchObject({ value: 49, trackable: true, stale: false, lowerIsBetter: false })
    const cell = facts.find((f) => f.id === 'q1.2.visits')
    expect(cell).toMatchObject({ value: 49, trackable: false })
  })

  it('makes a figure older than the agenda allows stale, and so not trackable', () => {
    const result = {
      ...overviewResult(overview()),
      from: '2026-10-01',
      to: '2026-10-20',
    }
    const facts = packFacts(
      { ref: 'q1', origin: { kind: 'overview' }, result, readAt: new Date() },
      { today: TODAY, maxAgeDays: 14 },
    )
    expect(facts.find((f) => f.id === 'q1.last.visits')).toMatchObject({
      stale: true,
      trackable: false,
    })
  })
})

function sources(over: Partial<AnalysisSources> = {}): AnalysisSources {
  return {
    today: () => TODAY,
    analytics: async () => {
      throw new MetricUnavailableError('Cloudflare Web Analytics is not configured.')
    },
    ranks: async () => [],
    geo: async () => [],
    posts: async () => [],
    audit: async () => null,
    ...over,
  }
}

function deps(over: Partial<PackDeps> = {}): PackDeps {
  return {
    today: () => TODAY,
    metrics: sources(),
    overview: async () => overview(),
    queue: async () => ({ today: TODAY, waiting: 0, failed: 0, scheduled: [] }),
    news: async () => [],
    competitors: async () => ({ site: 'acme.example', competitors: [], answers: [] }),
    publishedItems: async () => [],
    document: async () => null,
    ...over,
  }
}

describe('building a pack', () => {
  it('records a source that cannot be read, with its reason, and goes on', async () => {
    const pack = await buildPack(
      [{ kind: 'overview' }, { kind: 'metric', query: { metric: 'traffic', weeks: 4 } }],
      deps(),
    )
    expect(pack.entries.map((e) => e.ref)).toEqual(['q1'])
    expect(pack.missing).toEqual([
      { source: 'traffic', reason: 'Cloudflare Web Analytics is not configured.' },
    ])
    expect(pack.facts.some((f) => f.id === 'q1.last.visits' && f.trackable)).toBe(true)
  })

  it('keeps each source at its place in the agenda, so refs do not move', async () => {
    const pack = await buildPack(
      [{ kind: 'metric', query: { metric: 'traffic' } }, { kind: 'overview' }],
      deps(),
    )
    expect(pack.entries.map((e) => e.ref)).toEqual(['q2'])
  })

  it('fails on any other error', async () => {
    await expect(
      buildPack(
        [{ kind: 'overview' }],
        deps({
          overview: async () => {
            throw new Error('database down')
          },
        }),
      ),
    ).rejects.toThrow('database down')
  })

  it('gives a bench that cites the pack', async () => {
    const pack = await buildPack([{ kind: 'overview' }], deps())
    expect(lookupCitation(packBench(pack.entries), 'q1', 'last', 'visits')?.value).toBe(49)
  })
})
