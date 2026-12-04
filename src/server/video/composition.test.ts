import { describe, expect, it } from 'vitest'

import {
  RATIOS,
  buildComposition,
  readableInk,
  scriptSchema,
  timeline,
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

describe('readable text over the background', () => {
  it('keeps an ink colour with enough contrast and replaces one without', () => {
    expect(readableInk('#111415', '#e7e6e0')).toBe('#e7e6e0')
    expect(readableInk('#111415', '#222222')).toBe('#ffffff')
    expect(readableInk('#f4f3ef', '#eeeeee')).toBe('#111111')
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
