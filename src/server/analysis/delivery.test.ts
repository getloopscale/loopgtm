import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { metricQuery, runMetric } from './catalog'
import {
  chartImageUrl,
  chartSignatureMatches,
  discordMessages,
  monospaceTable,
  piecePng,
  piecesOf,
  slackBlocks,
} from './delivery'
import { evalWorld } from './eval/fixture'
import { chartSvg } from './render'
import { chartSpec, planChart } from '../../shared/analysis'

const world = evalWorld(new Date('2026-12-09T10:00:00Z'))
const env = { LOOPGTM_PANEL_SECRET: 'x'.repeat(40) }

async function traffic() {
  const query = metricQuery.parse({ metric: 'traffic', weeks: 4 })
  return { ref: 'q1', result: await runMetric(world.sources, query) }
}

const url = (ref: string) => `https://gtm.example/api/chart-images/m1/${ref}?sig=s`

describe('the charts of an answer in a chat', () => {
  it('are planned from the results they draw, and one whose result is gone is left out', async () => {
    const warnings: string[] = []
    const pieces = piecesOf(
      [await traffic()],
      [
        {
          ref: 'c1',
          spec: chartSpec.parse({ result: 'q1', kind: 'line', title: 'Visits', y: ['visits'] }),
        },
        { ref: 'c2', spec: chartSpec.parse({ result: 'q9', kind: 'bar', title: 'Gone' }) },
      ],
      'en',
      (m) => void warnings.push(m),
    )
    expect(pieces.map((p) => [p.ref, p.kind])).toEqual([['c1', 'chart']])
    expect(warnings).toEqual(['chart c2: its result q9 is not in the answer'])
  })

  it('show a chart in Slack as the image at its signed address', async () => {
    const pieces = piecesOf(
      [await traffic()],
      [
        {
          ref: 'c1',
          spec: chartSpec.parse({ result: 'q1', kind: 'line', title: 'Visits', y: ['visits'] }),
        },
      ],
      'en',
    )
    expect(slackBlocks(pieces, 'en', url)).toMatchObject([
      { type: 'image', image_url: url('c1'), title: { text: 'Visits' } },
    ])
  })

  it('show a table in Slack and Discord as monospace text with numbers aligned right', async () => {
    const pieces = piecesOf(
      [await traffic()],
      [
        {
          ref: 'c1',
          spec: chartSpec.parse({
            result: 'q1',
            kind: 'table',
            title: 'Weeks',
            y: ['visits', 'signups'],
          }),
        },
      ],
      'en',
    )
    const [block] = slackBlocks(pieces, 'en', url)
    expect(block).toMatchObject({ type: 'section' })
    const [message] = discordMessages(pieces, 'en', url)
    expect(message).toContain('```')
    expect(message).toContain('905')
  })

  it('show a chart in Discord as its address, which Discord draws', async () => {
    const pieces = piecesOf(
      [await traffic()],
      [
        {
          ref: 'c1',
          spec: chartSpec.parse({ result: 'q1', kind: 'bar', title: 'Visits', y: ['visits'] }),
        },
      ],
      'en',
    )
    expect(discordMessages(pieces, 'en', url)).toEqual([`**Visits**\n${url('c1')}`])
  })
})

describe('a table as text', () => {
  it('lines its columns up and writes numbers in the project language', async () => {
    const { result } = await traffic()
    const plan = planChart(
      chartSpec.parse({ result: 'q1', kind: 'table', title: 'Weeks', y: ['visits'] }),
      result,
    )
    if (plan.kind !== 'table') throw new Error('expected a table')
    const lines = monospaceTable(plan, 'en').split('\n')
    expect(lines).toHaveLength(2 + result.rows.length)
    expect(new Set(lines.slice(2).map((l) => l.length)).size).toBe(1)
  })
})

describe('the image of a chart or a table', () => {
  it('is a PNG', async () => {
    const { result } = await traffic()
    for (const kind of ['line', 'table'] as const) {
      const plan = planChart(
        chartSpec.parse({ result: 'q1', kind, title: 'Visits', y: ['visits'] }),
        result,
      )
      const png = await piecePng(
        plan.kind === 'table'
          ? { kind: 'table', ref: 'c1', title: 'Visits', alt: '', plan }
          : { kind: 'chart', ref: 'c1', title: 'Visits', alt: '', plan },
        'pt-BR',
      )
      expect([...png.subarray(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG')
    }
  })

  // A chat app fits an image to a bubble about 400 points wide. Drawn on a wider canvas, the
  // 12 point axis labels shrink below 8 points; and a narrow table image gets enlarged instead,
  // so the two pieces of one answer showed text at very different sizes.
  it('keeps chart and table text at one readable size in a chat bubble', async () => {
    const { result } = await traffic()
    const widthOf = async (kind: 'bar' | 'table') => {
      const plan = planChart(
        chartSpec.parse({ result: 'q1', kind, title: 'Visits', y: ['visits'] }),
        result,
      )
      const png = await piecePng(
        plan.kind === 'table'
          ? { kind: 'table', ref: 'c1', title: 'Visits', alt: '', plan }
          : { kind: 'chart', ref: 'c1', title: 'Visits', alt: '', plan },
        'en',
      )
      const { width = 0 } = await sharp(png).metadata()
      // Both images are drawn at twice their size, so they stay sharp on a phone.
      return { width, points: width / 2 }
    }
    const chart = await widthOf('bar')
    const table = await widthOf('table')
    expect(chart.points).toBeLessThanOrEqual(600)
    expect(table.width).toBe(chart.width)
  })
})

describe('a chart address', () => {
  it('opens only the chart it was signed for', () => {
    const link = new URL(chartImageUrl('https://gtm.example', 'm1', 'c1', env))
    const sig = link.searchParams.get('sig')!
    expect(chartSignatureMatches('m1', 'c1', sig, env)).toBe(true)
    expect(chartSignatureMatches('m1', 'c2', sig, env)).toBe(false)
    expect(chartSignatureMatches('m2', 'c1', sig, env)).toBe(false)
  })

  it('cannot be signed without the panel secret', () => {
    expect(() => chartImageUrl('https://gtm.example', 'm1', 'c1', {})).toThrow(
      /LOOPGTM_PANEL_SECRET/,
    )
  })
})

describe('the axis of a chart of counts', () => {
  it('has no fractional steps when the counts are small', () => {
    const plan = planChart(chartSpec.parse({ result: 'q1', kind: 'bar', title: 'Sign ups' }), {
      metric: 'signups_by_source',
      title: 'Sign ups',
      definition: '',
      source: 'waiting list',
      from: '2026-11-23',
      to: '2026-12-06',
      notes: [],
      columns: [
        { key: 'week', label: 'week', role: 'dimension', unit: 'date' },
        { key: 'signups', label: 'sign ups', role: 'measure', unit: 'count' },
      ],
      rows: [
        { week: '2026-11-23', signups: 0 },
        { week: '2026-11-30', signups: 1 },
      ],
      stats: [],
    })
    if (plan.kind === 'table') throw new Error('expected a chart')
    expect(chartSvg(plan, 'en')).not.toMatch(/>0\.\d</)
  })
})
