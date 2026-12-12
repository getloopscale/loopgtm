import { describe, expect, it } from 'vitest'

import { changeLine, kitChanges } from './diff'
import { testKit } from './test-kit'

describe('the changes between two kits', () => {
  it('names a colour by its role and mode, as a swatch pair', () => {
    const before = testKit()
    const after = testKit({
      colors: { ...before.colors, light: { ...before.colors.light, accent: '#2C5E99' } },
    })
    const changes = kitChanges(before, after)
    expect(changes).toEqual([
      { label: 'Accent (light)', before: '#556B00', after: '#2C5E99', color: true },
    ])
    expect(changeLine(changes[0]!)).toBe('Accent (light): #556B00 → #2C5E99')
  })

  it('lists a replaced list in one line, and a new setting against none', () => {
    const before = testKit()
    const after = testKit({
      imagery: { banned: ['robots', 'gradients'], rules: [] },
      video: { mode: 'dark' },
    })
    expect(kitChanges(before, after).map(changeLine)).toEqual([
      'Banned imagery: robots → robots; gradients',
      'Video palette: none → dark',
    ])
  })

  it('finds nothing between a kit and itself', () => {
    expect(kitChanges(testKit(), testKit())).toEqual([])
  })
})
