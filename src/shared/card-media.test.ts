import { describe, expect, it } from 'vitest'

import { cardVideo, videoMediaUrl } from './card-media'

const P = '69144fc7-e7e5-4844-8263-46a63c682e58'
const V = '9e19c907-33dc-4da4-9421-47965461c468'

describe('a video on a card', () => {
  it('is addressed like the file the Videos page plays, so the queue shows the same one', () => {
    expect(videoMediaUrl(P, V, '1:1')).toBe(`/api/projects/${P}/videos/${V}?ratio=1:1`)
  })

  it('reads back the project, the video and the ratio from that address', () => {
    expect(cardVideo(videoMediaUrl(P, V, '9:16'))).toEqual({
      projectId: P,
      videoId: V,
      ratio: '9:16',
    })
  })

  it('is not an image of the library, nor an address of another shape', () => {
    expect(cardVideo('/api/images/9e19c907-33dc-4da4-9421-47965461c468')).toBeNull()
    expect(cardVideo(`/api/projects/${P}/videos/${V}?ratio=4:3`)).toBeNull()
    expect(cardVideo(`https://evil.example/api/projects/${P}/videos/${V}?ratio=1:1`)).toBeNull()
  })
})
