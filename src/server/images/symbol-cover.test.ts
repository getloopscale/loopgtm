import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { renderSymbolCover, symbolCoverSvg } from './symbol-cover'

const symbolSvg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">' +
  '<path d="M40 40 L360 360" fill="#C4E34F"/><path d="M40 360 L360 40" fill="#FBFAF7"/></svg>'
const colours = { accent: '#C4E34F', paper: '#FBFAF7' }

describe('symbolCoverSvg', () => {
  it('fills the cover with the background and centres the symbol at 420 pixels', () => {
    const svg = symbolCoverSvg({ symbolSvg, background: '#E4E1D8', ...colours })
    expect(svg).toContain('<rect width="1200" height="630" fill="#E4E1D8"/>')
    expect(svg).toContain('<svg x="390" y="105" width="420" height="420" viewBox="0 0 400 400">')
    expect(svg).toContain('<path d="M40 40 L360 360" fill="#C4E34F"/>')
  })

  it('draws the accent in paper on a background close to the accent', () => {
    const svg = symbolCoverSvg({
      symbolSvg: symbolSvg.replace('#C4E34F', '#c4e34f'),
      background: '#C8E055',
      ...colours,
    })
    expect(svg).not.toMatch(/#c4e34f/i)
    expect(svg).toContain('<path d="M40 40 L360 360" fill="#FBFAF7"/>')
  })

  it('keeps the accent on a background far from it', () => {
    const svg = symbolCoverSvg({ symbolSvg, background: '#E7C8B3', ...colours })
    expect(svg).toContain('fill="#C4E34F"')
  })
})

describe('renderSymbolCover', () => {
  it('returns a 1200x630 WebP', async () => {
    const bytes = await renderSymbolCover({ symbolSvg, background: '#E4E1D8', ...colours })
    const meta = await sharp(bytes).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', 1200, 630])
  })
})
