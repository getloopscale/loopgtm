import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { articleResultSchema } from './result-schema'
import { STORY } from '../story/story-fixture'

const context = {
  refs: new Set(['P1']),
  sourceBodies: new Map([['P1', 'Pro costs $20 a month.']]),
  topics: [],
}
const article = {
  title: 'What an agent costs',
  description: 'A description that is long enough to pass the minimum of fifty characters.',
  markdown: 'Pro costs $20 a month [P1].',
  figures: [],
  story: STORY,
}
const symbols = [
  { name: 'deploy', meaning: 'shipping', alt: 'An arrow out of a box' },
  { name: 'coin', meaning: 'pricing', alt: 'A coin' },
]

describe('articleResultSchema', () => {
  it('asks for a symbol from the kit, and no cover prompt, when the site has a cover kit', () => {
    const schema = articleResultSchema({ ...context, symbols })
    const json = z.toJSONSchema(schema) as {
      properties: Record<string, unknown>
      required: string[]
    }
    expect(Object.keys(json.properties)).toContain('symbol')
    expect(Object.keys(json.properties)).not.toContain('coverPrompt')
    expect(Object.keys(json.properties)).not.toContain('coverAlt')
    expect(json.required).toContain('symbol')
    expect(schema.safeParse({ ...article, symbol: 'coin' }).success).toBe(true)
    expect(schema.safeParse({ ...article, symbol: 'robot' }).success).toBe(false)
    expect(schema.safeParse(article).success).toBe(false)
  })

  it('asks for a cover prompt and alt text, and no symbol, when the site has no kit', () => {
    const schema = articleResultSchema({ ...context, symbols: [] })
    const json = z.toJSONSchema(schema) as { properties: Record<string, unknown> }
    expect(Object.keys(json.properties)).toEqual(
      expect.arrayContaining(['coverPrompt', 'coverAlt']),
    )
    expect(Object.keys(json.properties)).not.toContain('symbol')
    expect(
      schema.safeParse({ ...article, coverPrompt: 'A coin on a desk', coverAlt: 'A coin' }).success,
    ).toBe(true)
  })

  it('describes every figure kind to the model', () => {
    const json = JSON.stringify(z.toJSONSchema(articleResultSchema({ ...context, symbols: [] })))
    for (const kind of ['tree', 'terminal', 'code', 'flow', 'rows', 'bars']) {
      expect(json).toContain(`"${kind}"`)
    }
  })

  it('sends an article that carries a Portuguese version back to the model', () => {
    const portuguese =
      'O plano que a equipe usa com os clientes não tem mais de uma etapa para aprovar [P1].'
    const parsed = articleResultSchema({ ...context, symbols }).safeParse({
      ...article,
      symbol: 'coin',
      markdown: `${article.markdown}\n\n${portuguese}\n\n${portuguese}`,
    })
    expect(parsed.error?.issues.map((i) => i.message)).toContainEqual(
      expect.stringContaining('write it once, in English only'),
    )
  })

  it('sends the figure checks back to the model', () => {
    const schema = articleResultSchema({ ...context, symbols })
    const parsed = schema.safeParse({
      ...article,
      symbol: 'coin',
      markdown: `${article.markdown}\n\n[[figure:1]]`,
      figures: [
        {
          kind: 'bars',
          ref: 'P1',
          title: 'Cost',
          bars: [
            { label: 'Pro', value: 20, display: '$20' },
            { label: 'Team', value: 45, display: '$45' },
          ],
          caption: 'The cost',
          alt: 'Two bars',
        },
      ],
    })
    expect(parsed.success).toBe(false)
    expect(parsed.error?.issues.map((i) => i.message)).toContainEqual(
      expect.stringContaining('"$45"'),
    )
  })
})
