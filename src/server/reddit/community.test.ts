import { describe, expect, it } from 'vitest'

import { forbidsPromotion, replyIssues, withDisclosure } from './community'

describe('a Reddit reply drafted by the community agent', () => {
  it('always ends with the author tie to the product, in the project language', () => {
    expect(withDisclosure('Try a queue.', { brand: 'LoopScale', language: 'en' })).toBe(
      "Try a queue.\n\nDisclosure: I'm the founder of LoopScale.",
    )
    expect(withDisclosure('Use uma fila.', { brand: 'LoopScale', language: 'pt-BR' })).toBe(
      'Use uma fila.\n\nAviso: sou o fundador da LoopScale.',
    )
  })

  it('reads a rule against self promotion', () => {
    expect(forbidsPromotion(['No self promotion: do not advertise'])).toBe(true)
    expect(forbidsPromotion(['Be civil'])).toBe(false)
  })

  it('refuses a link to the site where the rules forbid promotion, and a disclosure written by the model', () => {
    const site = 'https://www.getloopscale.com/'
    expect(
      replyIssues('See https://www.getloopscale.com/pricing', {
        site,
        rules: ['No spam or self-promotion'],
      }),
    ).toEqual(['This subreddit forbids self promotion: remove the link to www.getloopscale.com'])
    expect(
      replyIssues('See https://www.getloopscale.com/pricing', { site, rules: ['Be civil'] }),
    ).toEqual([])
    expect(replyIssues("Disclosure: I'm the founder", { site, rules: [] })).toEqual([
      'Leave out the disclosure line: it is added to every reply',
    ])
  })
})
