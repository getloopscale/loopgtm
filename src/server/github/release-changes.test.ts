import { describe, expect, it } from 'vitest'

import { changeIssues } from './release-changes'

describe('a post about one change of a release', () => {
  it('passes when it is one plain post', () => {
    expect(changeIssues('The CLI now deploys from a tag.')).toEqual([])
  })

  it('carries no link, since the release address goes as the first reply', () => {
    expect(changeIssues('Deploy from a tag: https://acme.example/docs')).toContain(
      'The post carries no link: the release address goes as the first reply',
    )
  })

  it('carries no hashtag', () => {
    expect(changeIssues('The CLI now deploys from a tag. #devtools')).toContain(
      'The post carries no hashtag',
    )
  })

  it('fits in one X post', () => {
    expect(changeIssues('a'.repeat(300))).not.toEqual([])
  })
})
