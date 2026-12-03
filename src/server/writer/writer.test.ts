import { describe, expect, it } from 'vitest'

import { numberCitations, slugify } from './article'
import { contentIdeas } from './ideas'

describe('contentIdeas', () => {
  it('reads each Gap line with the Plan that follows it, under its section', () => {
    const md = [
      '# Content strategy',
      '## Buyer questions to answer next',
      '### Before opening',
      'Gap: What can a team test now?',
      '',
      'Plan: Publish a team evaluation checklist.',
      'Gap: Where does hosted data go?',
      'Plan: Publish a security reference.',
      '## Publishing cadence',
      'Plan: Publish each piece in both languages.',
      'Gap: A gap with no plan.',
    ].join('\n')
    expect(contentIdeas(md)).toEqual([
      {
        section: 'Before opening',
        question: 'What can a team test now?',
        plan: 'Publish a team evaluation checklist.',
      },
      {
        section: 'Before opening',
        question: 'Where does hosted data go?',
        plan: 'Publish a security reference.',
      },
      { section: 'Publishing cadence', question: 'A gap with no plan.', plan: null },
    ])
  })
})

describe('numberCitations', () => {
  const sources = [
    { ref: 'P1', url: 'https://site.example/pricing/', title: 'Pricing' },
    { ref: 'S1', url: 'https://render.com/docs', title: 'Render docs' },
    { ref: 'S2', url: 'https://unused.example/', title: 'Unused' },
  ]

  it('numbers the sources in the order the text first cites them and links each mark', () => {
    const out = numberCitations('Render works [S1].\n\nPro costs $20 [P1][S1].', sources)
    expect(out.markdown).toBe(
      'Render works [[1]](https://render.com/docs).\n\nPro costs $20 [[2]](https://site.example/pricing/)[[1]](https://render.com/docs).',
    )
    expect(out.sources).toEqual([
      { title: 'Render docs', url: 'https://render.com/docs' },
      { title: 'Pricing', url: 'https://site.example/pricing/' },
    ])
  })
})

describe('slugify', () => {
  it('keeps lowercase words joined by hyphens, without accents, and short', () => {
    expect(slugify('Deploy an existing Python agent: what to change?')).toBe(
      'deploy-an-existing-python-agent-what-to-change',
    )
    expect(slugify('Implantação de agentes em produção')).toBe('implantacao-de-agentes-em-producao')
    expect(slugify('word '.repeat(40)).length).toBeLessThanOrEqual(80)
  })
})
