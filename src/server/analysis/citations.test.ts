import { describe, expect, it } from 'vitest'

import { metricQuery, runMetric } from './catalog'
import { resolveAnswer, unsupportedNumbers, Workbench } from './citations'
import { evalWorld } from './eval/fixture'

const world = evalWorld(new Date('2026-12-09T10:00:00Z'))

async function benchWithTraffic() {
  const bench = new Workbench()
  const query = metricQuery.parse({ metric: 'traffic', weeks: 4 })
  bench.addResult(query, await runMetric(world.sources, query))
  return bench
}

describe('an answer that cites its numbers', () => {
  it('shows each cited value formatted in English', async () => {
    const bench = await benchWithTraffic()
    const answer = resolveAnswer(
      'Last week had [[q1.last.visits]] visits, [[q1.change_pct.visits]] on the week before; [[q1.total.visits]] in four weeks.',
      bench,
      'en',
    )
    expect(answer.text).toBe(
      'Last week had 905 visits, +10.4% on the week before; 3,615 in four weeks.',
    )
    expect(answer.citations.map((c) => [c.result, c.at, c.column])).toEqual([
      ['q1', 'last', 'visits'],
      ['q1', 'change_pct', 'visits'],
      ['q1', 'total', 'visits'],
    ])
    expect(answer.unknownTokens).toEqual([])
  })

  it('shows each cited value formatted in Brazilian Portuguese', async () => {
    const bench = await benchWithTraffic()
    const answer = resolveAnswer(
      '[[q1.total.visits]] visitas, [[q1.1.conversion]] de conversão.',
      bench,
      'pt-BR',
    )
    expect(answer.text).toBe('3.615 visitas, 0,5% de conversão.')
  })

  it('keeps the tokens in the template the panel reads', async () => {
    const bench = await benchWithTraffic()
    const answer = resolveAnswer('Visits: [[q1.last.visits]]', bench, 'en')
    expect(answer.template).toBe('Visits: [[q1.last.visits]]')
  })

  it('reports a token that names no value, and leaves it out of the text', async () => {
    const bench = await benchWithTraffic()
    const answer = resolveAnswer('Sales: [[q1.last.revenue]] and [[q9.last.visits]].', bench, 'en')
    expect(answer.unknownTokens).toEqual(['[[q1.last.revenue]]', '[[q9.last.visits]]'])
    expect(answer.text).toBe('Sales:  and .')
  })

  it('takes a chart token out of the text and keeps it in the template', async () => {
    const bench = await benchWithTraffic()
    bench.addChart({ result: 'q1', kind: 'line', title: 'Visits' })
    const answer = resolveAnswer('Here is the trend:\n\n[[c1]]\n\nIt went up.', bench, 'en')
    expect(answer.text).toBe('Here is the trend:\n\nIt went up.')
    expect(answer.template).toContain('[[c1]]')
    expect(answer.unknownTokens).toEqual([])
  })

  it('drops a heading that only labels a chart, since the chart carries its own title', async () => {
    const bench = await benchWithTraffic()
    bench.addChart({ result: 'q1', kind: 'bar', title: 'Visits' })
    bench.addChart({ result: 'q1', kind: 'table', title: 'Visits by week' })
    const answer = resolveAnswer(
      'Visits went up.\n\n**Chart**\n[[c1]]\n\n### Table\n\n[[c2]]\n\n**Next step**\nPost more.',
      bench,
      'en',
    )
    expect(answer.text).toBe('Visits went up.\n\n**Next step**\nPost more.')
    expect(answer.template).toBe('Visits went up.\n\n[[c1]]\n\n[[c2]]\n\n**Next step**\nPost more.')
  })
})

describe('a Markdown table with nothing in it', () => {
  it('is left out of the text and the template, with the heading that only labeled it', async () => {
    const bench = await benchWithTraffic()
    const answer = resolveAnswer(
      'Last week was weak.\n\n## Numbers today\n\n| | |\n|---|---|',
      bench,
      'en',
    )
    expect(answer.text).toBe('Last week was weak.')
    expect(answer.template).toBe('Last week was weak.')
  })

  it('stays when one of its cells has a value', async () => {
    const bench = await benchWithTraffic()
    const answer = resolveAnswer(
      '| Week | Visits |\n|---|---|\n| last | [[q1.last.visits]] |',
      bench,
      'en',
    )
    expect(answer.text).toBe('| Week | Visits |\n|---|---|\n| last | 905 |')
  })
})

describe('the numbers an answer typed instead of citing', () => {
  const context = { question: 'How did visits do in the last 4 weeks?', toolOutputs: [] }

  it('are found when no result holds them', () => {
    expect(unsupportedNumbers('Visits rose to 1,240 last week, up 12%.', context)).toEqual([
      '1,240',
      '12',
    ])
  })

  it('leave out cited values, dates, periods, list numbers and names with digits', () => {
    const template = [
      'On 2026-11-30 (week of Nov 30) visits were [[q1.last.visits]] over the last 4 weeks.',
      '1. GPT-5 and q4 plans; see https://example.com/a/123 and `id 99`.',
      'In 2025 we had 3 months of data, 10 days ago.',
    ].join('\n')
    expect(unsupportedNumbers(template, context)).toEqual([])
  })

  it('accept a number the owner wrote in the question or another tool answered', () => {
    expect(
      unsupportedNumbers('The 19 findings and your 4 weeks.', {
        question: 'last 4 weeks',
        toolOutputs: ['{"findings":19}'],
      }),
    ).toEqual([])
  })

  it('catch a count typed next to a word that is not a period', () => {
    expect(unsupportedNumbers('ChatGPT cites us in 2 of 5 prompts.', context)).toEqual(['2', '5'])
  })
})

describe('an answer in the panel', () => {
  it('links each number to its citation and puts each chart in its place', async () => {
    const { evalWorld } = await import('./eval/fixture')
    const { metricQuery, runMetric } = await import('./catalog')
    const { chartSpec } = await import('../../shared/analysis')
    const { panelAnswer, Workbench: Bench } = await import('./citations')
    const world = evalWorld(new Date('2026-12-09T10:00:00Z'))
    const bench = new Bench()
    const query = metricQuery.parse({ metric: 'traffic', weeks: 4 })
    bench.addResult(query, await runMetric(world.sources, query))
    bench.addChart(chartSpec.parse({ result: 'q1', kind: 'line', title: 'Visits', y: ['visits'] }))
    bench.addChart(chartSpec.parse({ result: 'q1', kind: 'table', title: 'Weeks', y: ['visits'] }))

    const { parts, citations } = panelAnswer(
      'Visits: [[q1.last.visits]] [[q9.last.visits]]\n\n[[c1]]\n\nThat is all.',
      bench,
      'en',
    )

    expect(parts).toEqual([
      { kind: 'text', markdown: 'Visits: [905](#cite-0)' },
      { kind: 'chart', ref: 'c1' },
      { kind: 'text', markdown: 'That is all.' },
      { kind: 'chart', ref: 'c2' },
    ])
    expect(citations.map((c) => [c.result, c.at, c.column, c.value])).toEqual([
      ['q1', 'last', 'visits', 905],
    ])
  })
})
