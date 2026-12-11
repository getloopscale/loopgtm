import { describe, expect, it } from 'vitest'

import { BrandImportError, parseFontFaces, parseTokens } from './import'
import { testKit } from './test-kit'
import { GLOBALS_CSS, TOKENS_CSS } from './test-site'

describe('the palettes read from tokens.css', () => {
  it('map the --ls-* variables of :root and [data-theme="dark"] to the kit roles', () => {
    const tokens = parseTokens(TOKENS_CSS)
    expect(tokens.light).toEqual(testKit().colors.light)
    expect(tokens.dark).toEqual(testKit().colors.dark)
  })

  it('read the sans and mono families with the rest of each stack as the fallback', () => {
    const tokens = parseTokens(TOKENS_CSS)
    expect(tokens.sans).toEqual({
      family: 'Hanken Grotesk',
      fallback: "ui-sans-serif, system-ui, 'Segoe UI', sans-serif",
    })
    expect(tokens.mono).toEqual({
      family: 'JetBrains Mono',
      fallback: "ui-monospace, 'SF Mono', Menlo, monospace",
    })
  })

  it('refuse a palette that lacks a role, naming the variable and the selector', () => {
    const css = TOKENS_CSS.replace('  --ls-line: #2A3032;\n', '')
    expect(() => parseTokens(css)).toThrow(BrandImportError)
    expect(() => parseTokens(css)).toThrow(/--ls-line.*dark/)
  })

  it('refuse a file with no dark palette', () => {
    const css = TOKENS_CSS.slice(0, TOKENS_CSS.indexOf(':root[data-theme'))
    expect(() => parseTokens(css)).toThrow(/data-theme="dark"/)
  })
})

describe('the font files read from @font-face', () => {
  it('give each family its file, weight range and style', () => {
    expect(parseFontFaces(GLOBALS_CSS)).toEqual([
      {
        family: 'Hanken Grotesk',
        url: '/fonts/HankenGrotesk-Variable.woff2',
        weight: '100 900',
        style: 'normal',
      },
      {
        family: 'JetBrains Mono',
        url: '/fonts/JetBrainsMono-Variable.woff2',
        weight: '100 800',
        style: 'normal',
      },
    ])
  })
})
