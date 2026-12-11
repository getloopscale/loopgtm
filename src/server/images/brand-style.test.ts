import { readFileSync } from 'node:fs'

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { brandKitSchema, type BrandKit } from '../../shared/brand'
import { testKit } from '../brand/test-kit'
import {
  BrandFontError,
  DEFAULT_STYLE,
  drawText,
  kitStyle,
  kitTypeface,
  type BrandStyle,
} from './brand-style'
import { barsSvg, flowSvg, rowsSvg } from './figure'
import { renderSlide, slideSvg } from './slide'

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url))
const projectFile = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url))

/** The fonts the LoopScale website serves: Hanken Grotesk and JetBrains Mono, both variable WOFF2. */
const HANKEN = projectFile('public/fonts/hanken-grotesk-latin.woff2')
const JETBRAINS = projectFile('public/fonts/jetbrains-mono-latin.woff2')
const HANKEN_ID = '11111111-1111-4111-8111-111111111111'
const JETBRAINS_ID = '22222222-2222-4222-8222-222222222222'
const FONT_BYTES = new Map<string, Uint8Array>([
  [HANKEN_ID, HANKEN],
  [JETBRAINS_ID, JETBRAINS],
])

/** A kit whose sans font is one file of the website's fonts. */
function kitWithFont(
  family: string,
  assetId: string,
  weight: string,
  over: Partial<BrandKit> = {},
) {
  const kit = testKit(over)
  return {
    ...kit,
    fonts: {
      sans: {
        ...kit.fonts.sans,
        family,
        files: [{ assetId, format: 'woff2' as const, weight, style: 'normal' as const }],
      },
    },
  }
}

/** The three diagrams the fixtures in `./fixtures` were drawn from, before kits existed. */
const diagrams = (style: BrandStyle) => ({
  flow: flowSvg(
    {
      title: 'How a deploy runs',
      steps: [
        { label: 'Push', note: 'git push' },
        { label: 'Build', highlight: true, note: 'npm run build' },
        { label: 'Ship', note: 'live in 40 s' },
      ],
    },
    style,
  ),
  rows: rowsSvg(
    {
      title: 'Before and after',
      rows: [
        { label: 'Before', steps: [{ label: 'Wait', size: 2 }, { label: 'Ship' }] },
        {
          label: 'After',
          steps: [
            { label: 'Ship', highlight: true },
            { label: 'Free time', empty: true, size: 2 },
          ],
        },
      ],
    },
    style,
  ),
  bars: barsSvg(
    {
      title: 'Monthly price',
      bars: [
        { label: 'Pro', value: 20, display: '$20', highlight: true },
        { label: 'Rival', value: 25, display: '$25' },
      ],
      note: 'Prices from the vendors',
    },
    style,
  ),
})

/** A kit with no colour of LoopScale's in it. */
const otherKit = brandKitSchema.parse(
  testKit({
    colors: {
      light: {
        background: '#FFF8EE',
        surface: '#FFFFFF',
        line: '#E8D9C4',
        text: '#2B1D0E',
        textMuted: '#6B5640',
        accent: '#8A3B12',
        accentFill: '#F2A541',
        onAccent: '#2B1D0E',
        accentMark: '#B5541C',
      },
      dark: {
        background: '#1E140A',
        surface: '#2A1D10',
        line: '#4A3825',
        text: '#F7EBDD',
        textMuted: '#C9B49C',
        accent: '#F2A541',
        accentFill: '#F2A541',
        onAccent: '#1E140A',
        accentMark: '#F2A541',
      },
    },
  }),
)

/** The pixels of two images of one size: how many differ, and by how much at most on one channel. */
async function pixelDiff(a: Buffer | string, b: Buffer | string) {
  const [x, y] = await Promise.all(
    [a, b].map((input) =>
      sharp(typeof input === 'string' ? Buffer.from(input) : input)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true }),
    ),
  )
  expect([y!.info.width, y!.info.height]).toEqual([x!.info.width, x!.info.height])
  let differing = 0
  let maxDelta = 0
  for (let i = 0; i < x!.data.length; i += 3) {
    let delta = 0
    for (let c = 0; c < 3; c++) delta = Math.max(delta, Math.abs(x!.data[i + c]! - y!.data[i + c]!))
    if (delta > 0) differing++
    maxDelta = Math.max(maxDelta, delta)
  }
  return { share: differing / (x!.data.length / 3), maxDelta }
}

const trimmedWidth = async (face: BrandStyle['diagramFace']) => {
  const text = drawText(face, {
    x: 20,
    y: 80,
    text: 'Deploy the agent in one step',
    size: 48,
    weight: 700,
    fill: '#000000',
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="120" font-family="${face.family}"><rect width="100%" height="100%" fill="#FFFFFF"/>${text}</svg>`
  const { info } = await sharp(Buffer.from(svg)).trim().toBuffer({ resolveWithObject: true })
  return info.width
}

describe('diagrams in a project style', () => {
  it.each(['flow', 'rows', 'bars'] as const)(
    'draws a %s diagram with no kit byte for byte as before kits',
    (kind) => {
      expect(diagrams(DEFAULT_STYLE)[kind]).toBe(fixture(`diagram-${kind}.svg`).toString('utf8'))
    },
  )

  it.each(['flow', 'rows', 'bars'] as const)(
    "draws a %s diagram in LoopScale's kit byte for byte as before, while the font is the installed one",
    (kind) => {
      const style = kitStyle(testKit(), new Map())
      expect(diagrams(style)[kind]).toBe(fixture(`diagram-${kind}.svg`).toString('utf8'))
    },
  )

  it("draws LoopScale's kit font as outlines that match the installed font to the eye", async () => {
    // The reference is the flow diagram as it was drawn before kits, by librsvg with Hanken Grotesk
    // installed, as the production image has it. Outlines from fontkit differ from it only in the
    // anti-aliasing of glyph edges: measured, 0.60% of pixels by at most 17 of 255. The same
    // figure in JetBrains Mono differs by 229, and in Hanken at weight 400 instead of 600 and 700
    // by 222, so a limit of 40 on one channel tells the right font from a wrong one.
    const style = kitStyle(kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900'), FONT_BYTES)
    const svg = diagrams(style).flow
    expect(svg).not.toContain('<text')
    const diff = await pixelDiff(fixture('diagram-flow-hanken.png'), svg)
    expect(diff.maxDelta).toBeLessThanOrEqual(40)
    expect(diff.share).toBeLessThan(0.015)
  })

  it("uses none of LoopScale's colours for another project's kit", () => {
    const svg = Object.values(diagrams(kitStyle(otherKit, new Map())))
      .join('\n')
      .toUpperCase()
    for (const hex of ['#F4F3EF', '#16191A', '#5A615F', '#DCDAD3', '#FBFAF7', '#C4E34F']) {
      expect(svg).not.toContain(hex)
    }
    expect(svg).toContain('#F2A541')
    expect(svg).toContain('#FFF8EE')
  })
})

describe('the kit font', () => {
  it('sets the same text at different widths in two different kit fonts', async () => {
    const hanken = await trimmedWidth(
      kitTypeface(kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900'), FONT_BYTES),
    )
    const mono = await trimmedWidth(
      kitTypeface(kitWithFont('JetBrains Mono', JETBRAINS_ID, '100 800'), FONT_BYTES),
    )
    expect(hanken).not.toBe(mono)
  })

  it('sets heavier text wider in a variable font', async () => {
    const face = kitTypeface(kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900'), FONT_BYTES)
    const draw = (weight: number) =>
      drawText(face, { x: 0, y: 0, text: 'Ship', size: 40, weight, fill: '#000000' })
    expect(draw(700)).not.toBe(draw(400))
  })

  it('draws a font of unknown licence with the fallback, never with its files', () => {
    const kit = kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900')
    const unknown = {
      ...kit,
      fonts: {
        sans: { ...kit.fonts.sans, licence: 'unknown' as const, fallback: 'Arial, sans-serif' },
      },
    }
    const face = kitTypeface(unknown, FONT_BYTES)
    expect(face).toEqual({ kind: 'system', family: 'Arial, sans-serif' })
    const svg = diagrams(kitStyle(unknown, FONT_BYTES)).flow
    expect(svg).toContain('font-family="Arial, sans-serif"')
    expect(svg).not.toContain('Hanken')
  })

  it('writes text the font has no glyph for as text in the fallback, instead of empty boxes', () => {
    const face = kitTypeface(kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900'), FONT_BYTES)
    const run = drawText(face, { x: 0, y: 0, text: '部署', size: 20, fill: '#000000' })
    expect(run).toMatch(
      /^<text [^>]*font-family="'Hanken Grotesk', 'DejaVu Sans', sans-serif"[^>]*>部署<\/text>$/,
    )
  })

  it('refuses bytes that are not a font, naming the file', () => {
    const kit = kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900')
    expect(() => kitTypeface(kit, new Map([[HANKEN_ID, Buffer.from('wOF2 not really')]]))).toThrow(
      BrandFontError,
    )
    expect(() => kitTypeface(kit, new Map())).toThrow(HANKEN_ID)
  })
})

describe('slides in a project style', () => {
  const slide = {
    heading: 'Ship an agent in one afternoon',
    body: 'Push the code.\nThe build runs and the agent is live in forty seconds.',
  }

  it('draws a slide with no kit to the same image as before kits', async () => {
    const bytes = Buffer.from(await renderSlide(slide, 2, 5, DEFAULT_STYLE))
    expect(bytes.equals(fixture('slide-default.webp'))).toBe(true)
  })

  it("draws a slide in the kit's dark palette and font", () => {
    const style = kitStyle(
      kitWithFont('Hanken Grotesk', HANKEN_ID, '100 900', otherKit),
      FONT_BYTES,
    )
    const svg = slideSvg(slide, 2, 5, style)
    expect(svg).toContain('fill="#1E140A"')
    expect(svg).toContain('fill="#F7EBDD"')
    expect(svg).toContain('fill="#F2A541"')
    expect(svg).not.toContain('<text')
    for (const before of Object.values(DEFAULT_STYLE.slide)) expect(svg).not.toContain(before)
  })
})
