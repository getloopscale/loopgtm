import { describe, expect, it } from 'vitest'

import { joinThread, postIssues, splitThread } from './limits'

describe('what fits each channel', () => {
  it('counts an X post the way X does: a link is 23 characters, an emoji or a CJK character is 2', () => {
    expect(postIssues('x', 'a'.repeat(280))).toEqual([])
    expect(postIssues('x', 'a'.repeat(281))).toEqual([
      'Post 1 of the X thread has 281 of 280 characters, as X counts them',
    ])
    // 250 letters and a long address: X counts the address as 23, so it fits.
    expect(
      postIssues('x', `${'a'.repeat(250)} https://www.getloopscale.com/${'b'.repeat(80)}`),
    ).toEqual([])
    expect(postIssues('x', '🚀'.repeat(141))).toEqual([
      'Post 1 of the X thread has 282 of 280 characters, as X counts them',
    ])
    expect(postIssues('x', '日'.repeat(140))).toEqual([])
  })

  it('takes an X reply as one post of at most 280 characters, as X counts them', () => {
    expect(postIssues('x-reply', 'Same here.')).toEqual([])
    expect(postIssues('x-reply', 'a'.repeat(281))).toEqual([
      'The X reply has 281 of 280 characters, as X counts them',
    ])
    expect(postIssues('x-reply', 'One\n\n---\n\nTwo')).toEqual([
      'An X reply is one post, not a thread',
    ])
  })

  it('checks every post of an X thread, and refuses an empty one', () => {
    const thread = joinThread(['First post', 'a'.repeat(300), ' '])
    expect(postIssues('x', thread)).toEqual([
      'Post 2 of the X thread has 300 of 280 characters, as X counts them',
      'Post 3 of the X thread is empty',
    ])
  })

  it('splits a thread on a line holding only three dashes, and keeps a single post whole', () => {
    expect(splitThread('One\n\n---\n\nTwo\n---\nThree')).toEqual(['One', 'Two', 'Three'])
    expect(splitThread('A post\n\nwith two paragraphs')).toEqual(['A post\n\nwith two paragraphs'])
    expect(splitThread(joinThread(['One', 'Two']))).toEqual(['One', 'Two'])
  })

  it('keeps a LinkedIn post to one post of 3,000 characters', () => {
    expect(postIssues('linkedin', 'a'.repeat(3000))).toEqual([])
    expect(postIssues('linkedin', 'a'.repeat(3001))).toEqual([
      'The LinkedIn post has 3001 of 3000 characters',
    ])
    expect(postIssues('linkedin', joinThread(['One', 'Two']))).toEqual([
      'A LinkedIn post is one post, not a thread',
    ])
  })

  it('keeps a Reddit reply to 10,000 characters, and sets no limit on a blog article', () => {
    expect(postIssues('reddit', 'a'.repeat(10_001))).toEqual([
      'The Reddit reply has 10001 of 10000 characters',
    ])
    expect(postIssues('blog', 'a'.repeat(50_000))).toEqual([])
  })
})
