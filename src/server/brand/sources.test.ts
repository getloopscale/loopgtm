import { describe, expect, it } from 'vitest'

import { collectBrandSources, parseCssVariables, toHex } from './sources'

/** A small site: tokens on `:root` and `[data-theme=dark]`, its own font, a CDN font and a logo. */
const SITE: Record<string, string> = {
  'https://acme.test/': `<html><head>
    <link rel="stylesheet" href="/app.css">
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    <meta property="og:image" content="https://acme.test/og.png">
    </head><body><header>
      <a href="/"><img src="/brand/acme-logo.svg" alt="Acme"></a>
      <img src="/team.png" alt="Our team">
    </header></body></html>`,
  'https://acme.test/app.css': `
    @font-face { font-family: 'Acme Sans'; src: url('/fonts/AcmeSans.woff2') format('woff2'); font-weight: 100 900; }
    @font-face { font-family: 'Remote'; src: url('https://fonts.cdn.test/remote.woff2') format('woff2'); }
    :root { --bg: #fafafa; --ink: rgb(17, 20, 21); --brand: var(--lime); --lime: #c4e34f; --font-sans: 'Acme Sans', sans-serif; --gap: 4px; }
    [data-theme=dark] { --bg: #111415; --ink: #e7e6e0; }
    @media (prefers-color-scheme: dark) { :root:not([data-theme]) { --bg: #101010; } }
    a { color: hsl(0 0% 100%); }`,
}

function serve() {
  const fetched: string[] = []
  const fetch = async (url: string) => {
    fetched.push(url)
    const body = SITE[url]
    return body === undefined ? new Response('', { status: 404 }) : new Response(body)
  }
  return { fetch, fetched }
}

describe('collectBrandSources', () => {
  it('reads a light palette from :root and a dark one from [data-theme=dark]', async () => {
    const { fetch } = serve()
    const sources = await collectBrandSources('https://acme.test/', fetch)
    const light = sources.groups.find((g) => g.selector === ':root')
    const dark = sources.groups.find((g) => g.selector === '[data-theme=dark]')
    expect(light).toMatchObject({
      scheme: 'light',
      variables: { '--bg': '#FAFAFA', '--ink': '#111415', '--brand': '#C4E34F' },
    })
    expect(dark).toMatchObject({
      scheme: 'dark',
      variables: { '--bg': '#111415', '--ink': '#E7E6E0' },
    })
    expect(sources.hasDarkPalette).toBe(true)
  })

  it('puts variables under prefers-color-scheme: dark in the dark scheme', async () => {
    const { fetch } = serve()
    const sources = await collectBrandSources('https://acme.test/', fetch)
    expect(sources.groups.find((g) => g.media?.includes('prefers-color-scheme'))).toMatchObject({
      scheme: 'dark',
      variables: { '--bg': '#101010' },
    })
  })

  it('keeps a same-origin font face and never fetches one from another host', async () => {
    const { fetch, fetched } = serve()
    const sources = await collectBrandSources('https://acme.test/', fetch)
    expect(sources.fontFaces).toEqual([
      {
        family: 'Acme Sans',
        url: 'https://acme.test/fonts/AcmeSans.woff2',
        format: 'woff2',
        weight: '100 900',
        style: 'normal',
      },
    ])
    expect(sources.crossOriginFonts).toEqual(['https://fonts.cdn.test/remote.woff2'])
    expect(fetched.filter((u) => !u.startsWith('https://acme.test/'))).toEqual([])
  })

  it('offers the header logo, the icon and og:image as logo candidates, not other header images', async () => {
    const { fetch } = serve()
    const sources = await collectBrandSources('https://acme.test/', fetch)
    expect(sources.logos.map((l) => [l.source, l.url])).toEqual([
      ['header', 'https://acme.test/brand/acme-logo.svg'],
      ['icon', 'https://acme.test/favicon.svg'],
      ['og-image', 'https://acme.test/og.png'],
    ])
  })

  it('lists every colour the CSS writes, so a palette can be checked against it', async () => {
    const { fetch } = serve()
    const sources = await collectBrandSources('https://acme.test/', fetch)
    expect(sources.colors).toEqual(expect.arrayContaining(['#FAFAFA', '#C4E34F', '#FFFFFF']))
  })
})

describe('parseCssVariables', () => {
  it('reports a site with only a light palette as having no dark one', () => {
    const groups = parseCssVariables(':root { --bg: #fff; --ink: #000 }')
    expect(groups.every((g) => g.scheme === 'light')).toBe(true)
  })
})

describe('toHex', () => {
  it('reads the colour forms CSS uses and refuses translucent ones', () => {
    expect(toHex('#abc')).toBe('#AABBCC')
    expect(toHex('rgb(255 0 0)')).toBe('#FF0000')
    expect(toHex('hsl(0, 0%, 100%)')).toBe('#FFFFFF')
    expect(toHex('oklch(1 0 0)')).toBe('#FFFFFF')
    expect(toHex('oklch(0% 0 0)')).toBe('#000000')
    expect(toHex('rgba(0, 0, 0, 0.5)')).toBeNull()
    expect(toHex('#00000080')).toBeNull()
    expect(toHex('4px')).toBeNull()
  })
})
