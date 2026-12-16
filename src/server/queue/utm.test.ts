import { describe, expect, it } from 'vitest'

import { tagLinks } from './utm'

const site = 'https://www.getloopscale.com/'
const tag = (body: string, channel = 'linkedin') => tagLinks(body, { site, channel, cardId: 'c1' })
const TAGS = 'utm_source=linkedin&utm_medium=social&utm_campaign=loopgtm&utm_content=c1'

describe('tagging the links of a published post', () => {
  it('tags a link to the site with the channel, the medium and the card', () => {
    expect(tag('Read https://www.getloopscale.com/pricing today')).toBe(
      `Read https://www.getloopscale.com/pricing?${TAGS} today`,
    )
  })

  it('treats the bare domain and www as the same site', () => {
    expect(tag('See https://getloopscale.com', 'x')).toBe(
      'See https://getloopscale.com/?utm_source=x&utm_medium=social&utm_campaign=loopgtm&utm_content=c1',
    )
  })

  it('keeps the query, the anchor and the punctuation after the link', () => {
    expect(tag('Docs: https://www.getloopscale.com/docs?lang=en#start.')).toBe(
      `Docs: https://www.getloopscale.com/docs?lang=en&${TAGS}#start.`,
    )
  })

  it('tags only the links under the path of a product that shares its host', () => {
    const body = 'Try https://www.getloopscale.com/loopgtm/ or https://www.getloopscale.com/pricing'
    const tagged = tagLinks(body, {
      site: 'https://www.getloopscale.com/loopgtm/',
      channel: 'x',
      cardId: 'c1',
    })

    expect(tagged).toContain('https://www.getloopscale.com/loopgtm/?utm_source=x')
    expect(tagged).toContain(' https://www.getloopscale.com/pricing')
    expect(tagged).not.toContain('pricing?')
  })

  it('leaves links to other sites alone', () => {
    const body =
      'Source: https://github.com/loopscale/loopgtm and https://getloopscale.com.evil.example/x'
    expect(tag(body)).toBe(body)
  })

  it('keeps a link the owner already tagged as it is', () => {
    const body = 'Go https://www.getloopscale.com/?utm_source=newsletter'
    expect(tag(body)).toBe(body)
  })

  it('tags every link of every post in a thread', () => {
    expect(
      tag('One https://www.getloopscale.com/a\n\n---\n\nTwo https://www.getloopscale.com/b', 'x'),
    ).toBe(
      'One https://www.getloopscale.com/a?utm_source=x&utm_medium=social&utm_campaign=loopgtm&utm_content=c1\n\n---\n\nTwo https://www.getloopscale.com/b?utm_source=x&utm_medium=social&utm_campaign=loopgtm&utm_content=c1',
    )
  })
})
