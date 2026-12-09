import { describe, expect, it } from 'vitest'

import { metricQuery, runMetric } from './catalog'
import { Workbench } from './citations'
import { evalWorld } from './eval/fixture'
import { analystAnswer, isAnalyst, replyLanguage } from './turn'

const world = evalWorld(new Date('2026-12-09T10:00:00Z'))

/** A model that reads traffic on its first call, then answers each call with the next draft. */
function scripted(bench: Workbench, drafts: string[]) {
  const asked: string[] = []
  return {
    asked,
    run: async (message: string) => {
      asked.push(message)
      if (bench.results.length === 0) {
        const query = metricQuery.parse({ metric: 'traffic', weeks: 4 })
        bench.addResult(query, await runMetric(world.sources, query))
      }
      return drafts[asked.length - 1] ?? ''
    },
  }
}

describe('an analyst answer', () => {
  it('goes out with its values in place when every number is cited, on the first draft', async () => {
    const bench = new Workbench()
    const model = scripted(bench, ['Last week: [[q1.last.visits]] visits.'])
    const answer = await analystAnswer({
      question: 'Visits last week?',
      language: 'en',
      bench,
      run: model.run,
    })
    expect(answer.text).toBe('Last week: 905 visits.')
    expect(answer.analysis).toMatchObject({
      template: 'Last week: [[q1.last.visits]] visits.',
      unverified: [],
    })
    expect(model.asked).toHaveLength(1)
  })

  it('is written once more when the draft typed a number, with what the turn read', async () => {
    const bench = new Workbench()
    const model = scripted(bench, [
      'Last week: 905 visits.',
      'Last week: [[q1.last.visits]] visits.',
    ])
    const answer = await analystAnswer({
      question: 'Visits last week?',
      language: 'en',
      bench,
      run: model.run,
    })
    expect(model.asked).toHaveLength(2)
    expect(model.asked[1]).toContain('typed numbers that no result holds: 905')
    expect(model.asked[1]).toContain('[[q1.last.visits]]')
    expect(answer.text).toBe('Last week: 905 visits.')
    expect(answer.analysis?.unverified).toEqual([])
  })

  it('goes out with a warning naming the numbers when the second draft still types them', async () => {
    const bench = new Workbench()
    const model = scripted(bench, ['About 900 visits.', 'Roughly 900 visits.'])
    const answer = await analystAnswer({
      question: 'Visits last week?',
      language: 'pt-BR',
      bench,
      run: model.run,
    })
    expect(answer.text).toBe(
      'Roughly 900 visits.\n\n⚠️ Não verificado: 900 não veio de um resultado guardado.',
    )
    expect(answer.analysis?.unverified).toEqual(['900'])
  })

  it('keeps the results and charts of the turn for the panel', async () => {
    const bench = new Workbench()
    const model = scripted(bench, ['Trend:\n\n[[c1]]'])
    bench.addChart({ result: 'q1', kind: 'line', title: 'Visits' })
    const answer = await analystAnswer({
      question: 'Trend?',
      language: 'en',
      bench,
      run: model.run,
    })
    expect(answer.analysis?.results.map((r) => r.ref)).toEqual(['q1'])
    expect(answer.analysis?.charts.map((c) => c.ref)).toEqual(['c1'])
    expect(answer.text).toBe('Trend:')
  })
})

describe('which bots are analysts', () => {
  it('are the ones with a data tool', () => {
    expect(isAnalyst({ tools: ['current_time', 'analytics'] })).toBe(true)
    expect(isAnalyst({ tools: ['rankings'] })).toBe(true)
    expect(isAnalyst({ tools: ['read_news', 'search_x'] })).toBe(false)
  })
})

// The bot answers in the language the owner writes in, so the numbers, chart labels and the line
// that links to the panel follow that language, not the project's.
describe('the language of an analyst answer', () => {
  it('is Brazilian Portuguese for a question written in Portuguese in an English project', () => {
    expect(
      replyLanguage('de onde vieram os cadastros nas últimas 4 semanas? Mostre um gráfico', 'en'),
    ).toBe('pt-BR')
  })

  it('is English for a question written in English in a Portuguese project', () => {
    expect(replyLanguage('how did visits last week compare with the week before?', 'pt-BR')).toBe(
      'en',
    )
  })

  it("is the project's when the question gives no clue", () => {
    expect(replyLanguage('@gauge 42?', 'pt-BR')).toBe('pt-BR')
  })
})
