import { describe, expect, it } from 'vitest'

import { followUps } from './follow-ups'

const ARTICLE = '00000000-0000-0000-0000-0000000000a1'

describe('the work an approved card starts after it is published', () => {
  it('asks for an X summary of a blog article', () => {
    expect(followUps({ channel: 'blog', payload: { articleId: ARTICLE } }, 'published')).toEqual([
      { name: 'x-article-summary', input: { articleId: ARTICLE } },
    ])
  })

  it('starts nothing when the blog card did not go out', () => {
    expect(followUps({ channel: 'blog', payload: { articleId: ARTICLE } }, 'failed')).toEqual([])
  })

  it('starts nothing after an X or LinkedIn post', () => {
    expect(followUps({ channel: 'x', payload: { articleId: ARTICLE } }, 'published')).toEqual([])
  })
})
