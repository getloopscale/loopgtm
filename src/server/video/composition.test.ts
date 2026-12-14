import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { BrandKit } from '../../shared/brand'
import { testKit } from '../brand/test-kit'
import { FRAME, LAYOUTS, MAX_SCALE, contains, inVerticalSafeArea, viewport } from './camera'
import {
  CAMERA_EASE,
  RATIOS,
  buildComposition,
  echoes,
  cameraMoves,
  interactions,
  narratedTimeline,
  openingHeadline,
  fullyVisible,
  hookSize,
  kitVideoBrand,
  readSeconds,
  scriptSchema,
  soundCues,
  timeline,
  type Ratio,
  type Shot,
  type VideoScript,
} from './composition'

/** A phone capture at 3x, with the boxes of the elements on it. */
const shot = (n: number, texts: string[]): Shot => ({
  ref: `S${n}`,
  file: `shot-${n}.png`,
  text: texts.join(' | '),
  width: 1296,
  height: 2304,
  elements: texts.map((text, i) => ({
    id: `S${n}.${i + 1}`,
    text,
    box: { x: 72, y: 300 + i * 420, w: 1150, h: 160 },
  })),
})

const shots = [
  shot(1, ['Put your AI agent online.', 'Deploy in 3 commands']),
  shot(2, ['Publish and update your agent.', 'Logs for every run']),
]

const script: VideoScript = {
  title: 'Put your agent online',
  persona: 'Developer with a local agent',
  brief: 'Show that an agent built on a laptop goes online without running servers.',
  hook: ['Your agent works.', 'Only on your laptop?'],
  scenes: [
    {
      shot: 'S1',
      focus: 'S1.1',
      caption: 'Publish it without running servers.',
      highlight: 'without running servers',
    },
    { shot: 'S1', focus: 'S1.2', caption: 'Live in 3 commands.' },
    { shot: 'S2', focus: 'S2.2', caption: 'Find what broke, and when.' },
  ],
  close: 'Everything it needs, in one place.',
  palette: { ground: '#111415', ink: '#e7e6e0', accent: '#c4e34f' },
  font: 'Hanken Grotesk',
}

const build = (over: Partial<Parameters<typeof buildComposition>[0]> = {}) =>
  buildComposition({
    script,
    shots,
    ratio: '9:16',
    name: 'LoopZero',
    siteHost: 'getloopscale.com',
    ...over,
  })

describe('the script the video agent writes', () => {
  it('accepts a script whose scenes frame elements of their own shots', () => {
    expect(scriptSchema(shots).safeParse(script).success).toBe(true)
  })

  it('rejects a focus that belongs to another shot', () => {
    const wrong = {
      ...script,
      scenes: [{ ...script.scenes[0]!, focus: 'S2.1' }, ...script.scenes.slice(1)],
    }
    expect(scriptSchema(shots).safeParse(wrong).success).toBe(false)
  })

  it('rejects a number the screens do not show', () => {
    const invented = {
      ...script,
      scenes: [
        ...script.scenes.slice(0, 2),
        { ...script.scenes[2]!, caption: 'Logs for 1,000 runs.' },
      ],
    }
    expect(scriptSchema(shots).safeParse(invented).success).toBe(false)
  })

  it('rejects a caption that says again what its framed element already says', () => {
    const echo = {
      ...script,
      scenes: [
        { ...script.scenes[0]!, caption: 'Put your AI agent online now.', highlight: undefined },
        ...script.scenes.slice(1),
      ],
    }
    expect(scriptSchema(shots).safeParse(echo).success).toBe(false)
  })

  it('rejects two scenes that frame the same element', () => {
    const twice = { ...script, scenes: [script.scenes[0]!, script.scenes[0]!, script.scenes[2]!] }
    expect(scriptSchema(shots).safeParse(twice).success).toBe(false)
  })

  it('needs at least three scenes, so the video is long enough for a feed', () => {
    expect(
      scriptSchema(shots).safeParse({ ...script, scenes: script.scenes.slice(0, 2) }).success,
    ).toBe(false)
  })

  it('rejects a shot that was not captured and a colour that is not hex', () => {
    expect(
      scriptSchema(shots).safeParse({
        ...script,
        scenes: [{ ...script.scenes[0]!, shot: 'S9' }, ...script.scenes.slice(1)],
      }).success,
    ).toBe(false)
    expect(
      scriptSchema(shots).safeParse({ ...script, palette: { ...script.palette!, accent: 'lime' } })
        .success,
    ).toBe(false)
  })
})

describe('the timeline', () => {
  const longest: VideoScript = {
    ...script,
    hook: ['x'.repeat(24), 'y'.repeat(24)],
    scenes: Array.from({ length: 5 }, () => ({
      shot: 'S1',
      focus: 'S1.1',
      caption: 'z'.repeat(72),
    })),
    close: 'w'.repeat(48),
  }
  const shortest: VideoScript = {
    ...script,
    hook: ['Hi'],
    scenes: Array.from({ length: 3 }, () => ({ shot: 'S1', focus: 'S1.1', caption: 'Yes' })),
    close: 'Go',
  }

  it('holds every line of text whole for max(1.5 s, characters / 17)', () => {
    for (const s of [script, longest, shortest]) {
      const t = timeline(s)
      for (const w of [t.hook, ...t.scenes.map((x) => x.caption), t.close])
        expect(fullyVisible(w), w.id).toBeGreaterThanOrEqual(readSeconds(w.text) - 0.05)
    }
  })

  it('lasts 15 to 60 seconds, what a feed short takes, from the shortest script to the longest', () => {
    for (const s of [shortest, longest]) {
      const { total } = timeline(s)
      expect(total).toBeGreaterThanOrEqual(15)
      expect(total).toBeLessThanOrEqual(60)
    }
  })

  it('shows the hook whole from the first frame', () => {
    const { hook } = timeline(script)
    expect(hook.start).toBe(0)
    expect(hook.in).toBe(0)
  })

  it('holds the close card until the last frame, at least 4 s', () => {
    const t = timeline(script)
    expect(t.close.end).toBe(t.total)
    expect(t.close.end - t.close.start).toBeGreaterThanOrEqual(4)
  })
})

describe('the camera between two scenes', () => {
  /** One tall page with blocks a screen apart. */
  const tall: Shot = {
    ref: 'S1',
    file: 'shot-1.png',
    text: 'page',
    width: 1296,
    height: 13824,
    elements: Array.from({ length: 12 }, (_, i) => ({
      id: `S1.${i + 1}`,
      text: `block ${i + 1}`,
      box: { x: 48, y: 400 + i * 1100, w: 1200, h: 160 },
    })),
  }
  const along = (focuses: string[]): VideoScript => ({
    ...script,
    scenes: focuses.map((focus) => ({ shot: 'S1', focus, caption: 'A caption long enough.' })),
  })

  /**
   * GSAP's in-out eases, as gsap 3 defines them (power2 is cubic, not quadratic: a quadratic
   * model passed this test while the rendered pans peaked 1.4 times over the limit).
   */
  const EASES: Record<string, (t: number) => number> = {
    'power1.inOut': (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
    'power2.inOut': (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
    'sine.inOut': (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  }
  const ease = EASES[CAMERA_EASE]!

  it('never moves the page more than 90 px a frame at 1920 high, at its fastest', () => {
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const moves = cameraMoves(along(['S1.3', 'S1.4', 'S1.5']), [tall], ratio).moves
      const pans = moves.filter((m) => m.duration > 0 && moves.indexOf(m) > 0)
      expect(pans.length).toBeGreaterThan(0)
      for (const move of pans) {
        const before = moves[moves.indexOf(move) - 1]!
        const travel = Math.abs(move.cam.cy - before.cam.cy) * move.cam.scale
        const frames = Math.round(move.duration * 30)
        let peak = 0
        for (let f = 1; f <= frames; f++)
          peak = Math.max(peak, travel * (ease(f / frames) - ease((f - 1) / frames)))
        expect(peak, ratio).toBeLessThanOrEqual((90 * RATIOS[ratio].height) / 1920 + 0.5)
      }
    }
  })

  it('cuts instead of a pan that would take longer than 1.6 s at that speed', () => {
    const moves = cameraMoves(along(['S1.1', 'S1.6', 'S1.7']), [tall], '9:16').moves
    const toSixth = moves.find((m) => m.cam.cy > 5000)!
    expect(toSixth.duration).toBe(0)
  })

  it('sounds a cut where the camera jumps instead of panning, on the same capture', () => {
    const jumping = along(['S1.1', 'S1.6', 'S1.7'])
    const t = timeline(jumping)
    const cuts = soundCues(jumping, [tall], '9:16', t).filter((c) => c.kind === 'cut')
    expect(cuts.map((c) => c.at)).toEqual([t.scenes[1]!.start])
  })
})

describe('the spotlight', () => {
  it('lights the group a heading belongs to, so the proof under it is not dimmed', () => {
    const grouped: Shot = {
      ...shots[0]!,
      elements: [
        { ...shots[0]!.elements[0]!, group: { x: 40, y: 280, w: 1210, h: 700 } },
        shots[0]!.elements[1]!,
      ],
    }
    const { marks } = cameraMoves(script, [grouped, shots[1]!], '9:16')
    expect(marks[0]!.box).toEqual({ x: 40, y: 280, w: 1210, h: 700 })
  })
})

describe('the text of a vertical video', () => {
  it('sits where no feed draws its buttons or caption', () => {
    expect(inVerticalSafeArea(LAYOUTS['9:16'].text)).toBe(true)
  })

  it('sizes the hook so its longest line fits the text area', () => {
    const size = hookSize(LAYOUTS['9:16'], ['x'.repeat(24)])
    expect(24 * 0.56 * size).toBeLessThanOrEqual(LAYOUTS['9:16'].text.w)
    expect(size).toBeGreaterThanOrEqual(48)
  })
})

/** The clips of a composition: id, start and end, read from its HTML. */
function clips(html: string) {
  return [
    ...html.matchAll(
      /id="([^"]+)" class="[^"]*clip[^"]*" data-start="([\d.]+)" data-duration="([\d.]+)"/g,
    ),
  ].map((m) => ({ id: m[1]!, start: Number(m[2]), end: Number(m[2]) + Number(m[3]) }))
}

describe('a composition for each aspect ratio', () => {
  it('declares the size and duration HyperFrames renders', () => {
    for (const ratio of Object.keys(RATIOS) as Ratio[]) {
      const { width, height } = RATIOS[ratio]
      const html = build({ ratio })
      expect(html).toContain(`data-width="${width}"`)
      expect(html).toContain(`data-height="${height}"`)
      expect(html).toContain(`data-duration="${timeline(script).total}"`)
      expect(html).toContain("window.__timelines['main'] = tl")
    }
  })

  it('opens on the hook over the first capture, both there at frame 0', () => {
    const html = build()
    const at0 = clips(html)
      .filter((c) => c.start === 0)
      .map((c) => c.id)
    expect(at0).toEqual(expect.arrayContaining(['screen', 'hook']))
    expect(html).toContain("tl.set('#layer-S1', { opacity: 1 }, 0)")
  })

  it('shows only the close card, with the wordmark, the close line and the site, in its last seconds', () => {
    const html = build()
    const { close, total } = timeline(script)
    const after = clips(html)
      .filter((c) => c.end > close.start + 0.3 + 0.01)
      .map((c) => c.id)
    expect(after).toEqual(['close'])
    expect(clips(html).find((c) => c.id === 'close')!.end).toBe(total)
    const card = /<section id="close"[\s\S]*?<\/section>/.exec(html)![0]
    expect(card).toContain('<div class="wordmark">LoopZero</div>')
    expect(card).toContain('<div class="host">')
    expect(card).toContain('<div class="line">')
  })

  it('gives the logo a width of its own, so an SVG without a size still shows in the close card', () => {
    // Render 717cae5e drew the kit's SVG (a viewBox, no width) 0 px wide inside the close card.
    const html = build()
    const rule = /\.logo \{([^}]*)\}/.exec(html)![1]!
    expect(rule).toMatch(/(^|[;\s])width: \d+px/)
    expect(rule).toContain('height: auto')
  })

  it("ends on the kit's logo when the kit has one", () => {
    const brand = kitVideoBrand(testKit(), new Map(), {
      bytes: new Uint8Array([1]),
      mimeType: 'image/png',
    })
    const html = build({ script: { ...script, palette: undefined, font: undefined }, brand })
    expect(brand.logo?.file).toBe('brand-logo.png')
    expect(html).toContain('<img class="logo" src="brand-logo.png" alt="LoopZero" />')
  })

  it('draws each capture once and closes on the site host the project owns', () => {
    const html = build()
    expect(html.match(/src="shot-1.png"/g)).toHaveLength(1)
    expect(html).toContain('src="shot-2.png"')
    expect(html).toContain('<b>without running servers</b>')
    expect(html).toContain('getloopscale.com')
  })

  it('escapes the text the model wrote', () => {
    const html = build({ script: { ...script, hook: ['<script>alert(1)</script>'] }, ratio: '1:1' })
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('loads GSAP from the render folder, not from a CDN', () => {
    const html = build({ ratio: '16:9' })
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
      ...script.scenes.slice(1),
    ],
  }

  it('is allowed only when generation is on, once per video, and needs a prompt', () => {
    expect(scriptSchema(shots).safeParse(withClip).success).toBe(false)
    expect(scriptSchema(shots, { generated: true }).safeParse(withClip).success).toBe(true)
    const twice = {
      ...withClip,
      scenes: [withClip.scenes[0]!, withClip.scenes[0]!, withClip.scenes[1]!],
    }
    expect(scriptSchema(shots, { generated: true }).safeParse(twice).success).toBe(false)
    const noPrompt = {
      ...withClip,
      scenes: [{ shot: 'GEN', caption: 'Your agent is stuck here.' }, ...withClip.scenes.slice(1)],
    }
    expect(scriptSchema(shots, { generated: true }).safeParse(noPrompt).success).toBe(false)
  })

  it('plays the clip muted for the length of its scene', () => {
    const html = build({ script: withClip, clip: 'gen-1.mp4' })
    const scene = timeline(withClip).scenes[0]!
    expect(html).toContain(
      `<video id="gen-clip" class="clip" src="gen-1.mp4" data-start="${scene.start}" data-duration="${scene.end - scene.start}"`,
    )
    expect(html).not.toContain('src="undefined"')
  })
})

describe('a project without a brand kit', () => {
  it('still asks the model for the palette and the font', () => {
    const bare = { ...script, palette: undefined }
    expect(scriptSchema(shots).safeParse(bare).success).toBe(false)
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
    const parsed = scriptSchema(shots, { kit: true }).parse(script)
    expect(parsed).not.toHaveProperty('palette')
    expect(parsed).not.toHaveProperty('font')
    expect(scriptSchema(shots, { kit: true }).safeParse(kitScript).success).toBe(true)
  })

  it("takes its colours from the kit's light palette by default and its font from the kit's file", () => {
    const brand = kitVideoBrand(kitWithFont('OFL-1.1'), bytes)
    for (const ratio of Object.keys(RATIOS) as Ratio[]) {
      const html = buildComposition({
        script: kitScript,
        shots,
        ratio,
        name: 'LoopZero',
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
      name: 'LoopZero',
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
      name: 'LoopZero',
      siteHost: 'getloopscale.com',
      brand: kitVideoBrand(hostile, new Map()),
    })
    expect(html).not.toContain('alert(1)')
  })

  it('refuses a script with no palette when there is no kit', () => {
    expect(() =>
      buildComposition({
        script: kitScript,
        shots,
        ratio: '9:16',
        name: 'LoopZero',
        siteHost: 'getloopscale.com',
      }),
    ).toThrow(/palette/)
  })
})

describe('a scene that taps or types on the app', () => {
  const FIELD = {
    background: 'rgb(24, 26, 27)',
    color: 'rgb(231, 230, 224)',
    font: '"Inter Display", sans-serif',
    fontPx: 48,
    padPx: 36,
  }
  /** An app screen with a heading, a search field and a button. */
  const app: Shot = {
    ref: 'A1',
    file: 'app-a1.png',
    text: 'Agents | Search agents | New agent',
    width: 1296,
    height: 2304,
    elements: [
      { id: 'A1.1', text: 'Agents', box: { x: 72, y: 200, w: 600, h: 120 } },
      {
        id: 'A1.2',
        text: 'Search agents',
        kind: 'field',
        field: FIELD,
        box: { x: 72, y: 500, w: 1150, h: 132 },
      },
      { id: 'A1.3', text: 'New agent', kind: 'control', box: { x: 72, y: 900, w: 400, h: 132 } },
    ],
  }
  const withApp = [shots[0]!, app]
  const typing: VideoScript = {
    ...script,
    scenes: [
      script.scenes[0]!,
      { shot: 'A1', focus: 'A1.2', caption: 'Find the one that broke.', type: 'refund bot' },
      { shot: 'A1', focus: 'A1.3', caption: 'Start a new one from here.' },
    ],
  }

  it('in a narrated video, starts the line of a typing scene with the typing, in every ratio', () => {
    const spoken = { hook: 2, scenes: [2, 2.5, 2], close: 1.5 }
    const t = narratedTimeline(typing, withApp, spoken)
    const starts = (['9:16', '1:1', '16:9'] as const).map((ratio) => {
      const [typed] = interactions(typing, withApp, ratio, t)
      return typed!.press + 0.25
    })
    // The soundtrack is shared by every ratio, so the line waits for the latest typing.
    expect(t.voice!.scenes[1]!).toBeGreaterThanOrEqual(Math.max(...starts) - 1e-9)
    expect(t.voice!.scenes[1]! - Math.max(...starts)).toBeLessThanOrEqual(0.1 + 1e-9)
    expect(t.scenes[1]!.end - (t.voice!.scenes[1]! + 2.5)).toBeLessThanOrEqual(0.6 + 1e-9)
  })

  describe('the sound cues of a video', () => {
    const t = timeline(typing)
    const cues = soundCues(typing, withApp, '9:16', t)
    const html = buildComposition({
      script: typing,
      shots: withApp,
      ratio: '9:16',
      name: 'LoopZero',
      siteHost: 'loopzero.dev',
    })
    const of = (kind: string) => cues.filter((c) => c.kind === kind)

    it('opens with a hit on the first frame', () => {
      expect(cues[0]).toEqual({ at: 0, kind: 'open' })
    })

    it('resolves as the close card comes in', () => {
      expect(of('close')).toEqual([{ at: t.close.start, kind: 'close' }])
    })

    it('presses where the touch presses into the field', () => {
      const [typed] = interactions(typing, withApp, '9:16', t)
      expect(of('press').map((c) => c.at)).toEqual([typed!.press])
    })

    it('sounds a key the moment each typed character shows', () => {
      const shown = [
        ...html.matchAll(/\.ch:nth-of-type\(\d+\)', \{ display: 'inline' \}, ([\d.]+)\)/g),
      ].map((m) => Number(m[1]))
      expect(shown.length).toBe('refund bot'.length)
      expect(of('key').map((c) => c.at)).toEqual(shown)
    })

    it('cuts where a scene changes capture, not where it stays on the same one', () => {
      expect(of('cut').map((c) => c.at)).toEqual([t.scenes[1]!.start])
    })

    it('moves with each camera pan, ending as the camera lands', () => {
      const { marks } = cameraMoves(typing, withApp, '9:16', t)
      const ends = of('move').map((c) => Math.round((c.at + c.seconds!) * 10) / 10)
      expect(ends).toEqual(marks.map((m) => m.at))
    })

    it('keeps every cue inside the video, in time order', () => {
      const times = cues.map((c) => c.at)
      expect(times).toEqual([...times].sort((a, b) => a - b))
      expect(Math.max(...times)).toBeLessThan(t.total)
    })
  })

  describe('a typing line with its word times', () => {
    const ratios = ['9:16', '1:1', '16:9'] as const
    const said = (n: number, gap: number) =>
      Array.from({ length: n }, (_, i) => ({ word: `w${i}`, start: i * gap, end: i * gap + 0.2 }))
    const typedIn = (t: ReturnType<typeof narratedTimeline>) =>
      ratios.map((ratio) => interactions(typing, withApp, ratio, t)[0]!)

    it('starts as the touch comes in when its last words still come after the text is whole', () => {
      const words = said(8, 0.4)
      const t = narratedTimeline(typing, withApp, { hook: 2, scenes: [2, 3, 2], close: 1.5 }, [
        undefined,
        words,
        undefined,
      ])
      const typed = typedIn(t)
      // A gap with no voice before a typing scene read as a hole twice as long as the others.
      expect(t.voice!.scenes[1]!).toBeCloseTo(Math.max(...typed.map((a) => a.at)), 5)
      for (const a of typed) expect(t.voice!.scenes[1]! + 2.4).toBeGreaterThanOrEqual(a.done)
    })

    it('holds a short line until its last two words come after the text is whole, in every ratio', () => {
      const words = said(3, 0.2)
      const t = narratedTimeline(typing, withApp, { hook: 2, scenes: [2, 0.8, 2], close: 1.5 }, [
        undefined,
        words,
        undefined,
      ])
      // The payoff never plays over a field still being filled.
      for (const a of typedIn(t))
        expect(t.voice!.scenes[1]! + 0.2, a.layer).toBeGreaterThanOrEqual(a.done)
    })
  })

  it('accepts typing into a field', () => {
    expect(scriptSchema(withApp).safeParse(typing).success).toBe(true)
  })

  it('types only into a field, never into text or a button', () => {
    const wrong = {
      ...typing,
      scenes: [typing.scenes[0]!, { ...typing.scenes[1]!, focus: 'A1.1' }, typing.scenes[2]!],
    }
    expect(scriptSchema(withApp).safeParse(wrong).success).toBe(false)
  })

  it('refuses a tap on its own: a read-only capture never shows what a tap did', () => {
    const tapping = {
      ...typing,
      scenes: [typing.scenes[0]!, typing.scenes[1]!, { ...typing.scenes[2]!, tap: true }],
    }
    const parsed = scriptSchema(withApp).safeParse(tapping)
    expect(parsed.success && 'tap' in parsed.data.scenes[2]!).toBe(false)
  })

  it('keeps the typed text in its field while the next scene stays on the same screen', () => {
    const html = build({ script: typing, shots: withApp })
    expect(html).not.toContain("tl.to('#typed-2', { opacity: 0")
    const end = Math.round((timeline(typing).scenes[1]!.end - 0.25) * 10) / 10
    expect(html).toContain(`tl.set('#typed-2 .caret', { display: 'none' }, ${end})`)
  })

  it('takes the typed text away with its screen when the video cuts to another one', () => {
    const away: VideoScript = {
      ...typing,
      scenes: [
        typing.scenes[0]!,
        typing.scenes[1]!,
        { shot: 'S1', focus: 'S1.2', caption: 'Live in 3 commands.' },
      ],
    }
    const html = build({ script: away, shots: withApp })
    const cut = timeline(away).scenes[2]!.start
    expect(html).toContain(
      `tl.to('#typed-2', { opacity: 0, duration: 0.15, ease: 'power2.inOut' }, ${cut})`,
    )
  })

  it('types a long input in two seconds at most', () => {
    const long = 'a refund that went to the wrong card'
    const t = timeline({
      ...typing,
      scenes: [typing.scenes[0]!, { ...typing.scenes[1]!, type: long }, typing.scenes[2]!],
    })
    const [typed] = interactions(
      {
        ...typing,
        scenes: [typing.scenes[0]!, { ...typing.scenes[1]!, type: long }, typing.scenes[2]!],
      },
      withApp,
      '9:16',
      t,
    )
    expect(typed!.done - typed!.press).toBeLessThanOrEqual(0.25 + 2 + 0.05)
  })

  it('types no number the screens do not show', () => {
    const wrong = {
      ...typing,
      scenes: [typing.scenes[0]!, { ...typing.scenes[1]!, type: 'order 4471' }, typing.scenes[2]!],
    }
    expect(scriptSchema(withApp).safeParse(wrong).success).toBe(false)
  })

  it('finishes typing and holds it before the caption goes, in every ratio', () => {
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const t = timeline(typing)
      const typed = interactions(typing, withApp, ratio, t).find((i) => i.kind === 'type')!
      expect(typed.done, ratio).toBeLessThanOrEqual(t.scenes[1]!.end - 0.25 - 0.5)
      expect(typed.at, ratio).toBeGreaterThanOrEqual(
        cameraMoves(typing, withApp, ratio, t).marks[1]!.at,
      )
    }
  })

  it('draws the typed text over the field in its own look, one letter at a time', () => {
    const html = build({ script: typing, shots: withApp })
    expect(html).toContain('id="typed-2"')
    expect(html).toContain('background:rgb(24, 26, 27)')
    expect(html).toContain("font-family:'Inter Display', sans-serif")
    expect(html.match(/class="ch"/g)).toHaveLength('refund bot'.length)
    expect(html).toContain('id="touch-2"')
    expect(html).not.toContain('id="touch-3"')
  })

  it('escapes typed text', () => {
    const html = build({
      script: {
        ...typing,
        scenes: [typing.scenes[0]!, { ...typing.scenes[1]!, type: '<b>x</b>' }, typing.scenes[2]!],
      },
      shots: withApp,
    })
    expect(html).not.toContain('<b>x')
  })
})

describe('a label that says the data is made up', () => {
  /** A tall page whose made-up label sits at y 6000, far from the first elements. */
  const page: Shot = {
    ref: 'S1',
    file: 'shot-1.png',
    text: 'page',
    width: 1296,
    height: 13824,
    elements: Array.from({ length: 12 }, (_, i) => ({
      id: `S1.${i + 1}`,
      text: `block ${i + 1}`,
      box: { x: 48, y: 400 + i * 1100, w: 1200, h: 160 },
    })),
    denied: [{ text: 'made-up data', box: { x: 48, y: 6000, w: 900, h: 60 } }],
  }
  const along = (focuses: string[]): VideoScript => ({
    ...script,
    scenes: focuses.map((focus) => ({ shot: 'S1', focus, caption: 'A caption long enough.' })),
  })

  it('lets a script through when no framing or pan shows the label', () => {
    expect(scriptSchema([page]).safeParse(along(['S1.1', 'S1.2', 'S1.3'])).success).toBe(true)
  })

  it('refuses a scene that frames the label, in any ratio', () => {
    const parsed = scriptSchema([page]).safeParse(along(['S1.1', 'S1.2', 'S1.6']))
    expect(parsed.success).toBe(false)
    expect(JSON.stringify(parsed.error?.issues)).toContain('made-up data')
  })

  it('refuses a pan that sweeps across the label on its way', () => {
    const moves = cameraMoves(along(['S1.4', 'S1.5', 'S1.7']), [page], '9:16').moves
    // From block 5 (y 4800) to block 7 (y 7000) the camera pans over y 6000, a cut would not.
    expect(moves.some((m) => m.duration > 0 && m.cam.cy > 6000)).toBe(true)
    expect(scriptSchema([page]).safeParse(along(['S1.4', 'S1.5', 'S1.7'])).success).toBe(false)
  })
})

describe('the screen of each scene', () => {
  it('cuts no line the page drew, even one no element holds', () => {
    // Two elements far apart; between them, lines of text the capture kept but offered no one.
    const lines = Array.from({ length: 120 }, (_, i) => ({
      x: 48,
      y: 600 + i * 60,
      w: 1100,
      h: 36,
    }))
    const page: Shot = {
      ref: 'S1',
      file: 'shot-1.png',
      text: 'page',
      width: 1296,
      height: 9216,
      elements: ['S1.1', 'S1.2', 'S1.3'].map((id, i) => ({
        id,
        text: `block ${i + 1}`,
        box: { x: 48, y: 1200 + i * 2400, w: 1200, h: 150 },
      })),
      lines,
    }
    const run: VideoScript = {
      ...script,
      scenes: ['S1.1', 'S1.2', 'S1.3'].map((focus) => ({
        shot: 'S1',
        focus,
        caption: 'A caption long enough.',
      })),
    }
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const { moves } = cameraMoves(run, [page], ratio)
      for (const m of moves.slice(1)) {
        const view = viewport(LAYOUTS[ratio], m.cam)
        const cut = lines.filter(
          (b) =>
            (view.y > b.y && view.y < b.y + b.h) ||
            (view.y + view.h > b.y && view.y + view.h < b.y + b.h),
        )
        expect(cut, `${ratio} scene ${m.scene}`).toEqual([])
      }
    }
  })

  it('cuts no line of text at its top or bottom edge on a page with gaps to land in', () => {
    const page: Shot = {
      ref: 'S1',
      file: 'shot-1.png',
      text: 'page',
      width: 1296,
      height: 9216,
      elements: Array.from({ length: 30 }, (_, i) => ({
        id: `S1.${i + 1}`,
        text: `block ${i + 1}`,
        box: { x: 48, y: 100 + i * 300, w: 1200, h: 150 },
      })),
    }
    const run: VideoScript = {
      ...script,
      scenes: ['S1.8', 'S1.10', 'S1.12'].map((focus) => ({
        shot: 'S1',
        focus,
        caption: 'A caption long enough.',
      })),
    }
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const layout = LAYOUTS[ratio]
      const { moves } = cameraMoves(run, [page], ratio)
      for (const m of moves.slice(1)) {
        const view = viewport(layout, m.cam)
        const cut = page.elements.filter(
          ({ box: b }) =>
            (view.y > b.y && view.y < b.y + b.h) ||
            (view.y + view.h > b.y && view.y + view.h < b.y + b.h),
        )
        expect(cut, `${ratio} scene ${m.scene}`).toEqual([])
      }
    }
  })
})

describe('the headline a video opens on', () => {
  /** A page whose large headline sits at its top, under a small line. */
  const page: Shot = {
    ref: 'S1',
    file: 'shot-1.png',
    text: 'page',
    width: 1296,
    height: 9216,
    elements: [
      { id: 'S1.1', text: 'Sign in', size: 42, box: { x: 900, y: 30, w: 300, h: 90 } },
      {
        id: 'S1.2',
        text: 'Build agents like Acme',
        size: 120,
        box: { x: 48, y: 220, w: 1200, h: 300 },
      },
      {
        id: 'S1.3',
        text: 'Huge words far below',
        size: 200,
        box: { x: 48, y: 6000, w: 1200, h: 400 },
      },
    ],
  }

  it('is the largest text the opening screen shows, in any ratio', () => {
    expect(openingHeadline(page)?.id).toBe('S1.2')
  })

  it('may not name a competitor: the first scene starts on another capture', () => {
    const other = shots[1]!
    const banned = { ...page, opensOn: 'Acme' }
    const opening: VideoScript = {
      ...script,
      scenes: [
        { shot: 'S1', focus: 'S1.3', caption: 'A caption long enough.' },
        { shot: 'S2', focus: 'S2.1', caption: 'Another caption here.' },
        { shot: 'S2', focus: 'S2.2', caption: 'And one more caption.' },
      ],
    }
    const parsed = scriptSchema([banned, other]).safeParse(opening)
    expect(parsed.success).toBe(false)
    expect(JSON.stringify(parsed.error?.issues)).toContain('Acme')
    const later = {
      ...opening,
      scenes: [opening.scenes[1]!, opening.scenes[2]!, opening.scenes[0]!],
    }
    expect(scriptSchema([banned, other]).safeParse(later).success).toBe(true)
  })
})

describe('a scene whose element stands alone in its row', () => {
  /** A page: a narrow button alone in its row, and two cards side by side lower down. */
  const page: Shot = {
    ref: 'S1',
    file: 'shot-1.png',
    text: 'page',
    width: 1296,
    height: 9216,
    elements: [
      { id: 'S1.1', text: 'A heading at the top', box: { x: 48, y: 600, w: 1200, h: 200 } },
      { id: 'S1.2', text: 'Start free', box: { x: 408, y: 1500, w: 480, h: 140 } },
      { id: 'S1.3', text: 'Left card', box: { x: 48, y: 2400, w: 560, h: 160 } },
      { id: 'S1.4', text: 'Right card', box: { x: 688, y: 2400, w: 560, h: 160 } },
    ],
  }
  const run: VideoScript = {
    ...script,
    scenes: ['S1.1', 'S1.2', 'S1.3'].map((focus) => ({
      shot: 'S1',
      focus,
      caption: 'A caption long enough to read.',
    })),
  }

  for (const ratio of ['9:16', '1:1', '16:9'] as const) {
    it(`moves in on it after landing, keeps it whole and holds before the scene ends (${ratio})`, () => {
      const t = timeline(run)
      const { moves } = cameraMoves(run, [page], ratio, t)
      const [land, punch] = moves.filter((m) => m.scene === 2)
      expect(punch, 'no punch-in').toBeDefined()
      expect(punch!.at).toBeGreaterThanOrEqual(land!.at + land!.duration)
      expect(punch!.cam.scale).toBeGreaterThan(land!.cam.scale)
      expect(punch!.cam.scale).toBeLessThanOrEqual(MAX_SCALE)
      expect(contains(viewport(LAYOUTS[ratio], punch!.cam), page.elements[1]!.box)).toBe(true)
      expect(t.scenes[1]!.end - (punch!.at + punch!.duration)).toBeGreaterThanOrEqual(0.8)
    })
  }

  it('backs off before a line the screen shows would run past its sides', () => {
    // Full-width lines just above and below the button: any zoom in would cut them at the sides.
    const tight: Shot = {
      ...page,
      lines: [
        { x: 48, y: 1300, w: 1200, h: 60 },
        page.elements[1]!.box,
        { x: 48, y: 1780, w: 1200, h: 60 },
      ],
    }
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const { moves } = cameraMoves(run, [tight], ratio)
      for (const m of moves.filter((m) => m.scene === 2)) {
        const view = viewport(LAYOUTS[ratio], m.cam)
        const cut = tight.lines!.filter(
          (l) =>
            l.y < view.y + view.h &&
            l.y + l.h > view.y &&
            (l.x < view.x - 1 || l.x + l.w > view.x + view.w + 1),
        )
        expect(cut, ratio).toEqual([])
      }
    }
  })

  it('does not move in on an element that shares its row', () => {
    const { moves } = cameraMoves(run, [page], '9:16')
    const [land, ...after] = moves.filter((m) => m.scene === 3)
    expect(after.every((m) => m.cam.scale === land!.cam.scale)).toBe(true)
  })
})

describe('a scene the camera cannot move in on', () => {
  /** A text page: full-width lines every 60 px, offered as three full-width elements. */
  const lines = Array.from({ length: 60 }, (_, i) => ({ x: 48, y: 300 + i * 150, w: 1200, h: 36 }))
  const page: Shot = {
    ref: 'S1',
    file: 'shot-1.png',
    text: 'page',
    width: 1296,
    height: 9216,
    elements: ['S1.1', 'S1.2', 'S1.3'].map((id, i) => ({
      id,
      text: `paragraph ${i + 1}`,
      box: { x: 48, y: 1200 + i * 1200, w: 1200, h: 216 },
    })),
    lines,
  }
  const run: VideoScript = {
    ...script,
    scenes: ['S1.1', 'S1.2', 'S1.3'].map((focus) => ({
      shot: 'S1',
      focus,
      caption: 'A caption long enough to read.',
    })),
  }

  for (const ratio of ['9:16', '1:1', '16:9'] as const) {
    it(`drifts slowly down the page while it holds, the element whole and no line cut (${ratio})`, () => {
      const t = timeline(run)
      const { moves } = cameraMoves(run, [page], ratio, t)
      const [land, drift] = moves.filter((m) => m.scene === 2)
      expect(drift, 'no drift').toBeDefined()
      expect(drift!.at).toBeGreaterThanOrEqual(land!.at + land!.duration)
      expect(drift!.at + drift!.duration).toBeLessThanOrEqual(t.scenes[1]!.end)
      expect(drift!.cam.scale).toBe(land!.cam.scale)
      expect(Math.abs(drift!.cam.cy - land!.cam.cy) * drift!.cam.scale).toBeGreaterThanOrEqual(16)
      const view = viewport(LAYOUTS[ratio], drift!.cam)
      expect(contains(view, page.elements[1]!.box)).toBe(true)
      const cut = lines.filter(
        (b) =>
          (view.y > b.y && view.y < b.y + b.h) ||
          (view.y + view.h > b.y && view.y + view.h < b.y + b.h),
      )
      expect(cut).toEqual([])
    })
  }

  it('never ends a drift cutting an element its landing kept whole, text or not', () => {
    // A nav bar at the page's top whose box holds no text line near its edges, as a button's does.
    const withNav: Shot = {
      ...page,
      elements: [
        { id: 'S1.9', text: 'Menu', box: { x: 0, y: 0, w: 1296, h: 200 } },
        { id: 'S1.8', text: 'The headline', box: { x: 48, y: 260, w: 1200, h: 220 } },
        ...page.elements,
      ],
      lines: lines.filter((l) => l.y > 500),
    }
    const top: VideoScript = {
      ...run,
      scenes: [
        { shot: 'S1', focus: 'S1.8', caption: 'A caption long enough to read.' },
        ...run.scenes.slice(1),
      ],
    }
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const { moves } = cameraMoves(top, [withNav], ratio)
      const [land, drift] = moves.filter((m) => m.scene === 1 && m.duration > 0)
      if (!drift) continue
      const cutBy = (view: { y: number; h: number }) => (b: { y: number; h: number }) =>
        (view.y > b.y && view.y < b.y + b.h) ||
        (view.y + view.h > b.y && view.y + view.h < b.y + b.h)
      const landed = viewport(LAYOUTS[ratio], land!.cam)
      const ended = viewport(LAYOUTS[ratio], drift.cam)
      const nav = withNav.elements[0]!.box
      expect(cutBy(ended)(nav) && !cutBy(landed)(nav), ratio).toBe(false)
    }
  })

  it('drifts at three frame pixels a frame at most, or not at all under 30 pixels', () => {
    for (const ratio of ['9:16', '1:1', '16:9'] as const) {
      const { moves } = cameraMoves(run, [page], ratio)
      for (const scene of [1, 2, 3]) {
        const [land, drift] = moves.filter((m) => m.scene === scene && m.duration > 0).slice(-2)
        if (!drift || drift.cam.scale !== land!.cam.scale || drift === land) continue
        const framePx = Math.abs(drift.cam.cy - land!.cam.cy) * drift.cam.scale
        const scale = FRAME[ratio].height / 1920
        expect(framePx / scale, `${ratio} ${scene}`).toBeGreaterThanOrEqual(30)
        expect(
          ((Math.PI / 2) * (framePx / scale)) / (drift.duration * 30),
          `${ratio} ${scene}`,
        ).toBeLessThanOrEqual(3)
      }
    }
  })

  it('keeps a field still while text is typed into it, and drifts once the text has held', () => {
    const typing: VideoScript = {
      ...run,
      scenes: run.scenes.map((s, i) => (i === 1 ? { ...s, type: 'hello there' } : s)),
    }
    const withField: Shot = {
      ...page,
      elements: page.elements.map((e, i) =>
        i === 1
          ? {
              ...e,
              kind: 'field' as const,
              field: {
                background: 'rgb(0, 0, 0)',
                color: 'rgb(255, 255, 255)',
                font: 'Inter',
                fontPx: 48,
                padPx: 24,
              },
            }
          : e,
      ),
    }
    const t = timeline(typing)
    const [typed] = interactions(typing, [withField], '9:16', t)
    const later = cameraMoves(typing, [withField], '9:16', t).moves.filter((m) => m.scene === 2)
    expect(later).toHaveLength(2)
    expect(later[1]!.at).toBeGreaterThanOrEqual(typed!.done + 0.5)
  })
})

describe('a caption that repeats what its screen says', () => {
  it('is caught across plurals and small words', () => {
    expect(
      echoes(
        'Every step your agent takes, on one screen.',
        'Run AI agents in production. See every step they take.',
      ),
    ).toBe(true)
    expect(echoes('Todas as etapas do seu agente.', 'Veja cada etapa que os agentes fazem.')).toBe(
      true,
    )
  })

  it('lets through a caption that says what the screen cannot', () => {
    expect(
      echoes(
        'Find the failing step before your customer does.',
        'Run AI agents in production. See every step they take.',
      ),
    ).toBe(false)
  })
})

describe('the timeline of a narrated video', () => {
  const spoken = { hook: 4.2, scenes: [1, 6.5, 0.8], close: 3 }

  it('gives each part time for its line, with air after it', () => {
    const t = timeline(script, spoken)
    expect(t.hook.end - t.voice!.hook).toBeGreaterThanOrEqual(4.2 + 0.3 - 1e-9)
    expect(t.scenes[1]!.end - t.voice!.scenes[1]!).toBeGreaterThanOrEqual(6.5 + 0.3 - 1e-9)
    expect(t.close.end - t.voice!.close).toBeGreaterThanOrEqual(3 + 0.3 - 1e-9)
  })

  it('starts each line inside its own part, after the part begins', () => {
    const t = timeline(script, spoken)
    expect(t.voice!.hook).toBeGreaterThan(0)
    t.scenes.forEach((s, i) => {
      expect(t.voice!.scenes[i]!).toBeGreaterThan(s.caption.start)
      expect(t.voice!.scenes[i]!).toBeLessThan(s.end)
    })
    expect(t.voice!.close).toBeGreaterThan(t.close.start)
  })

  it('fits a narrated scene to its line, with no long still tail after it', () => {
    const lines = { hook: 2, scenes: [2.1, 1.9, 2.2], close: 1.5 }
    const t = timeline(script, lines)
    t.scenes.forEach((scene, i) => {
      const lineEnd = t.voice!.scenes[i]! + lines.scenes[i]!
      expect(scene.end - lineEnd, `scene ${i + 1}`).toBeLessThanOrEqual(0.6 + 1e-9)
    })
  })

  it('still gives a short line time to read its caption', () => {
    const t = timeline(script, { hook: 0.5, scenes: [0.5, 0.5, 0.5], close: 0.5 })
    for (const scene of t.scenes) expect(scene.end - scene.start).toBeGreaterThanOrEqual(2.4 - 1e-9)
  })
})

describe('a narrated composition', () => {
  const words = (line: string, from = 0) =>
    line.split(' ').map((word, i) => ({ word, start: from + i * 0.3, end: from + i * 0.3 + 0.25 }))
  const narration = {
    spoken: { hook: 1.5, scenes: [6.4, 1.2, 1.5], close: 1.2 },
    scenes: [words('You publish it without running servers, today.'), undefined, undefined],
  }

  it('colours a highlight when the voice says its first word', () => {
    const html = build({ narration })
    const t = timeline(script, narration.spoken)
    // "without" is the fourth word: 0.9 s into the line.
    const at = Math.round((t.voice!.scenes[0]! + 0.9) * 10) / 10
    expect(html).toContain(
      `tl.fromTo('#caption-1 b', { color: '#e7e6e0' }, { color: '#c4e34f', duration: 0.2 }, ${at})`,
    )
  })

  it('leaves a highlight coloured from the start when the voice never says it', () => {
    const html = build({
      narration: {
        ...narration,
        scenes: [words('Publish it with one command.'), undefined, undefined],
      },
    })
    expect(html).not.toContain("tl.fromTo('#caption-1 b'")
  })

  it('brings a later hook line in as the voice says its first word', () => {
    const html = build({
      narration: { ...narration, hook: words('Your agent works. Only on your laptop?') },
    })
    // "Only" is the fourth word, 0.9 s into a line that starts 0.3 s in.
    expect(html).toContain(
      "tl.fromTo('#hook .line:nth-child(2)', { opacity: 0 }, { opacity: 1, duration: 0.2, ease: 'power2.out' }, 1.2)",
    )
  })

  it('times a later hook line by the word it opens, after the words already said', () => {
    const html = build({
      script: { ...script, hook: ['Your agent works.', 'Your users wait.'] },
      narration: { ...narration, hook: words('Your agent works. Your users wait.') },
    })
    // The second "Your" is the fourth word, 0.9 s in, not the first one at 0.
    expect(html).toContain(
      "tl.fromTo('#hook .line:nth-child(2)', { opacity: 0 }, { opacity: 1, duration: 0.2, ease: 'power2.out' }, 1.2)",
    )
  })

  it('shows the whole hook from the first frame when the voice never says a later line', () => {
    const html = build({
      narration: { ...narration, hook: words('Your agent works on your laptop.') },
    })
    expect(html).not.toContain("tl.fromTo('#hook .line")
  })

  it('lasts as long as its timeline with the spoken lines', () => {
    const html = build({ narration })
    expect(html).toContain(`data-duration="${timeline(script, narration.spoken).total}"`)
  })
})

describe('the script of a narrated video', () => {
  const voiced = {
    ...script,
    hookSay: 'Your agent works. Only on your laptop?',
    scenes: script.scenes.map((s) => ({ ...s, say: `${s.caption} That is the point.` })),
    closeSay: 'Everything it needs, in one place.',
  }

  it('needs a spoken line for the hook, each scene and the close', () => {
    const missing = { ...voiced, closeSay: undefined }
    expect(scriptSchema(shots, { voice: true }).safeParse(missing).success).toBe(false)
    expect(scriptSchema(shots, { voice: true }).safeParse(voiced).success).toBe(true)
  })

  it('takes a script without spoken lines when the video is not narrated', () => {
    expect(scriptSchema(shots).safeParse(script).success).toBe(true)
  })

  it('refuses a spoken number no screen shows', () => {
    const scenes = voiced.scenes.map((s, i) => (i === 1 ? { ...s, say: 'Live in 5 commands.' } : s))
    expect(scriptSchema(shots, { voice: true }).safeParse({ ...voiced, scenes }).success).toBe(
      false,
    )
  })
})

describe('the end of a video', () => {
  const html = build()
  const t = timeline(script)

  it('fades the close card in over the last screen, so no frame between them is empty', () => {
    expect(html).toContain(
      `tl.fromTo('#close', { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power2.out', immediateRender: false }, ${t.close.start})`,
    )
  })

  it('never fades the close card out, so the call to action is on the last frame', () => {
    expect(html).not.toContain("tl.to('#close")
    expect(html).not.toContain('id="logo"')
  })

  it('starts the close text after its card covers the last screen', () => {
    const at = Math.round((t.close.start + 0.3) * 100) / 100
    expect(html).toContain(
      `tl.from('#close .line', { opacity: 0, y: 30, duration: 0.3, ease: 'power3.out' }, ${at})`,
    )
  })

  it('has the logo, the close line and the site all in by 0.8 s into the card, leaving 3 s still', () => {
    const lastIn = [...html.matchAll(/tl\.from\('#close [^']+'.*, ([\d.]+)\)$/gm)].map((m) =>
      Number(m[1]),
    )
    expect(lastIn.length).toBe(3)
    expect(Math.max(...lastIn) + 0.3).toBeLessThanOrEqual(t.close.start + 0.8)
    expect(t.total - (t.close.start + 0.8)).toBeGreaterThanOrEqual(2.7)
  })
})

describe('the spotlight between two scenes on one screen', () => {
  it('keeps the page dimmed through the move: the next ring comes in as the last one goes', () => {
    const html = build()
    const t = timeline(script)
    // Scenes 1 and 2 frame elements of the same capture (S1).
    const out = Math.round((t.scenes[0]!.end - 0.25) * 10) / 10
    expect(html).toContain(
      `tl.to('#mark-1', { opacity: 0, duration: 0.25, ease: 'power2.in' }, ${out})`,
    )
    expect(html).toContain(
      `tl.fromTo('#mark-2', { opacity: 0 }, { opacity: 1, duration: 0.25, ease: 'power2.out', immediateRender: false }, ${out})`,
    )
  })
})
