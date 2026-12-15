import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { DEFAULT_STYLE, textWidth } from './brand-style'
import { FIGURE_WIDTH, figureHeight, flowSvg, renderFigure, rowsSvg } from './figure'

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

/** Every line of text in the SVG that starts at or after `fromY`, with the space it takes. */
function textLines(svg: string, fromY: number) {
  return [
    ...svg.matchAll(
      /<text x="([\d.]+)" y="([\d.]+)" text-anchor="middle" font-size="([\d.]+)"(?: font-weight="(\d+)")?[^>]*>([^<]*)</g,
    ),
  ]
    .map(([, x, y, size, weight, text]) => {
      const run = { text: text!, size: Number(size), weight: Number(weight ?? 400) }
      return {
        text: run.text,
        x: Number(x),
        y: Number(y),
        width: textWidth(DEFAULT_STYLE.diagramFace, run),
      }
    })
    .filter((line) => line.y >= fromY)
}

describe('text in a diagram', () => {
  const sixSteps = [
    'User request',
    'Context',
    'Tool selected',
    'Tool arguments',
    'Tool result',
    'Internationalization ok',
  ]
  const stepWidth = (FIGURE_WIDTH - 56 * 2 - 46 * 5) / 6

  it('keeps every label of a six step flow inside its box, with no word lost', () => {
    const lines = textLines(
      flowSvg({ steps: sixSteps.map((label) => ({ label })) }, DEFAULT_STYLE),
      0,
    )
    expect(lines.map((l) => l.text).join(' ')).toBe(sixSteps.join(' '))
    for (const line of lines) expect(line.width, line.text).toBeLessThanOrEqual(stepWidth - 16)
  })

  it('keeps the notes of neighbouring steps apart and inside the image', () => {
    const note = 'what the customer wrote to the agent'
    const svg = flowSvg({ steps: sixSteps.map((label) => ({ label, note })) }, DEFAULT_STYLE)
    const height = Number(/height="([\d.]+)"/.exec(svg)![1])
    const notes = textLines(svg, 56 + 76 + 1)
    expect(notes.length).toBeGreaterThan(sixSteps.length)
    for (const line of notes) {
      expect(line.width, line.text).toBeLessThan(stepWidth + 46)
      expect(line.y).toBeLessThan(height - 20)
    }
  })

  it('keeps the labels of a row inside narrow boxes, empty ones included', () => {
    const labels = ['Check the policy first', 'Refund', 'Wait for the approval', 'Reply']
    const svg = rowsSvg(
      {
        rows: [
          {
            label: 'Run',
            steps: labels.map((label, i) => ({ label, empty: i === 2, size: i === 1 ? 4 : 1 })),
          },
        ],
      },
      DEFAULT_STYLE,
    )
    const narrow = (FIGURE_WIDTH - 56 * 2 - 10 * 3) / 7
    const lines = textLines(svg, 0)
    expect(lines.map((l) => l.text).join(' ')).toBe(labels.join(' '))
    for (const line of lines) expect(line.width, line.text).toBeLessThanOrEqual(narrow - 16)
  })
})
