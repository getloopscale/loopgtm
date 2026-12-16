import { describe, expect, it } from 'vitest'
import type { BrandSymbol } from '../../shared/brand'
import { testKit } from '../brand/test-kit'
import {
  studioBrief,
  studioChecks,
  studioFiles,
  studioResultSchema,
  StudioError,
  type StudioInput,
  type StudioResult,
} from './studio'
import { PLAN } from '../story/story-fixture'

const deploy: BrandSymbol = {
  name: 'deploy',
  meaning: 'shipping, deploys, going online',
  alt: 'A hand-drawn arrow rising out of an open box',
  seed: 7,
  shapes: [{ kind: 'rect', x: 100, y: 220, w: 200, h: 100, fill: 'paper' }],
}

function input(over: Partial<StudioInput> = {}): StudioInput {
  return {
    project: {
      name: 'Acme',
      siteUrl: 'https://www.acme.dev/pricing',
      language: 'en',
      ctaUrl: null,
    },
    topic: null,
    plan: PLAN,
    strategy: 'Persona: a developer with an agent on a laptop.',
    kit: testKit({
      symbols: [deploy],
      imagery: {
        banned: ['robots', 'isometric 3D'],
        rules: ['A cover uses one of the kit symbols.'],
      },
    }),
    fonts: [
      {
        role: 'sans',
        family: 'Hanken Grotesk',
        format: 'woff2',
        weight: '100 900',
        style: 'normal',
        bytes: new Uint8Array([1, 2, 3]),
      },
    ],
    logos: { onLight: { bytes: new TextEncoder().encode('<svg/>'), mimeType: 'image/svg+xml' } },
    ...over,
  }
}

const decode = (b64: string) => Buffer.from(b64, 'base64').toString('utf8')

describe('studioFiles', () => {
  it('draws each kit symbol as an SVG the film can animate', () => {
    const files = studioFiles(input())

    expect(decode(files['symbols/deploy.svg']!)).toMatch(/^<svg [^>]*viewBox="0 0 400 400"/)
  })

  it('names font files by family, weight and style', () => {
    const files = studioFiles(input())

    expect(files['fonts/HankenGrotesk-100-900-normal.woff2']).toBe('AQID')
  })

  it('keeps the logo with the extension of its type', () => {
    const files = studioFiles(input())

    expect(decode(files['logos/on-light.svg']!)).toBe('<svg/>')
  })

  it('lists each symbol with its meaning in brand.json', () => {
    const brand = JSON.parse(decode(studioFiles(input())['brand.json']!))

    expect(brand.symbols).toEqual([{ name: 'deploy', meaning: deploy.meaning, alt: deploy.alt }])
  })

  it('refuses a logo that is not SVG, PNG or WebP', () => {
    const bad = input({ logos: { onDark: { bytes: new Uint8Array([0]), mimeType: 'image/gif' } } })

    expect(() => studioFiles(bad)).toThrow(StudioError)
  })
})

describe('studioBrief', () => {
  const brief = (over: Partial<StudioInput> = {}) => {
    const i = input(over)
    return studioBrief(i, studioFiles(i))
  }

  it('ends on the site address without www, with its path, when the project has no call to action', () => {
    expect(brief()).toContain('the logo, the call to action, and acme.dev/pricing.')
  })

  it('ends on the call to action of the project, such as its waitlist', () => {
    const waitlist = brief({
      project: {
        name: 'Acme',
        siteUrl: 'https://www.acme.dev/',
        language: 'en',
        ctaUrl: 'https://www.acme.dev/#waitlist',
      },
    })

    expect(waitlist).toContain('the logo, the call to action, and acme.dev#waitlist.')
  })

  it('opens on the hook the judge picked, word for word', () => {
    expect(brief()).toContain(
      `Timing: the hook "${PLAN.hook}" and the brand are on screen in the first 3 s`,
    )
  })

  it('gives the studio each agent avatar and asks for it whenever the agent appears', () => {
    const i = input({
      avatars: [{ handle: 'quill', name: 'Quill', role: 'content', svg: '<svg/>' }],
    })
    const files = studioFiles(i)

    expect(files['avatars/quill.svg']).toBe(Buffer.from('<svg/>').toString('base64'))
    expect(studioBrief(i, files)).toContain('Quill (content): .loopgtm-studio/avatars/quill.svg')
  })

  it('asks for the real screens of the site, captured in Chrome, never redrawn', () => {
    expect(brief()).toContain(
      'Real screens are captured, never redrawn. Open https://www.acme.dev/pricing in the installed Google Chrome',
    )
  })

  it('hands the studio the approved screens and forbids redrawing the product', () => {
    const screen = {
      name: 'slack-approval-card',
      caption: 'The Slack card where the owner taps Publish on a post.',
      mimeType: 'image/png',
      width: 1200,
      height: 800,
      bytes: new Uint8Array([1, 2]),
    }
    const i = input({ screens: [screen] })
    const files = studioFiles(i)
    const text = studioBrief(i, files)

    expect(files['screens/slack-approval-card.png']).toBe(Buffer.from([1, 2]).toString('base64'))
    expect(text).toContain(
      '.loopgtm-studio/screens/slack-approval-card.png (1200x800): The Slack card where the owner taps Publish on a post.',
    )
    expect(text).toContain('never redraw, retype, translate or restyle a screen')
  })

  it('writes the text of the screens for the numbers check, and nothing for screens without text', () => {
    const shot = { caption: 'A screen.', mimeType: 'image/png', width: 10, height: 10 }
    const files = studioFiles(
      input({
        screens: [
          { ...shot, name: 'meeting', bytes: new Uint8Array([1]), words: 'Gauge 06:01' },
          { ...shot, name: 'logo', bytes: new Uint8Array([2]) },
        ],
      }),
    )

    expect(Buffer.from(files['screens/words.txt']!, 'base64').toString()).toBe(
      '## meeting\nGauge 06:01',
    )
  })

  it('gives the studio the recorded voice-over and asks it to cut the film to it', () => {
    const i = input({
      voice: [
        { text: PLAN.hook, seconds: 2.4, bytes: new Uint8Array([1]) },
        { text: 'Join the waitlist.', seconds: 1.2, bytes: new Uint8Array([2]) },
      ],
    })
    const files = studioFiles(i)
    const text = studioBrief(i, files)

    expect(files['voice/01.mp3']).toBe(Buffer.from([1]).toString('base64'))
    expect(text).toContain(`.loopgtm-studio/voice/01.mp3 (2.4 s): "${PLAN.hook}"`)
    expect(text).toContain('A beat lasts at least as long as its line plus 0.3 s')
    expect(text).not.toContain('no voice')
  })

  it('keeps a film without a voice-over silent but for its score', () => {
    expect(brief()).toContain('no cinematic risers or booms, no voice.')
  })

  it('asks for a discreet watermark of the logo behind the content', () => {
    expect(brief()).toContain(
      'one logo, once per frame and never tiled or repeated in a row, large, at 3 to 5% opacity',
    )
  })

  it('carries the kit imagery bans', () => {
    expect(brief()).toContain('Never in a picture: robots, isometric 3D.')
  })

  it('points the film at the kit files it was given', () => {
    expect(brief()).toContain('.loopgtm-studio/fonts/HankenGrotesk-100-900-normal.woff2')
  })

  it('asks for on-screen text in the project language', () => {
    const pt = brief({
      project: { name: 'Acme', siteUrl: 'https://acme.dev', language: 'pt-BR', ctaUrl: null },
    })

    expect(pt).toContain('On-screen text in Brazilian Portuguese.')
  })

  it('asks for the on-screen text list the number check reads', () => {
    expect(brief()).toContain('onscreen.json: every text the film shows')
  })

  it('names the topic when the person gave one', () => {
    expect(brief({ topic: 'Deploys from git push' })).toContain(
      'What the film is about: Deploys from git push',
    )
  })
})

describe('studioResultSchema', () => {
  it('refuses an answer without the video bytes', () => {
    const parsed = studioResultSchema.safeParse({ seconds: 25, checks: [] })

    expect(parsed.success).toBe(false)
  })
})

describe('studioChecks', () => {
  it('adds which engine made the film to what the studio measured', () => {
    const result: StudioResult = {
      video: new Uint8Array([0]),
      seconds: 25,
      commit: 'f27a9b3c0de',
      checks: [{ check: 'loudness', status: 'pass', detail: '-14.0 LUFS' }],
      onscreen: [],
      notes: '',
      stills: [],
      elapsed: 1500,
    }

    expect(studioChecks(result).map((c) => c.check)).toEqual(['loudness', 'engine'])
    expect(studioChecks(result)[1]!.detail).toContain('on commit f27a9b3')
  })
})
