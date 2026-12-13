import { describe, expect, it } from 'vitest'

import {
  chartAlt,
  chartOption,
  ChartSpecError,
  chartSpec,
  formatValue,
  planChart,
  type MetricResult,
} from './analysis'

const traffic: MetricResult = {
  metric: 'traffic',
  title: 'Visits and sign ups per week',
  definition: '',
  source: 'Cloudflare',
  from: '2026-11-16',
  to: '2026-12-06',
  columns: [
    { key: 'week', label: 'week', role: 'dimension', unit: 'date' },
    { key: 'visits', label: 'visits', role: 'measure', unit: 'count', additive: true },
    { key: 'signups', label: 'sign ups', role: 'measure', unit: 'count', additive: true },
    { key: 'conversion', label: 'conversion', role: 'measure', unit: 'ratio' },
  ],
  rows: [
    { week: '2026-11-16', visits: 700, signups: 3, conversion: 3 / 700 },
    { week: '2026-11-23', visits: 1240, signups: 6, conversion: 6 / 1240 },
    { week: '2026-11-30', visits: 650, signups: 1, conversion: 1 / 650 },
  ],
  stats: [],
  notes: [],
}

const bySource: MetricResult = {
  ...traffic,
  metric: 'signups_by_source',
  columns: [
    { key: 'week', label: 'week', role: 'dimension', unit: 'date' },
    { key: 'source', label: 'source', role: 'dimension', unit: 'text' },
    { key: 'signups', label: 'sign ups', role: 'measure', unit: 'count', additive: true },
  ],
  rows: [
    { week: '2026-11-23', source: 'organic', signups: 3 },
    { week: '2026-11-23', source: 'x', signups: 2 },
    { week: '2026-11-30', source: 'organic', signups: 1 },
  ],
}

describe('formatValue', () => {
  it('writes counts, positions, shares and changes in the reader language', () => {
    expect(formatValue(3615, 'count', 'en')).toBe('3,615')
    expect(formatValue(3615, 'count', 'pt-BR')).toBe('3.615')
    expect(formatValue(8.64, 'position', 'pt-BR')).toBe('8,6')
    expect(formatValue(0.1037, 'percent', 'en', true)).toBe('+10.4%')
    expect(formatValue(-85, 'count', 'en', true)).toBe('-85')
    expect(formatValue(0, 'count', 'en', true)).toBe('0')
  })
})

describe('planChart', () => {
  it('draws the measures asked for along the weeks', () => {
    const plan = planChart({ result: 'q1', kind: 'line', title: 'Visits', y: ['visits'] }, traffic)
    expect(plan).toMatchObject({
      kind: 'line',
      categories: ['2026-11-16', '2026-11-23', '2026-11-30'],
      series: [{ name: 'visits', values: [700, 1240, 650] }],
      xUnit: 'date',
    })
  })

  it('makes one series per value of the split column, with a gap where a week has none', () => {
    const plan = planChart(
      { result: 'q1', kind: 'stacked_bar', title: 'Sign ups', split: 'source', y: ['signups'] },
      bySource,
    )
    expect(plan).toMatchObject({
      categories: ['2026-11-23', '2026-11-30'],
      series: [
        { name: 'organic', values: [3, 1] },
        { name: 'x', values: [2, null] },
      ],
    })
  })

  it('refuses a column the result does not have, naming the ones it has', () => {
    expect(() =>
      planChart({ result: 'q1', kind: 'bar', title: 'x', y: ['revenue'] }, traffic),
    ).toThrow(/no column "revenue".*week, visits/)
  })

  it('refuses to draw two units on one axis', () => {
    expect(() =>
      planChart({ result: 'q1', kind: 'line', title: 'x', y: ['visits', 'conversion'] }, traffic),
    ).toThrow(ChartSpecError)
  })

  it('asks for a split when a result has several rows per category', () => {
    expect(() =>
      planChart({ result: 'q1', kind: 'bar', title: 'x', y: ['signups'] }, bySource),
    ).toThrow(/set split to "source"/)
  })

  it('keeps a table to the columns asked for', () => {
    const plan = planChart(
      { result: 'q1', kind: 'table', title: 'Weeks', y: ['week', 'visits'] },
      traffic,
    )
    expect(plan.kind === 'table' && plan.columns.map((c) => c.key)).toEqual(['week', 'visits'])
  })
})

describe('chartOption', () => {
  it('turns the axis upside down for a position, so up reads as better', () => {
    const position: MetricResult = {
      ...traffic,
      columns: [
        { key: 'week', label: 'week', role: 'dimension', unit: 'date' },
        {
          key: 'position',
          label: 'position',
          role: 'measure',
          unit: 'position',
          lowerIsBetter: true,
        },
      ],
      rows: [
        { week: '2026-11-23', position: 9.8 },
        { week: '2026-11-30', position: 8.6 },
      ],
    }
    const plan = planChart({ result: 'q1', kind: 'line', title: 'Position' }, position)
    if (plan.kind === 'table') throw new Error('expected a chart')
    const option = chartOption(plan, 'en') as { yAxis: { inverse: boolean } }
    expect(option.yAxis.inverse).toBe(true)
    expect(chartAlt(plan, 'en')).toBe(
      'Position. 2026-11-23 to 2026-11-30. position 8.6 at 2026-11-30.',
    )
  })
})

describe('a table that names only its measures', () => {
  it('keeps the dimensions that tell the rows apart, first', () => {
    const plan = planChart(
      chartSpec.parse({ result: 'q1', kind: 'table', title: 'Weeks', y: ['visits'] }),
      {
        metric: 'traffic',
        title: 'Traffic',
        definition: '',
        source: '',
        from: '2026-11-24',
        to: '2026-12-07',
        columns: [
          { key: 'week', label: 'Week', role: 'dimension', unit: 'date' },
          { key: 'visits', label: 'Visits', role: 'measure', unit: 'count' },
          { key: 'signups', label: 'Signups', role: 'measure', unit: 'count' },
        ],
        rows: [{ week: '2026-11-24', visits: 1, signups: 0 }],
        stats: [],
        notes: [],
      },
    )
    expect(plan.kind === 'table' && plan.columns.map((c) => c.key)).toEqual(['week', 'visits'])
  })
})

describe('a table drawn along one dimension', () => {
  it('still shows the other dimensions, so two rows of the same week are told apart', () => {
    const plan = planChart(
      chartSpec.parse({
        result: 'q1',
        kind: 'table',
        title: 'Sign ups by source',
        x: 'week',
        y: ['signups'],
      }),
      bySource,
    )
    if (plan.kind !== 'table') throw new Error(`planned a ${plan.kind}`)
    expect(plan.columns.map((c) => c.key)).toEqual(['week', 'source', 'signups'])
  })
})

describe('a table split by a dimension', () => {
  it('turns each value of the split into a column, one row per x', () => {
    const plan = planChart(
      chartSpec.parse({
        result: 'q1',
        kind: 'table',
        title: 'Sign ups by source',
        x: 'week',
        y: ['signups'],
        split: 'source',
      }),
      bySource,
    )
    if (plan.kind !== 'table') throw new Error(`planned a ${plan.kind}`)
    expect(plan.columns.map((c) => [c.key, c.label, c.role])).toEqual([
      ['week', 'week', 'dimension'],
      ['organic', 'organic', 'measure'],
      ['x', 'x', 'measure'],
    ])
    expect(plan.rows).toEqual([
      { week: '2026-11-23', organic: 3, x: 2 },
      { week: '2026-11-30', organic: 1, x: null },
    ])
  })
})

describe('a table of totals', () => {
  it('adds up the weeks into one row per channel, so a total title holds totals', () => {
    const plan = planChart(
      chartSpec.parse({
        result: 'q1',
        kind: 'table',
        title: 'Total sign ups by source',
        x: 'source',
        total: true,
      }),
      bySource,
    )
    if (plan.kind !== 'table') throw new Error(`planned a ${plan.kind}`)
    expect(plan.columns.map((c) => c.key)).toEqual(['source', 'signups'])
    expect(plan.rows).toEqual([
      { source: 'organic', signups: 4 },
      { source: 'x', signups: 2 },
    ])
  })

  it('draws the totals as one bar per channel', () => {
    const plan = planChart(
      chartSpec.parse({
        result: 'q1',
        kind: 'bar',
        title: 'Sign ups by source',
        x: 'source',
        total: true,
      }),
      bySource,
    )
    if (plan.kind === 'table') throw new Error('planned a table')
    expect(plan.categories).toEqual(['organic', 'x'])
    expect(plan.series).toEqual([{ name: 'sign ups', values: [4, 2] }])
  })

  it('refuses to add up a measure whose sum means nothing, such as a conversion rate', () => {
    expect(() =>
      planChart(
        chartSpec.parse({ result: 'q1', kind: 'table', title: 'Totals', x: 'week', total: true }),
        traffic,
      ),
    ).toThrow(/conversion.*cannot be added up/)
  })
})
