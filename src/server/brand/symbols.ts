import rough from 'roughjs'
import type { Options } from 'roughjs/bin/core'

import { HEX_COLOR, type BrandShape, type BrandSymbol } from '../../shared/brand'

/** The colours a symbol is drawn with: its lines, its light fills and its highlight. */
export type SymbolPalette = { ink: string; paper: string; accent: string }

/**
 * The pen of the website's `scripts/draw-cover-symbols.mjs` (its `base` object), so a symbol drawn
 * here matches the website's drawing of it byte for byte.
 */
const PEN = {
  strokeWidth: 9,
  roughness: 1.3,
  bowing: 1.1,
  disableMultiStroke: true,
  disableMultiStrokeFill: true,
  preserveVertices: false,
} satisfies Options

const generator = rough.generator()

/** Rounds every decimal in a path to one place, as the website script does. */
const roundPath = (d: string) =>
  d.replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n) * 10) / 10))

function drawableOf(shape: BrandShape, options: Options) {
  switch (shape.kind) {
    case 'line':
      return generator.line(shape.x1, shape.y1, shape.x2, shape.y2, options)
    case 'path':
      return generator.path(shape.d, options)
    case 'circle':
      return generator.circle(shape.x, shape.y, shape.d, options)
    case 'rect':
      return generator.rectangle(shape.x, shape.y, shape.w, shape.h, options)
    case 'arc':
      return generator.arc(
        shape.x,
        shape.y,
        shape.w,
        shape.h,
        shape.start,
        shape.stop,
        false,
        options,
      )
  }
}

/**
 * Draws a symbol as an SVG document on a 400 by 400 canvas, with roughjs's hand-drawn line. Shape
 * `n` (from 1) is drawn with seed `seed * 100 + n`, so a symbol looks the same on every render.
 * Fills name a role of the palette; nothing in the output comes from text a model wrote, except
 * numbers roughjs computed from the shapes.
 */
export function shapesToSvg(symbol: Pick<BrandSymbol, 'seed' | 'shapes'>, palette: SymbolPalette) {
  for (const [role, colour] of Object.entries(palette)) {
    if (!HEX_COLOR.test(colour)) {
      throw new Error(`The symbol palette's ${role} "${colour}" is not # and six hex digits`)
    }
  }
  const body = symbol.shapes
    .map((shape, i) => {
      const options: Options = {
        ...PEN,
        stroke: palette.ink,
        seed: symbol.seed * 100 + i + 1,
        ...('fill' in shape && shape.fill ? { fill: palette[shape.fill], fillStyle: 'solid' } : {}),
        ...(shape.strokeWidth !== undefined ? { strokeWidth: shape.strokeWidth } : {}),
      }
      return generator
        .toPaths(drawableOf(shape, options))
        .map((p) => {
          const fill = p.fill && p.fill !== 'none' ? p.fill : 'none'
          const stroke = p.stroke && p.stroke !== 'none' ? p.stroke : 'none'
          return `<path d="${roundPath(p.d)}" fill="${fill}" stroke="${stroke}" stroke-width="${p.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`
        })
        .join('')
    })
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">${body}</svg>\n`
}
