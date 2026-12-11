import { describe, expect, it } from 'vitest'

import { testKit } from '../server/brand/test-kit'
import { brandKitSchema, contrast, type BrandKit } from './brand'

const symbol = (name: string, seed: number): BrandKit['symbols'][number] => ({
  name,
  meaning: 'shipping',
  alt: 'An arrow out of a box',
  seed,
  shapes: [{ kind: 'line', x1: 0, y1: 0, x2: 400, y2: 400 }],
})

/** The messages of a kit the schema refuses, or an empty list when it accepts it. */
function problems(kit: unknown): string[] {
  const parsed = brandKitSchema.safeParse(kit)
  return parsed.success ? [] : parsed.error.issues.map((i) => i.message)
}

describe('the brand kit schema', () => {
  it('accepts the LoopScale colours', () => {
    expect(problems(testKit())).toEqual([])
  })

  it('refuses a colour that is not # and six hex digits', () => {
    const kit = testKit()
    kit.colors.light.line = '#DCDAD'
    expect(brandKitSchema.safeParse(kit).success).toBe(false)
    expect(
      brandKitSchema.safeParse(testKit({ cover: { background: 'red', topicColors: {} } })).success,
    ).toBe(false)
  })

  it('refuses two symbols with the same name, and two with the same seed', () => {
    expect(problems(testKit({ symbols: [symbol('deploy', 1), symbol('deploy', 2)] }))).toEqual([
      'Symbol name "deploy" is used twice',
    ])
    expect(problems(testKit({ symbols: [symbol('deploy', 1), symbol('loop', 1)] }))).toEqual([
      'Symbol seed 1 is used twice',
    ])
  })

  it('refuses a coordinate of 401 and accepts 400', () => {
    const at = (x2: number) =>
      testKit({
        symbols: [{ ...symbol('deploy', 1), shapes: [{ kind: 'line', x1: 0, y1: 0, x2, y2: 0 }] }],
      })
    expect(brandKitSchema.safeParse(at(400)).success).toBe(true)
    expect(brandKitSchema.safeParse(at(401)).success).toBe(false)
  })

  it('refuses a path that carries anything but path commands and numbers', () => {
    const withPath = (d: string) =>
      testKit({ symbols: [{ ...symbol('deploy', 1), shapes: [{ kind: 'path', d }] }] })
    expect(brandKitSchema.safeParse(withPath('M145 140 L200 85 L255 140')).success).toBe(true)
    expect(brandKitSchema.safeParse(withPath('M0 0 url(x)')).success).toBe(false)
  })

  it('refuses a path number outside the canvas range, naming it', () => {
    const kit = testKit({
      symbols: [{ ...symbol('deploy', 1), shapes: [{ kind: 'path', d: 'M0 0 L9000 10' }] }],
    })
    expect(problems(kit)).toEqual(['Path number 9000 is outside -400 to 400'])
  })

  it('names the pair and the measured ratio when a contrast check fails', () => {
    const kit = testKit()
    kit.colors.light.text = '#AAAAAA'
    kit.colors.dark.accentMark = '#2A3032'
    expect(problems(kit)).toEqual([
      'Light text #AAAAAA on background #F4F3EF is 2:1, needs 4.5:1',
      'Dark accentMark #2A3032 on background #111415 is 1.3:1, needs 3:1',
    ])
  })

  it('checks onAccent on accentFill and accent on background', () => {
    const kit = testKit()
    kit.colors.dark.onAccent = '#C4E34F'
    kit.colors.light.accent = '#C4E34F'
    expect(problems(kit)).toEqual([
      'Light accent #C4E34F on background #F4F3EF is 1.3:1, needs 4.5:1',
      'Dark onAccent #C4E34F on accentFill #C4E34F is 1:1, needs 4.5:1',
    ])
  })
})

describe('the contrast ratio', () => {
  it('is 21 for black on white and 1 for a colour on itself', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrast('#C4E34F', '#C4E34F')).toBe(1)
  })
})
