import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { DEFAULT_STYLE } from './brand-style'

import { FIGURE_WIDTH, figureHeight, renderFigure } from './figure'

describe('renderFigure', () => {
  it('draws a terminal panel as a WebP as wide as the article, as tall as its lines', async () => {
    const text = '$ npx create-loopzero my-agent\n✓ Project created\n\n  cd my-agent\n  npm run dev'
    const meta = await sharp(
      await renderFigure({ kind: 'terminal', text }, DEFAULT_STYLE),
    ).metadata()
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
    const meta = await sharp(
      await renderFigure({ kind: 'code', text: '<div a="&">' }, DEFAULT_STYLE),
    ).metadata()
    expect(meta.format).toBe('webp')
  })

  it('draws a flow, a before and after, and a bar chart as WebP as wide as the article', async () => {
    const shared = { ref: 'S1', caption: 'c', alt: 'a' }
    const figures = [
      {
        ...shared,
        kind: 'flow' as const,
        title: 'How a <project> ships',
        steps: [
          { label: 'create', note: 'makes the project' },
          { label: 'useAgent', note: 'the chat & calls it', highlight: true },
          { label: 'npm run dev' },
        ],
      },
      {
        ...shared,
        kind: 'rows' as const,
        rows: [
          { label: 'On your own', steps: [{ label: 'Hosting' }, { label: 'Memory', empty: true }] },
          { label: 'With it', steps: [{ label: 'One platform', size: 3, highlight: true }] },
        ],
      },
      {
        ...shared,
        kind: 'bars' as const,
        title: 'Monthly bill',
        bars: [
          { label: 'Hobby', value: 0, display: '$0' },
          { label: 'Pro', value: 0, display: '$0', highlight: true },
        ],
        note: 'Source: pricing',
      },
    ]
    for (const figure of figures) {
      const meta = await sharp(await renderFigure(figure, DEFAULT_STYLE)).metadata()
      expect([meta.format, meta.width]).toEqual(['webp', FIGURE_WIDTH])
    }
  })
})
