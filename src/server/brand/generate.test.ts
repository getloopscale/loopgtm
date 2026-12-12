import { describe, expect, it } from 'vitest'

import {
  checkDraft,
  downloadFont,
  FONT_MAX_BYTES,
  FontRefusedError,
  type BrandDraft,
} from './generate'
import type { BrandSources, FontFaceSource } from './sources'
import { testKit } from './test-kit'

const SITE = 'https://acme.test/'
const face = (url: string): FontFaceSource => ({
  family: 'Acme Sans',
  url,
  format: 'woff2',
  weight: '400',
  style: 'normal',
})

function recording(body: Buffer | string, headers: Record<string, string> = {}) {
  const fetched: string[] = []
  const fetch = async (url: string) => {
    fetched.push(url)
    return new Response(typeof body === 'string' ? body : new Uint8Array(body), { headers })
  }
  return { fetch, fetched }
}

describe('downloadFont', () => {
  it('refuses a 3 MB font and names its size', async () => {
    const bytes = Buffer.concat([Buffer.from('wOF2'), Buffer.alloc(3 * 1024 * 1024 - 4)])
    const { fetch } = recording(bytes)
    const download = downloadFont(face('https://acme.test/fonts/big.woff2'), SITE, fetch)
    await expect(download).rejects.toBeInstanceOf(FontRefusedError)
    await expect(download).rejects.toThrow(/3145728 bytes \(3.0 MB\); the limit is 2 MB/)
  })

  it('refuses a font whose declared length is over the limit before reading it', async () => {
    const { fetch } = recording(Buffer.from('wOF2'), {
      'content-length': String(FONT_MAX_BYTES + 1),
    })
    await expect(
      downloadFont(face('https://acme.test/fonts/big.woff2'), SITE, fetch),
    ).rejects.toThrow(/2097153 bytes \(2.0 MB\); the limit is 2 MB/)
  })

  it('never fetches a font from another host', async () => {
    const { fetch, fetched } = recording(Buffer.from('wOF2abc'))
    await expect(
      downloadFont(face('https://fonts.cdn.test/remote.woff2'), SITE, fetch),
    ).rejects.toThrow(/another host/)
    expect(fetched).toEqual([])
  })

  it('refuses a file that does not start with the signature of its format', async () => {
    const { fetch } = recording('<!doctype html><html></html>')
    await expect(
      downloadFont(face('https://acme.test/fonts/AcmeSans.woff2'), SITE, fetch),
    ).rejects.toThrow(/WOFF2 signature/)
  })

  it('takes a WOFF2 file of the site under the limit', async () => {
    const { fetch } = recording(Buffer.from('wOF2-acme'))
    const font = await downloadFont(face('https://acme.test/fonts/AcmeSans.woff2'), SITE, fetch)
    expect(font.bytes.toString()).toBe('wOF2-acme')
  })
})

const KIT = testKit()
const draft = (over: Partial<BrandDraft> = {}): BrandDraft => ({
  summary: 'Lime on paper, as the site has it',
  colors: KIT.colors,
  fonts: { sans: { family: 'Hanken Grotesk', fallback: 'sans-serif' } },
  logos: {},
  coverBackground: KIT.colors.light.surface,
  imagery: { banned: ['robots'], rules: [] },
  motion: { rules: [] },
  ...over,
})
const sources = (over: Partial<BrandSources> = {}): BrandSources => ({
  siteUrl: SITE,
  groups: [],
  colors: [...Object.values(KIT.colors.light), ...Object.values(KIT.colors.dark)].map((c) =>
    c.toUpperCase(),
  ),
  hasDarkPalette: true,
  fontFaces: [],
  crossOriginFonts: [],
  logos: [],
  ...over,
})

describe('checkDraft', () => {
  it('accepts a draft whose colours all come from the site', () => {
    expect(checkDraft(draft(), sources())).toEqual({ ok: true, draft: draft() })
  })

  it('refuses a colour the site does not use, naming it', () => {
    const invented = draft({
      colors: { ...KIT.colors, light: { ...KIT.colors.light, line: '#123456' } },
    })
    const check = checkDraft(invented, sources())
    expect(check.ok).toBe(false)
    expect(!check.ok && check.error).toContain(
      'colors.light.line #123456 is not a colour of the site',
    )
  })

  it('lets the model derive the dark palette when the site has none', () => {
    const dark = { ...KIT.colors.dark, surface: '#1A1A1A', line: '#333333' }
    const check = checkDraft(
      draft({ colors: { ...KIT.colors, dark } }),
      sources({ hasDarkPalette: false }),
    )
    expect(check.ok).toBe(true)
  })

  it('refuses a derived dark palette that fails a contrast check', () => {
    const dark = { ...KIT.colors.dark, text: '#222222' }
    const check = checkDraft(
      draft({ colors: { ...KIT.colors, dark } }),
      sources({ hasDarkPalette: false }),
    )
    expect(!check.ok && check.error).toMatch(
      /Dark text #222222 on background #111415 is 1\.\d:1, needs 4\.5:1/,
    )
  })

  it('refuses a logo that is not one of the candidates', () => {
    const check = checkDraft(draft({ logos: { onLight: 'logo-9' } }), sources())
    expect(!check.ok && check.error).toContain('logos.onLight "logo-9" is not a logo candidate')
  })
})
