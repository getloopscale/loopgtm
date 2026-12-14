import { describe, expect, it } from 'vitest'

import {
  FRAME_PAD,
  LAYOUTS,
  VERTICAL_BANDS,
  contains,
  focusCamera,
  snapToGaps,
  toFrame,
  viewport,
  wideCamera,
  type Rect,
} from './camera'
import type { Ratio } from './composition'

/** One phone page captured whole at 3x: four screens tall. */
const capture = { width: 1296, height: 9216 }
const page: Rect = { x: 0, y: 0, w: capture.width, h: capture.height }
const ratios = Object.keys(LAYOUTS) as Ratio[]

/** Elements in the body of the page, away from its top and bottom. */
const body: Record<string, Rect> = {
  heading: { x: 72, y: 2400, w: 1150, h: 150 },
  button: { x: 400, y: 4100, w: 480, h: 140 },
  paragraph: { x: 72, y: 6500, w: 1150, h: 420 },
}
/** Elements against the page's top and bottom, where the camera cannot centre them. */
const edges: Record<string, Rect> = {
  'top edge': { x: 0, y: 0, w: 600, h: 90 },
  'bottom edge': { x: 700, y: 9100, w: 596, h: 104 },
}
const all = { ...body, ...edges }

describe('a framed element', () => {
  for (const ratio of ratios) {
    for (const [name, box] of Object.entries(body)) {
      it(`lands whole on the target spot when it fits there, else whole in the screen, in ${ratio}: ${name}`, () => {
        const layout = LAYOUTS[ratio]
        const drawn = toFrame(layout, focusCamera(layout, box, capture), box)
        const fits = drawn.w <= layout.target.w && drawn.h <= layout.target.h
        expect(contains(fits ? layout.target : layout.card, drawn)).toBe(true)
      })
    }
    for (const [name, box] of Object.entries(edges)) {
      it(`stays whole inside the screen in ${ratio}: ${name}`, () => {
        const layout = LAYOUTS[ratio]
        const drawn = toFrame(layout, focusCamera(layout, box, capture), box)
        expect(contains(layout.card, drawn)).toBe(true)
      })
    }
  }

  it('lands between the bands a vertical feed covers at the top and the bottom', () => {
    const layout = LAYOUTS['9:16']
    for (const box of Object.values(body)) {
      const drawn = toFrame(layout, focusCamera(layout, box, capture), box)
      expect(drawn.y).toBeGreaterThanOrEqual(VERTICAL_BANDS.top)
      expect(drawn.y + drawn.h).toBeLessThanOrEqual(VERTICAL_BANDS.bottom)
    }
  })

  it('is never drawn above the capture own pixels, so it never blurs', () => {
    for (const ratio of ratios)
      for (const box of [{ x: 600, y: 3000, w: 40, h: 20 }, ...Object.values(all)])
        expect(focusCamera(LAYOUTS[ratio], box, capture).scale).toBeLessThanOrEqual(1)
  })

  it('is never drawn smaller than a phone can read, even when it is wide', () => {
    for (const ratio of ratios)
      for (const box of Object.values(all))
        expect(focusCamera(LAYOUTS[ratio], box, capture).scale).toBeGreaterThanOrEqual(0.7)
  })

  it('keeps room around an element narrower than the page, so no word touches the target edge', () => {
    const layout = LAYOUTS['9:16']
    const box = body.button!
    const cam = focusCamera(layout, box, capture)
    const drawn = toFrame(layout, cam, box)
    const pad = FRAME_PAD * cam.scale
    expect(drawn.x - layout.target.x).toBeGreaterThanOrEqual(pad - 1)
    expect(layout.target.x + layout.target.w - (drawn.x + drawn.w)).toBeGreaterThanOrEqual(pad - 1)
  })

  it('centres an element too large for the target and lets it run past', () => {
    const layout = LAYOUTS['9:16']
    const huge = { x: 0, y: 3000, w: 1296, h: 1500 }
    const drawn = toFrame(layout, focusCamera(layout, huge, capture), huge)
    expect(drawn.x + drawn.w / 2).toBeCloseTo(layout.target.x + layout.target.w / 2, 0)
    expect(drawn.y + drawn.h / 2).toBeCloseTo(layout.target.y + layout.target.h / 2, 0)
  })
})

describe('the text beside a framed element', () => {
  /** The page's text column: blocks from x 48 to 1248, as a phone page at 3x lays them out. */
  const column = { x: 48, w: 1200 }
  const blocks: Rect[] = Array.from({ length: 30 }, (_, i) => ({
    x: i % 3 === 0 ? 48 : 400,
    y: 300 + i * 290,
    w: i % 3 === 0 ? 1200 : 480,
    h: 160,
  }))

  it('is never cut at the sides of the screen, in any ratio', () => {
    for (const ratio of ratios)
      for (const box of [...Object.values(body), blocks[7]!]) {
        const layout = LAYOUTS[ratio]
        const view = viewport(layout, focusCamera(layout, box, capture, column))
        for (const b of blocks.filter((b) => b.y < view.y + view.h && b.y + b.h > view.y)) {
          expect(b.x, `${ratio}: block at y ${b.y}`).toBeGreaterThanOrEqual(view.x - 1)
          expect(b.x + b.w, `${ratio}: block at y ${b.y}`).toBeLessThanOrEqual(view.x + view.w + 1)
        }
      }
  })
})

describe('the screen card', () => {
  it('never shows past the capture, wherever the framed element is', () => {
    for (const ratio of ratios)
      for (const box of Object.values(all)) {
        const layout = LAYOUTS[ratio]
        expect(contains(page, viewport(layout, focusCamera(layout, box, capture)))).toBe(true)
      }
  })

  it('never shows past the capture when a scene opens', () => {
    for (const ratio of ratios)
      expect(contains(page, viewport(LAYOUTS[ratio], wideCamera(LAYOUTS[ratio], capture)))).toBe(
        true,
      )
  })
})

describe('the opening of a scene', () => {
  it('shows the capture from its top', () => {
    for (const ratio of ratios) {
      const layout = LAYOUTS[ratio]
      const drawn = toFrame(layout, wideCamera(layout, capture), page)
      expect(drawn.y).toBeGreaterThanOrEqual(layout.card.y - 1)
      expect(drawn.y).toBeLessThanOrEqual(layout.card.y + 1)
    }
  })
})

describe('the layouts', () => {
  it('keep the target inside the screen card', () => {
    for (const ratio of ratios)
      expect(contains(LAYOUTS[ratio].card, LAYOUTS[ratio].target)).toBe(true)
  })
})

describe('the edges of the screen', () => {
  /** A column of text blocks 150 tall with 150 between them, down the whole capture. */
  const blocks: Rect[] = Array.from({ length: 30 }, (_, i) => ({
    x: 48,
    y: 100 + i * 300,
    w: 1200,
    h: 150,
  }))
  const cuts = (view: Rect) =>
    blocks.filter(
      (b) =>
        (view.y > b.y && view.y < b.y + b.h) ||
        (view.y + view.h > b.y && view.y + view.h < b.y + b.h),
    )

  it('fall in the gaps between text blocks, so no line is cut in half', () => {
    for (const ratio of ratios)
      for (const framed of [blocks[10]!, blocks[17]!]) {
        const layout = LAYOUTS[ratio]
        const cam = snapToGaps(
          layout,
          focusCamera(layout, framed, capture),
          framed,
          blocks,
          capture,
        )
        expect(cuts(viewport(layout, cam)), ratio).toEqual([])
      }
  })

  it('keep the framed element whole and stay near the framing the scene asked for', () => {
    for (const ratio of ratios) {
      const layout = LAYOUTS[ratio]
      const framed = blocks[12]!
      const ideal = focusCamera(layout, framed, capture)
      const cam = snapToGaps(layout, ideal, framed, blocks, capture)
      const view = viewport(layout, cam)
      expect(contains(view, framed), ratio).toBe(true)
      expect(Math.abs(cam.cy - ideal.cy), ratio).toBeLessThanOrEqual(0.1 * view.h)
    }
  })
})

describe('an edge next to a line', () => {
  it('moves off a line it misses by a few pixels, since drawn text runs past its measured box', () => {
    for (const ratio of ratios) {
      const layout = LAYOUTS[ratio]
      const framed: Rect = { x: 72, y: 4000, w: 1150, h: 150 }
      const ideal = focusCamera(layout, framed, capture)
      const bottom = viewport(layout, ideal).y + viewport(layout, ideal).h
      const line: Rect = { x: 48, y: bottom + 3, w: 1200, h: 50 }
      const view = viewport(layout, snapToGaps(layout, ideal, framed, [framed, line], capture))
      const edges = [view.y, view.y + view.h]
      expect(
        edges.some((e) => e > line.y - 8 && e < line.y + line.h + 8),
        ratio,
      ).toBe(false)
    }
  })
})

describe('an edge near a button, with room around it', () => {
  it('keeps a margin from the button, not only clear of it, so it never sits flush with the card', () => {
    for (const ratio of ratios) {
      const layout = LAYOUTS[ratio]
      const framed: Rect = { x: 72, y: 4000, w: 1150, h: 150 }
      const ideal = focusCamera(layout, framed, capture)
      const top = viewport(layout, ideal).y
      // A button ending 12 px above the screen: clear of the 8 px rule, but flush to the eye.
      const button: Rect = { x: 48, y: top - 12 - 140, w: 1200, h: 140 }
      const view = viewport(layout, snapToGaps(layout, ideal, framed, [framed, button], capture))
      const gap = Math.min(
        ...[view.y, view.y + view.h].map((e) =>
          Math.min(Math.abs(e - button.y), Math.abs(e - (button.y + button.h))),
        ),
      )
      expect(gap, ratio).toBeGreaterThanOrEqual(24)
    }
  })
})
