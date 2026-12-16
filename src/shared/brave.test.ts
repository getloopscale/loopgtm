import { describe, expect, it } from 'vitest'

import { blogArticleUrls } from './brave'

describe('blogArticleUrls', () => {
  it('gives the address of the article in each language the site serves', () => {
    expect(blogArticleUrls('https://www.getloopscale.com', 'how-to-build-an-agent')).toEqual([
      'https://www.getloopscale.com/blog/how-to-build-an-agent/',
      'https://www.getloopscale.com/pt-br/blog/how-to-build-an-agent/',
    ])
  })

  it('serves the articles of a product under a shared host from the root blog', () => {
    expect(blogArticleUrls('https://www.getloopscale.com/loopgtm/', 'a')[0]).toBe(
      'https://www.getloopscale.com/blog/a/',
    )
  })

  it('keeps one slash after a site address that ends in one', () => {
    expect(blogArticleUrls('https://www.getloopscale.com/', 'a')[0]).toBe(
      'https://www.getloopscale.com/blog/a/',
    )
  })
})
