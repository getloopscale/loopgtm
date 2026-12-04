import { describe, expect, it } from 'vitest'

import { CampaignError, moveCampaign, profileOf } from './rules'

describe('a creator profile from a search result', () => {
  it('reads an X profile, a post on it and a LinkedIn profile', () => {
    expect(profileOf('https://x.com/SwyX')).toEqual({
      platform: 'x',
      handle: 'swyx',
      profileUrl: 'https://x.com/swyx',
    })
    expect(profileOf('https://twitter.com/swyx/status/123')).toMatchObject({
      platform: 'x',
      handle: 'swyx',
    })
    expect(profileOf('https://www.linkedin.com/in/jane-doe-123/')).toEqual({
      platform: 'linkedin',
      handle: 'jane-doe-123',
      profileUrl: 'https://www.linkedin.com/in/jane-doe-123/',
    })
  })

  it('ignores pages that are not a person', () => {
    for (const url of [
      'https://x.com/search?q=agents',
      'https://x.com/i/lists/1',
      'https://x.com/home',
      'https://www.linkedin.com/company/acme/',
      'https://www.linkedin.com/pulse/some-article',
      'https://example.com/swyx',
    ]) {
      expect(profileOf(url), url).toBeNull()
    }
  })
})

describe('the steps of a creator campaign', () => {
  it('goes from brief to agreed to published to paid', () => {
    expect(moveCampaign('brief', 'agreed', {})).toBe('agreed')
    expect(moveCampaign('agreed', 'published', { postUrl: 'https://x.com/a/status/1' })).toBe(
      'published',
    )
    expect(moveCampaign('published', 'paid', {})).toBe('paid')
  })

  it('needs the post address to call it published, and never skips a step', () => {
    expect(() => moveCampaign('agreed', 'published', {})).toThrow(CampaignError)
    expect(() => moveCampaign('brief', 'paid', {})).toThrow('from brief to paid')
  })

  it('can drop a campaign before it is paid, and never after', () => {
    expect(moveCampaign('agreed', 'dropped', {})).toBe('dropped')
    expect(() => moveCampaign('paid', 'dropped', {})).toThrow(CampaignError)
  })
})
