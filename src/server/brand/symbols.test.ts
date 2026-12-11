import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { brandKitSchema, type BrandSymbol } from '../../shared/brand'
import { symbolCoverSvg } from '../images/symbol-cover'
import loopscaleSymbols from './loopscale-symbols.json'
import { shapesToSvg, type SymbolPalette } from './symbols'
import { testKit } from './test-kit'

/** The colours the website's `scripts/draw-cover-symbols.mjs` draws with. */
const LOOPSCALE: SymbolPalette = { ink: '#16191A', paper: '#FBFAF7', accent: '#C4E34F' }

const symbols = brandKitSchema.parse({ ...testKit(), symbols: loopscaleSymbols }).symbols
const byName = (name: string): BrandSymbol => symbols.find((s) => s.name === name)!

/** The website's own drawing, copied from `content/blog/covers/<name>.svg`. */
const websiteSvg = (name: string) =>
  readFileSync(new URL(`./fixtures/loopscale-covers/${name}.svg`, import.meta.url), 'utf8')

describe('the LoopScale symbols drawn from their shapes', () => {
  it('ports all 24 symbols, each seeded with its place in the website script', () => {
    expect(symbols).toHaveLength(24)
    expect(symbols.map((s) => s.seed)).toEqual(symbols.map((_, i) => i + 1))
  })

  it.each(loopscaleSymbols.map((s) => s.name))('draws %s byte for byte as the website', (name) => {
    expect(shapesToSvg(byName(name), LOOPSCALE)).toBe(websiteSvg(name))
  })
})

describe('a symbol drawing', () => {
  it('is the same on every render, and changes with the seed', () => {
    const deploy = byName('deploy')
    expect(shapesToSvg(deploy, LOOPSCALE)).toBe(shapesToSvg(deploy, LOOPSCALE))
    expect(shapesToSvg({ ...deploy, seed: 99 }, LOOPSCALE)).not.toBe(shapesToSvg(deploy, LOOPSCALE))
  })

  it('paints each role with the colour the palette gives it', () => {
    const svg = shapesToSvg(byName('agents'), {
      ink: '#112233',
      paper: '#445566',
      accent: '#778899',
    })
    expect(svg).toContain('stroke="#112233"')
    expect(svg).toContain('fill="#112233"')
    expect(svg).toContain('fill="#445566"')
    expect(svg).toContain('fill="#778899"')
    expect(svg).not.toMatch(/#16191A|#FBFAF7|#C4E34F/)
  })

  it('refuses a palette colour that is not # and six hex digits', () => {
    expect(() => shapesToSvg(byName('deploy'), { ...LOOPSCALE, ink: '"/><script>' })).toThrow(/ink/)
  })
})

describe('a cover drawn from a symbol', () => {
  const svg = shapesToSvg(byName('sandbox'), LOOPSCALE)

  it('turns the accent fills into paper on a background close to the accent', () => {
    const cover = symbolCoverSvg({ symbolSvg: svg, background: '#B8D848', ...LOOPSCALE })
    expect(cover).not.toContain('fill="#C4E34F"')
    expect(cover).toContain('fill="#FBFAF7"')
  })

  it('keeps the accent fills on a background far from the accent', () => {
    const cover = symbolCoverSvg({ symbolSvg: svg, background: '#E4E1D8', ...LOOPSCALE })
    expect(cover).toContain('fill="#C4E34F"')
  })
})
