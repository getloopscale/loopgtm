import { describe, expect, it } from 'vitest'

import { toShot } from '../../../ops/renderer/collect.mjs'

describe('a shot from what a page showed', () => {
  it('keeps every line of text the page drew, in capture pixels', () => {
    const shot = toShot(
      {
        text: 'A page with enough words to film.',
        elements: [{ text: 'A heading', box: { x: 10, y: 20, w: 300, h: 40 } }],
        lines: [{ x: 10, y: 900, w: 200, h: 18 }],
        links: [],
        signIn: false,
      },
      { ref: 'S1', file: 'shot-1.png', height: 1000 },
    )
    expect(shot?.lines).toEqual([{ x: 30, y: 2700, w: 600, h: 54 }])
  })
})
