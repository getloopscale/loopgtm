import { describe, expect, it } from 'vitest'

import { spokenNumbersHold } from './narration'

const screens = 'Refund bot ran 4,931 times today | 39% fewer tickets | 822 ms'

describe('a number in the narration', () => {
  it('may be one a screen shows, written the same way', () => {
    expect(spokenNumbersHold('It ran 4,931 times today.', screens)).toBe(true)
  })

  it('may round a screen number up with "almost", by 5% at most', () => {
    expect(spokenNumbersHold('Almost 5,000 runs today.', screens)).toBe(true)
    expect(spokenNumbersHold('Quase 5.000 execuções hoje.', screens)).toBe(true)
    expect(spokenNumbersHold('Almost 40% fewer tickets.', screens)).toBe(true)
  })

  it('may round a screen number down with "over", by 5% at most', () => {
    expect(spokenNumbersHold('Over 4,900 runs today.', screens)).toBe(true)
    expect(spokenNumbersHold('Mais de 4.900 execuções.', screens)).toBe(true)
  })

  it('never rounds a number up without "almost"', () => {
    expect(spokenNumbersHold('5,000 runs today.', screens)).toBe(false)
  })

  it('never stretches "almost" or "over" past 5% of the number', () => {
    expect(spokenNumbersHold('Almost 5,200 runs today.', screens)).toBe(false)
    expect(spokenNumbersHold('Almost 6,000 runs today.', screens)).toBe(false)
    expect(spokenNumbersHold('Over 4,000 runs today.', screens)).toBe(false)
  })

  it('never says "over" a number the screen does not pass', () => {
    expect(spokenNumbersHold('Over 4,931 runs today.', screens)).toBe(false)
    expect(spokenNumbersHold('Over 5,000 runs today.', screens)).toBe(false)
  })

  it('rounds only to a round figure, two significant digits at most', () => {
    expect(spokenNumbersHold('Almost 4,950 runs today.', screens)).toBe(false)
    expect(spokenNumbersHold('Over 4,930 runs today.', screens)).toBe(false)
  })

  it('keeps a percentage a percentage', () => {
    expect(spokenNumbersHold('Almost 40 fewer tickets.', screens)).toBe(false)
  })

  it('may not state a number no screen shows', () => {
    expect(spokenNumbersHold('Twice as fast, 12 seconds saved.', screens)).toBe(false)
  })
})
