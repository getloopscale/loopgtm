import { readdirSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { checkSvg, SVG_MAX_BYTES, UnsafeSvgError } from './svg'

const LOGOS = new URL('./fixtures/loopscale-logos/', import.meta.url)
const logo = (name: string) => readFileSync(new URL(name, LOGOS))

const svg = (inner: string, attrs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"${attrs}>${inner}</svg>`

/** The reason a refused SVG gives. */
function refusal(text: string | Buffer): string {
  try {
    checkSvg(text)
  } catch (error) {
    expect(error).toBeInstanceOf(UnsafeSvgError)
    return (error as Error).message
  }
  throw new Error('The SVG was accepted')
}

describe('an SVG from a site or an owner', () => {
  it.each(readdirSync(LOGOS).filter((f) => f.endsWith('.svg')))(
    'is accepted as the website draws it: %s',
    (name) => {
      const bytes = logo(name)
      expect(checkSvg(bytes)).toBe(bytes.toString('utf8'))
    },
  )

  it('is refused with a script element, and the reason names it', () => {
    expect(refusal(svg('<script>alert(1)</script>'))).toMatch(/<script>/)
  })

  it('is refused with an event handler attribute, and the reason names it', () => {
    expect(refusal(svg('<rect width="1" height="1" onclick="x()"/>'))).toMatch(/onclick/)
    expect(refusal(svg('', ' onload="x()"'))).toMatch(/onload/)
  })

  it('is refused with a link attribute, plain or xlink', () => {
    expect(refusal(svg('<a href="https://x.test"><rect/></a>'))).toMatch(/<a>|href/)
    expect(refusal(svg('<path d="M0 0" href="#a"/>'))).toMatch(/"href"/)
    expect(
      refusal(
        svg('<path d="M0 0" xlink:href="#a"/>', ' xmlns:xlink="http://www.w3.org/1999/xlink"'),
      ),
    ).toMatch(/xlink:href/)
  })

  it.each(['foreignObject', 'image', 'use'])('is refused with a <%s> element', (element) => {
    expect(refusal(svg(`<${element}/>`))).toContain(`<${element}>`)
  })

  it('is refused with a DOCTYPE or an ENTITY declaration', () => {
    const doc = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]>${svg('<title>&x;</title>')}`
    expect(refusal(doc)).toMatch(/DOCTYPE/)
    expect(refusal(`<!ENTITY x "y">${svg('')}`)).toMatch(/ENTITY/)
  })

  it('is refused with url( in a style, and the reason quotes it', () => {
    const message = refusal(svg('<rect style="fill: url(https://x.test/a.png)"/>'))
    expect(message).toMatch(/style/)
    expect(message).toContain('url(')
  })

  it('is refused with an outside url( in a paint attribute, but keeps a local reference', () => {
    expect(refusal(svg('<rect fill="url(https://x.test/#g)"/>'))).toContain('url(')
    expect(
      checkSvg(
        svg(
          '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect fill="url(#g)"/>',
        ),
      ),
    ).toContain('url(#g)')
  })

  it('is refused over 200 KB, with its size in the reason', () => {
    const big = svg(`<path d="${'M0 0 '.repeat(SVG_MAX_BYTES / 5)}"/>`)
    expect(refusal(big)).toMatch(new RegExp(`${Buffer.byteLength(big)} bytes`))
  })

  it('is refused when the root element is not <svg>', () => {
    expect(refusal('<html><svg/></html>')).toMatch(/<html>/)
  })

  it('is refused with an element or an attribute the allowlist does not hold', () => {
    expect(refusal(svg('<animate attributeName="x"/>'))).toContain('<animate>')
    expect(refusal(svg('<rect data-x="1"/>'))).toContain('data-x')
  })

  it('is refused with a style element, whose CSS could load anything', () => {
    expect(refusal(svg('<style>rect{fill:red}</style>'))).toContain('<style>')
  })

  it('is refused with a javascript: value anywhere', () => {
    expect(refusal(svg('<rect fill="javascript:x"/>'))).toMatch(/javascript:/)
  })
})
