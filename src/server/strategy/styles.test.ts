import { describe, expect, it } from 'vitest'

import { collectStyles, summarizeCss } from './styles'

describe('summarizeCss', () => {
  it('lists custom properties, the most used colours and the font families', () => {
    const css = `:root{--ink:#111415;--lime:#C4E34F}
      body{font-family:"Hanken Grotesk",sans-serif;color:#111415}
      a{color:#c4e34f}.x{background:#111415}code{font-family:'JetBrains Mono',monospace}`
    const summary = summarizeCss(css)
    expect(summary).toContain('--ink: #111415')
    expect(summary).toContain('--lime: #C4E34F')
    expect(summary).toMatch(/Colours by use: #111415 \(3\), #c4e34f \(2\)/)
    expect(summary).toContain('"Hanken Grotesk", sans-serif')
    expect(summary).toContain("'JetBrains Mono', monospace")
  })
})

describe('collectStyles', () => {
  it('reads the stylesheets of the home page on the same site, and its inline styles', async () => {
    const pages: Record<string, string> = {
      'https://example.com/':
        '<html><head><link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="https://cdn.other.com/b.css"><style>:root{--x:#000}</style></head></html>',
      'https://example.com/a.css': 'body{color:#fff}',
    }
    const fetch = async (url: string) =>
      pages[url] ? new Response(pages[url]) : new Response('', { status: 404 })
    const styles = await collectStyles('https://example.com/', fetch)
    expect(styles.map((s) => s.url)).toEqual(['https://example.com/a.css', 'https://example.com/'])
    expect(styles[0]!.summary).toContain('#fff')
    expect(styles[1]!.summary).toContain('--x: #000')
  })
})
