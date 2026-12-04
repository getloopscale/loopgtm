import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { FIGURE_WIDTH, figureHeight, renderFigure } from './figure'

describe('renderFigure', () => {
  it('draws a terminal panel as a WebP as wide as the article, as tall as its lines', async () => {
    const text = '$ npx create-loopzero my-agent\n✓ Project created\n\n  cd my-agent\n  npm run dev'
    const meta = await sharp(await renderFigure({ kind: 'terminal', text })).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual([
      'webp',
      FIGURE_WIDTH,
      figureHeight(text),
    ])
  })

  it('wraps a line too long for the panel instead of cutting it', () => {
    expect(figureHeight('x'.repeat(200))).toBeGreaterThan(figureHeight('x'))
  })

  it('draws text that looks like markup as text', async () => {
    const meta = await sharp(await renderFigure({ kind: 'code', text: '<div a="&">' })).metadata()
    expect(meta.format).toBe('webp')
  })
})
