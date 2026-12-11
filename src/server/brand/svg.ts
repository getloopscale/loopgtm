import { load } from 'cheerio'

/** The largest SVG a kit takes. A logo is a few kilobytes; the website's six are under 7 KB each. */
export const SVG_MAX_BYTES = 200 * 1024

/** Raised when an SVG holds anything outside the allowlist. The message names what was found. */
export class UnsafeSvgError extends Error {
  constructor(reason: string) {
    super(`SVG refused: ${reason}`)
    this.name = 'UnsafeSvgError'
  }
}

/**
 * Elements that only draw. Absent on purpose: `script`, `foreignObject`, `image`, `use`, `a`,
 * `style`, the animation elements and `filter`, each of which can run code, load something from
 * elsewhere or carry CSS the checks below do not read.
 */
const ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'title',
  'desc',
  'path',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'rect',
  'text',
  'tspan',
  'clipPath',
  'mask',
  'linearGradient',
  'radialGradient',
  'stop',
])

/** Geometry, paint and accessibility attributes. No `href`, no `on*`, no `data-*`. */
const ATTRIBUTES = new Set([
  'xmlns',
  'xmlns:xlink',
  'version',
  'id',
  'class',
  'viewBox',
  'preserveAspectRatio',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'dx',
  'dy',
  'd',
  'points',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'clip-rule',
  'clip-path',
  'clipPathUnits',
  'mask',
  'maskUnits',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'color',
  'display',
  'visibility',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'xml:space',
  'style',
  'role',
  'aria-label',
  'aria-hidden',
  'focusable',
])

/** A `url(...)` that points inside the document, as a gradient or a clip path is referred to. */
const LOCAL_URL = /^url\(\s*#[A-Za-z][\w.-]*\s*\)$/

function checkValue(element: string, name: string, value: string) {
  if (/javascript:/i.test(value)) {
    throw new UnsafeSvgError(`<${element}> attribute "${name}" holds "javascript:"`)
  }
  if (name === 'style') {
    if (/url\(|@import|expression\(/i.test(value)) {
      throw new UnsafeSvgError(
        `<${element}> style "${value.slice(0, 80)}" holds url(, @import or expression(`,
      )
    }
    return
  }
  if (/url\(/i.test(value) && !LOCAL_URL.test(value.trim())) {
    throw new UnsafeSvgError(
      `<${element}> attribute "${name}" holds "${value.slice(0, 80)}"; only url(#id) is allowed`,
    )
  }
}

/**
 * Checks an SVG from a site or an owner against an allowlist of elements and attributes, and
 * answers its text unchanged when it passes. Anything else is refused with the reason, never
 * stripped: a logo that needed cleaning is not the logo its owner drew, so the owner decides.
 */
export function checkSvg(input: string | Buffer): string {
  const size = typeof input === 'string' ? Buffer.byteLength(input) : input.length
  if (size > SVG_MAX_BYTES) {
    throw new UnsafeSvgError(`it is ${size} bytes, over the limit of ${SVG_MAX_BYTES}`)
  }
  const text = typeof input === 'string' ? input : input.toString('utf8')
  for (const declaration of ['DOCTYPE', 'ENTITY']) {
    if (new RegExp(`<!${declaration}`, 'i').test(text)) {
      throw new UnsafeSvgError(`it holds a <!${declaration}> declaration`)
    }
  }

  const $ = load(text, { xml: true })
  const roots = $.root().children()
  if (roots.length !== 1 || roots.get(0)?.tagName !== 'svg') {
    const names = roots
      .toArray()
      .map((el) => `<${el.tagName}>`)
      .join(', ')
    throw new UnsafeSvgError(`its root must be one <svg> element, found ${names || 'none'}`)
  }
  for (const el of $('*').toArray()) {
    // `*` matches only elements; the guard tells the type checker so.
    if (!('attribs' in el)) continue
    const element = el.tagName
    if (!ELEMENTS.has(element)) {
      throw new UnsafeSvgError(`element <${element}> is not allowed`)
    }
    for (const [name, value] of Object.entries(el.attribs)) {
      if (/^on/i.test(name)) {
        throw new UnsafeSvgError(`<${element}> has the event handler attribute "${name}"`)
      }
      if (/(^|:)href$/i.test(name)) {
        throw new UnsafeSvgError(`<${element}> has the link attribute "${name}"`)
      }
      if (!ATTRIBUTES.has(name)) {
        throw new UnsafeSvgError(`<${element}> attribute "${name}" is not allowed`)
      }
      checkValue(element, name, value)
    }
  }
  return text
}

/**
 * The policy an SVG from a kit is served with: it may draw and style itself, and load or run
 * nothing. The page shows kit SVGs only through `<img>`, which runs nothing either; this covers
 * someone opening the address on its own.
 */
export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'"

/** The headers of every kit SVG the server answers. */
export const SVG_HEADERS = {
  'content-type': 'image/svg+xml',
  'content-security-policy': SVG_CSP,
  'x-content-type-options': 'nosniff',
} as const
