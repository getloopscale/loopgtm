import { describe, expect, it } from 'vitest'

import type { GitHubRepo } from '../publishers/github'
import { CoverKitError, siteCoverKit, siteSymbolSvg } from './cover-kit'

/** A site repository holding `files` by path; any other path is missing. */
function siteWith(files: Record<string, string>): GitHubRepo {
  const fetch: typeof globalThis.fetch = (async (url: string) => {
    const path = decodeURIComponent(new URL(url).pathname).replace('/repos/o/r/contents/', '')
    const file = files[path]
    if (file !== undefined) {
      return new Response(JSON.stringify({ content: Buffer.from(file).toString('base64') }), {
        status: 200,
      })
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
  }) as typeof globalThis.fetch
  return { owner: 'o', name: 'r', base: 'main', token: 't', fetch }
}

const KIT_PATH = 'content/blog/covers/symbols.json'
const kit = {
  accent: '#C4E34F',
  paper: '#FBFAF7',
  background: '#E4E1D8',
  symbols: [
    {
      name: 'deploy',
      meaning: 'shipping, deploys, going online',
      alt: 'A hand-drawn arrow rising out of an open box',
    },
  ],
}

describe('siteCoverKit', () => {
  it('returns null when the site keeps no cover kit', async () => {
    expect(await siteCoverKit(siteWith({}))).toBeNull()
  })

  it('returns null when no site repository is configured', async () => {
    expect(await siteCoverKit({ missing: 'Set GITHUB_TOKEN' })).toBeNull()
  })

  it('returns the colours and symbols the site lists', async () => {
    expect(await siteCoverKit(siteWith({ [KIT_PATH]: JSON.stringify(kit) }))).toEqual(kit)
  })

  it('refuses a kit that is not JSON, naming the repository and the file', async () => {
    const error = await siteCoverKit(siteWith({ [KIT_PATH]: '{ accent: ' })).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(CoverKitError)
    expect(String(error)).toContain(`o/r ${KIT_PATH}`)
  })

  it('refuses a symbol whose name is not lowercase words joined by hyphens', async () => {
    const broken = { ...kit, symbols: [{ ...kit.symbols[0], name: 'Deploy Box' }] }
    const error = await siteCoverKit(siteWith({ [KIT_PATH]: JSON.stringify(broken) })).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(CoverKitError)
    expect(String(error)).toContain(`o/r ${KIT_PATH}`)
  })

  it('refuses a colour that is not a six digit hex value', async () => {
    const broken = { ...kit, accent: 'lime' }
    const error = await siteCoverKit(siteWith({ [KIT_PATH]: JSON.stringify(broken) })).catch(
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(CoverKitError)
  })
})

describe('siteSymbolSvg', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400"><path d="M0 0" fill="#C4E34F"/></svg>'

  it('returns the SVG the site keeps for a symbol', async () => {
    expect(await siteSymbolSvg(siteWith({ 'content/blog/covers/deploy.svg': svg }), 'deploy')).toBe(
      svg,
    )
  })

  it('refuses a symbol whose file is missing, naming the file', async () => {
    const error = await siteSymbolSvg(siteWith({}), 'deploy').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CoverKitError)
    expect(String(error)).toContain('o/r content/blog/covers/deploy.svg')
  })

  it('refuses a symbol file that is not an SVG document', async () => {
    const error = await siteSymbolSvg(
      siteWith({ 'content/blog/covers/deploy.svg': '<html></html>' }),
      'deploy',
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(CoverKitError)
  })
})
