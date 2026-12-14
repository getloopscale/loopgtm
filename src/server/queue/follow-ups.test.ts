import { describe, expect, it } from 'vitest'

import { followUps } from './follow-ups'

const ARTICLE = '00000000-0000-0000-0000-0000000000a1'
const CARD = '00000000-0000-0000-0000-0000000000c1'

describe('the work an approved card starts after it is published', () => {
  it('puts a blog article on the live site and asks for its X and LinkedIn summaries', () => {
    expect(
      followUps({ id: CARD, channel: 'blog', payload: { articleId: ARTICLE } }, 'published'),
    ).toEqual([
      { name: 'ship-article', input: { draftId: CARD }, key: `ship-article:${CARD}` },
      {
        name: 'x-article-summary',
        input: { articleId: ARTICLE },
        key: `x-article-summary:${ARTICLE}`,
      },
      {
        name: 'linkedin-article-summary',
        input: { articleId: ARTICLE },
        key: `linkedin-article-summary:${ARTICLE}`,
      },
    ])
  })

  it('starts nothing when the blog card did not go out', () => {
    expect(
      followUps({ id: CARD, channel: 'blog', payload: { articleId: ARTICLE } }, 'failed'),
    ).toEqual([])
  })

  it('posts the first comment of a LinkedIn post that carries one', () => {
    expect(
      followUps(
        { id: CARD, channel: 'linkedin', payload: { comment: 'https://acme.dev/blog/a/' } },
        'published',
      ),
    ).toEqual([
      {
        name: 'linkedin-first-comment',
        input: { draftId: CARD },
        key: `linkedin-first-comment:${CARD}`,
      },
    ])
  })

  it('posts no comment for a LinkedIn post that did not go out', () => {
    expect(
      followUps(
        { id: CARD, channel: 'linkedin', payload: { comment: 'https://a.dev/' } },
        'failed',
      ),
    ).toEqual([])
  })

  it('starts nothing after an X or LinkedIn post', () => {
    expect(
      followUps({ id: CARD, channel: 'x', payload: { articleId: ARTICLE } }, 'published'),
    ).toEqual([])
  })
})
