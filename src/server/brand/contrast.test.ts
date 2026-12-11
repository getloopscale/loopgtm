import { describe, expect, it } from 'vitest'

import { readableInk } from './contrast'

describe('readable text over the background', () => {
  it('keeps an ink colour with enough contrast and replaces one without', () => {
    expect(readableInk('#111415', '#e7e6e0')).toBe('#e7e6e0')
    expect(readableInk('#111415', '#222222')).toBe('#ffffff')
    expect(readableInk('#f4f3ef', '#eeeeee')).toBe('#111111')
  })
})
