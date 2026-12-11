import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { brandKitSchema, type BrandKit } from '../../shared/brand'
import loopscaleSymbols from '../brand/loopscale-symbols.json'
import { testKit } from '../brand/test-kit'
import { symbolCoverSvg } from '../images/symbol-cover'
import { coverImagePrompt, drawCover, kitCoverSvg } from './cover'

/** LoopScale's kit as the import stores it: the website's colours and its 24 symbols. */
const loopscale = brandKitSchema.parse({ ...testKit(), symbols: loopscaleSymbols })

/** The website's own drawing of a symbol, as the site repository kept it. */
const websiteSvg = (name: string) =>
  readFileSync(new URL(`../brand/fixtures/loopscale-covers/${name}.svg`, import.meta.url), 'utf8')

const neverCalled = async (): Promise<never> => {
  throw new Error('The image model was called')
}

describe('kitCoverSvg', () => {
  it("draws LoopScale's deploy cover byte for byte as the site's symbol files did", () => {
    // What the writer drew before the kit: the site's SVG file with symbols.json's two colours.
    const fromSite = symbolCoverSvg({
      symbolSvg: websiteSvg('deploy'),
      background: '#E4E1D8',
      accent: '#C4E34F',
      paper: '#FBFAF7',
    })
    expect(kitCoverSvg(loopscale, 'deploy', '#E4E1D8')).toBe(fromSite)
  })

  it("paints the accent fills with the kit's light accentFill", () => {
    const kit = brandKitSchema.parse({
      ...loopscale,
      colors: {
        ...loopscale.colors,
        light: { ...loopscale.colors.light, accentFill: '#123456', onAccent: '#FFFFFF' },
      },
    })
    const svg = kitCoverSvg(kit, 'agents', '#E4E1D8')
    expect(svg).toContain('fill="#123456"')
    expect(svg).not.toContain('#C4E34F')
  })

  it('refuses a symbol the kit does not have', () => {
    expect(() => kitCoverSvg(loopscale, 'robot', '#E4E1D8')).toThrow(/"robot"/)
  })
})

describe('drawCover', () => {
  it('draws a symbol from the kit without calling the image model', async () => {
    const cover = await drawCover(
      { symbol: 'deploy', background: '#E4E1D8' },
      loopscale,
      neverCalled,
    )
    expect(cover.mimeType).toBe('image/webp')
    expect(cover.bytes.length).toBeGreaterThan(0)
  })

  it('calls the image model for a project with no kit, with the fixed list of banned pictures', async () => {
    const prompts: string[] = []
    const cover = await drawCover({ prompt: 'Two coins on a desk' }, null, async (prompt) => {
      prompts.push(prompt)
      return { bytes: new Uint8Array([1]), mimeType: 'image/png' }
    })
    expect(cover).toEqual({ bytes: new Uint8Array([1]), mimeType: 'image/png' })
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('Two coins on a desk')
    for (const banned of [
      'a robot',
      'a brain',
      'a shield with a lock',
      'circuits',
      'gradients',
      'isometric 3D',
      'generic people',
      'text inside a picture',
    ]) {
      expect(prompts[0]).toContain(banned)
    }
  })

  it("calls the image model for a kit without symbols, with every item of the kit's banned list", async () => {
    const kit: BrandKit = testKit({
      imagery: { banned: ['stock photos of handshakes', 'neon glow', 'robots'], rules: [] },
    })
    const prompts: string[] = []
    await drawCover({ prompt: 'Two coins on a desk' }, kit, async (prompt) => {
      prompts.push(prompt)
      return { bytes: new Uint8Array([1]), mimeType: 'image/png' }
    })
    for (const banned of kit.imagery.banned) expect(prompts[0]).toContain(banned)
  })

  it('refuses a symbol cover for a project with no kit', async () => {
    await expect(
      drawCover({ symbol: 'deploy', background: '#E4E1D8' }, null, neverCalled),
    ).rejects.toThrow(/"deploy".*no brand kit/)
  })
})

describe('coverImagePrompt', () => {
  it('asks for a flat, wide picture with no text', () => {
    expect(coverImagePrompt('Two coins', null)).toMatch(
      /^Two coins\. Flat illustration, wide 16:9 composition, no text or letters\./,
    )
  })
})
