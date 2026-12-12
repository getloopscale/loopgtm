import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { BrandKit } from '../../shared/brand'
import { testKit } from '../brand/test-kit'
import {
  RATIOS,
  buildComposition,
  kitVideoBrand,
  scriptSchema,
  timeline,
  type Ratio,
  type VideoScript,
} from './composition'

const shots = [
  { ref: 'S1', file: 'shot-1.png', text: 'Put your AI agent online.' },
  { ref: 'S2', file: 'shot-2.png', text: 'Publish and update your agent.' },
]

const script: VideoScript = {
  title: 'Put your agent online',
  persona: 'Developer with a local agent',
  brief: 'Show that an agent built on a laptop goes online without running servers.',
  hook: ['Your agent works.', 'Only on your laptop?'],
  scenes: [
    {
      shot: 'S1',
      caption: 'Publish it without running servers.',
      highlight: 'without running servers',
    },
    { shot: 'S2', caption: 'Update it from the same place.' },
  ],
  close: 'Everything it needs, in one place.',
  palette: { ground: '#111415', ink: '#e7e6e0', accent: '#c4e34f' },
  font: 'Hanken Grotesk',
}

describe('the script the video agent writes', () => {
  it('accepts a script that uses the captured shots', () => {
    expect(scriptSchema(['S1', 'S2']).safeParse(script).success).toBe(true)
  })

  it('rejects a shot that was not captured, a highlight outside its caption and a colour that is not hex', () => {
    const schema = scriptSchema(['S1', 'S2'])
    expect(
      schema.safeParse({ ...script, scenes: [{ shot: 'S9', caption: 'A caption here' }] }).success,
    ).toBe(false)
    expect(
      schema.safeParse({
        ...script,
        scenes: [{ shot: 'S1', caption: 'A caption here', highlight: 'elsewhere' }],
      }).success,
    ).toBe(false)
    expect(
      schema.safeParse({ ...script, palette: { ...script.palette, accent: 'lime' } }).success,
    ).toBe(false)
  })
})

describe('the timeline', () => {
  it('runs the hook, one scene per shot and the close back to back', () => {
    const t = timeline(script)
    expect(t.map((s) => s.id)).toEqual(['hook', 'scene-1', 'scene-2', 'close'])
    for (let i = 1; i < t.length; i++)
      expect(t[i]!.start).toBeCloseTo(t[i - 1]!.start + t[i - 1]!.duration)
    expect(t.at(-1)!.start + t.at(-1)!.duration).toBeLessThanOrEqual(30)
  })
})

describe('a composition for each aspect ratio', () => {
  it('declares the size and duration HyperFrames renders', () => {
    for (const ratio of Object.keys(RATIOS) as (keyof typeof RATIOS)[]) {
      const { width, height } = RATIOS[ratio]
      const html = buildComposition({ script, shots, ratio, siteHost: 'getloopscale.com' })
      expect(html).toContain(`data-width="${width}"`)
      expect(html).toContain(`data-height="${height}"`)
      expect(html).toContain(
        `data-duration="${timeline(script).at(-1)!.start + timeline(script).at(-1)!.duration}"`,
      )
      expect(html).toContain("window.__timelines['main'] = tl")
    }
  })

  it('shows each scene on its own shot and closes on the site host the project owns', () => {
    const html = buildComposition({ script, shots, ratio: '9:16', siteHost: 'getloopscale.com' })
    expect(html).toContain('src="shot-1.png"')
    expect(html).toContain('src="shot-2.png"')
    expect(html).toContain('<b>without running servers</b>')
    expect(html).toContain('getloopscale.com')
  })

  it('escapes the text the model wrote', () => {
    const html = buildComposition({
      script: { ...script, hook: ['<script>alert(1)</script>'] },
      shots,
      ratio: '1:1',
      siteHost: 'getloopscale.com',
    })
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('loads GSAP from the render folder, not from a CDN', () => {
    const html = buildComposition({ script, shots, ratio: '16:9', siteHost: 'getloopscale.com' })
    expect(html).toContain('<script src="gsap.min.js"></script>')
    expect(html).not.toContain('cdn.jsdelivr.net')
  })
})

describe('a generated shot', () => {
  const withClip: VideoScript = {
    ...script,
    scenes: [
      {
        shot: 'GEN',
        prompt: 'A laptop on a desk at night, its screen glowing, slow push in',
        caption: 'Your agent is stuck here.',
      },
      script.scenes[0]!,
    ],
  }

  it('is allowed only when generation is on, once per video, and needs a prompt', () => {
    expect(scriptSchema(['S1', 'S2']).safeParse(withClip).success).toBe(false)
    expect(scriptSchema(['S1', 'S2'], { generated: true }).safeParse(withClip).success).toBe(true)
    const twice = { ...withClip, scenes: [withClip.scenes[0]!, withClip.scenes[0]!] }
    expect(scriptSchema(['S1', 'S2'], { generated: true }).safeParse(twice).success).toBe(false)
    const noPrompt = {
      ...withClip,
      scenes: [{ shot: 'GEN', caption: 'Your agent is stuck here.' }],
    }
    expect(scriptSchema(['S1', 'S2'], { generated: true }).safeParse(noPrompt).success).toBe(false)
  })

  it('plays the clip muted for the length of its scene', () => {
    const html = buildComposition({
      script: withClip,
      shots,
      ratio: '9:16',
      siteHost: 'getloopscale.com',
      clip: 'gen-1.mp4',
    })
    const scene = timeline(withClip).find((s) => s.id === 'scene-1')!
    expect(html).toMatch(
      new RegExp(
        `<video id="clip-1" src="gen-1.mp4" data-start="${scene.start}" data-duration="${scene.duration}" data-track-index="\\d+" muted playsinline`,
      ),
    )
    expect(html).not.toContain('src="undefined"')
  })
})

describe('a project without a brand kit', () => {
  it('gets the composition it got before kits, in every ratio', () => {
    for (const ratio of Object.keys(RATIOS) as Ratio[]) {
      const before = readFileSync(
        new URL(`./fixtures/composition-${ratio.replace(':', 'x')}.html`, import.meta.url),
        'utf8',
      )
      expect(buildComposition({ script, shots, ratio, siteHost: 'getloopscale.com' })).toBe(before)
    }
  })

  it('still asks the model for the palette and the font', () => {
    const bare = { ...script, palette: undefined }
    expect(scriptSchema(['S1', 'S2']).safeParse(bare).success).toBe(false)
  })
})

describe('a project with a brand kit', () => {
  const HANKEN = new Uint8Array(
    readFileSync(new URL('../../../public/fonts/hanken-grotesk-latin.woff2', import.meta.url)),
  )
  const assetId = '6f1c2b8e-3d4a-4b5c-9d6e-7f8a9b0c1d2e'
  const kitWithFont = (licence: BrandKit['fonts']['sans']['licence']): BrandKit => {
    const kit = testKit()
    return {
      ...kit,
      fonts: {
        sans: {
          ...kit.fonts.sans,
          licence,
          files: [{ assetId, format: 'woff2', weight: '100 900', style: 'normal' }],
        },
      },
    }
  }
  const bytes = new Map([[assetId, HANKEN]])
  const kitScript: VideoScript = { ...script, palette: undefined, font: undefined }

  it('does not ask the model for a palette or a font, and drops one it sends', () => {
    const parsed = scriptSchema(['S1', 'S2'], { kit: true }).parse(script)
    expect(parsed).not.toHaveProperty('palette')
    expect(parsed).not.toHaveProperty('font')
    expect(scriptSchema(['S1', 'S2'], { kit: true }).safeParse(kitScript).success).toBe(true)
  })

  it("takes its colours from the kit's light palette by default and its font from the kit's file", () => {
    const brand = kitVideoBrand(kitWithFont('OFL-1.1'), bytes)
    for (const ratio of Object.keys(RATIOS) as Ratio[]) {
      const html = buildComposition({
        script: kitScript,
        shots,
        ratio,
        siteHost: 'getloopscale.com',
        brand,
      })
      expect(html).toContain('--ground: #F4F3EF; --ink: #16191A; --accent: #556B00;')
      expect(html).toContain("src: url('brand-sans.woff2') format('woff2')")
      expect(html).toContain("font-family: 'Hanken Grotesk', ui-sans-serif, system-ui, sans-serif;")
      expect(html).not.toContain('fonts.googleapis.com')
    }
    expect(brand.fontFiles).toEqual([
      { file: 'brand-sans.woff2', format: 'woff2', weight: '100 900', bytes: HANKEN },
    ])
  })

  it("takes its colours from the kit's dark palette when the kit sets videos to dark", () => {
    const brand = kitVideoBrand({ ...testKit(), video: { mode: 'dark' } }, new Map())
    expect(brand.palette).toEqual({ ground: '#111415', ink: '#E7E6E0', accent: '#C4E34F' })
  })

  it('uses the accent for text when the accent fill does not read on the ground', () => {
    const kit = testKit()
    const dim = {
      ...kit,
      video: { mode: 'dark' as const },
      colors: {
        ...kit.colors,
        dark: { ...kit.colors.dark, accentFill: '#2A3032', accent: '#8FB3FF' },
      },
    }
    expect(kitVideoBrand(dim, new Map()).palette.accent).toBe('#8FB3FF')
  })

  it('sets text in the fallback, with no font file, when the licence is unknown', () => {
    const brand = kitVideoBrand(kitWithFont('unknown'), new Map())
    expect(brand.fontFiles).toEqual([])
    const html = buildComposition({
      script: kitScript,
      shots,
      ratio: '9:16',
      siteHost: 'getloopscale.com',
      brand,
    })
    expect(html).not.toContain('@font-face')
    expect(html).not.toContain('fonts.googleapis.com')
    expect(html).toContain('font-family: ui-sans-serif, system-ui, sans-serif;')
  })

  it('never writes a fallback that could leave the style sheet', () => {
    const kit = testKit()
    const hostile = {
      ...kit,
      fonts: { sans: { ...kit.fonts.sans, fallback: 'x}</style><script>alert(1)</script>' } },
    }
    const html = buildComposition({
      script: kitScript,
      shots,
      ratio: '1:1',
      siteHost: 'getloopscale.com',
      brand: kitVideoBrand(hostile, new Map()),
    })
    expect(html).not.toContain('alert(1)')
  })

  it('refuses a script with no palette when there is no kit', () => {
    expect(() =>
      buildComposition({ script: kitScript, shots, ratio: '9:16', siteHost: 'getloopscale.com' }),
    ).toThrow(/palette/)
  })
})
