// What a capture of a page holds, shared by the render service (public sites, its own Chrome) and
// the app (a signed-in app, in the bots' Chrome). The two functions that run inside the page take
// one argument, so both Puppeteer's and Playwright's evaluate can call them; the rest is plain data
// work, tested without a browser.

/** A phone screen: 432 by 768 CSS pixels at 3x is a 1296 by 2304 image. */
export const PHONE = { width: 432, height: 768, deviceScaleFactor: 3 }
/** The elements of a capture the camera can frame, at most this many. */
export const MAX_ELEMENTS = 60

/**
 * Runs in the page. The page becomes one tall picture the camera scrolls through, so a bar fixed to
 * the screen stays at the top of the page instead of covering every part of it. Returns the height
 * to capture, at most `max` CSS pixels.
 */
export function flattenPage({ max }) {
  for (const el of document.querySelectorAll('body *')) {
    const position = getComputedStyle(el).position
    if (position === 'fixed') el.style.setProperty('position', 'absolute', 'important')
    if (position === 'sticky') el.style.setProperty('position', 'relative', 'important')
  }
  window.scrollTo(0, 0)
  return Math.min(document.documentElement.scrollHeight, max)
}

/**
 * Runs in the page. Every block of text wholly on the captured part of the page, with its box in
 * page pixels and the box of the card it belongs to; a block inside another one is dropped, so the
 * same words are not offered twice. Also the links of the page, with their text, so the app can pick
 * the next pages of a signed-in tour.
 */
export function collectPage({ max, bottom }) {
  const blocks = []
  const FIELD =
    'input:not([type=hidden]):not([type=password]):not([type=checkbox]):not([type=radio]):not([type=submit]):not([type=button]),textarea'
  const CONTROL = 'button,a,[role=button],input[type=submit],input[type=button]'
  // The colour a field is drawn on: its own, or the first one behind it that is not transparent.
  const backgroundOf = (el) => {
    for (let at = el; at; at = at.parentElement) {
      const color = getComputedStyle(at).backgroundColor
      if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') return color
    }
    return 'rgb(255, 255, 255)'
  }
  for (const el of document.querySelectorAll(
    `h1,h2,h3,h4,p,li,button,a,label,blockquote,figcaption,td,th,[role=button],${FIELD}`,
  )) {
    const isField = el.matches(FIELD)
    const text = (
      isField
        ? el.getAttribute('placeholder') ||
          el.getAttribute('aria-label') ||
          el.getAttribute('name') ||
          ''
        : (el.innerText ?? '')
    )
      .replace(/\s+/g, ' ')
      .trim()
    const b = el.getBoundingClientRect()
    const top = b.top + window.scrollY
    const whole =
      top >= 0 && top + b.height <= bottom && b.left >= 0 && b.right <= window.innerWidth
    if (!whole || text.length < 2 || text.length > 220 || b.width < 24 || b.height < 12) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue
    // A field a person cannot use (tiny, out of the tab order, hidden from assistive tech) is a
    // trap for spam bots, not something to type into.
    if (isField && (b.width < 80 || el.tabIndex < 0 || el.closest('[aria-hidden=true]'))) continue
    const kind = isField ? 'field' : el.matches(CONTROL) ? 'control' : 'text'
    const field = isField
      ? {
          background: backgroundOf(el),
          color: style.color,
          font: style.fontFamily,
          fontPx: parseFloat(style.fontSize),
          padPx: parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth),
        }
      : undefined
    const size = parseFloat(style.fontSize)
    blocks.push({
      el,
      text,
      kind,
      field,
      size,
      box: { x: b.left, y: top, w: b.width, h: b.height },
    })
  }
  // The card or section a block belongs to: the nearest ancestor drawn as a box (a background
  // unlike the page's, or a border) that still fits in 70% of a screen.
  const pageBackground = getComputedStyle(document.body).backgroundColor
  const drawnAsBox = (el) => {
    const style = getComputedStyle(el)
    const background = style.backgroundColor
    const filled =
      background !== 'rgba(0, 0, 0, 0)' &&
      background !== 'transparent' &&
      background !== pageBackground
    return filled || parseFloat(style.borderTopWidth) > 0 || parseFloat(style.borderLeftWidth) > 0
  }
  const groupOf = (el) => {
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
      const b = up.getBoundingClientRect()
      if (b.height > window.innerHeight * 0.7) return undefined
      if (drawnAsBox(up)) return { x: b.left, y: b.top + window.scrollY, w: b.width, h: b.height }
    }
    return undefined
  }
  const seen = new Set()
  const kept = blocks.filter((b) => {
    // A field stays even inside a label or a card: it is what a scene types into.
    if (b.kind !== 'field' && blocks.some((o) => o !== b && o.el.contains(b.el))) return false
    if (seen.has(b.text)) return false
    seen.add(b.text)
    return true
  })
  // Every line of text the page draws, one rect per line from a range over each text node, and
  // every small mark painted without text, so the camera can keep its edges off half of either
  // even where no offered element holds them.
  const lines = []
  // Inside the function: it runs in the page, where nothing from this module exists.
  const MAX_LINES = 3000
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node && lines.length < MAX_LINES; node = walker.nextNode()) {
    if (!node.textContent || !node.textContent.trim()) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      const top = r.top + window.scrollY
      if (r.width < 1 || r.height < 1 || top >= bottom) continue
      lines.push({ x: r.left, y: top, w: r.width, h: r.height })
    }
  }
  // A small painted box (a button, a chip, a field, a progress fill, a status dot, an icon) is half
  // shown when an edge crosses it, just as a line is, and its paint reaches past any text in it:
  // render 11 cut a trace row's fill, and render 13 the bottom of a button.
  const MARK_MAX_HEIGHT = 64
  for (const el of document.body.querySelectorAll('*')) {
    if (lines.length >= MAX_LINES) break
    const painted =
      ['IMG', 'SVG', 'svg', 'CANVAS', 'VIDEO'].includes(el.tagName) ||
      drawnAsBox(el) ||
      getComputedStyle(el).boxShadow !== 'none'
    if (!painted) continue
    const r = el.getBoundingClientRect()
    const top = r.top + window.scrollY
    if (r.width < 1 || r.height < 1 || r.height > MARK_MAX_HEIGHT || top >= bottom) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0)
      continue
    lines.push({ x: r.left, y: top, w: r.width, h: r.height })
  }
  const links = [...document.querySelectorAll('a[href]')].map((a) => ({
    href: a.href,
    text: (a.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 80),
  }))
  return {
    text: kept
      .map((b) => b.text)
      .join(' | ')
      .slice(0, 4000),
    elements: kept.slice(0, max).map(({ el, text, kind, field, size, box }) => ({
      text,
      kind,
      field,
      size,
      box,
      group: groupOf(el),
    })),
    lines,
    links,
    signIn: Boolean(document.querySelector('input[type=password]')),
  }
}

/** Whether a group box holds the element with room to spare: a stray border line does not. */
export const encloses = (g, b) =>
  g.x <= b.x + 1 &&
  g.y <= b.y + 1 &&
  g.x + g.w >= b.x + b.w - 1 &&
  g.y + g.h >= b.y + b.h - 1 &&
  g.h > b.h + 8

/** A box in CSS pixels as capture pixels. */
export const scaled = (b, k) => ({ x: b.x * k, y: b.y * k, w: b.w * k, h: b.h * k })

/**
 * The shot the app's composer takes, from what collectPage found: boxes in capture pixels, ids
 * under the shot's ref. Null when the page showed too little text to film.
 */
export function toShot(found, { ref, file, height, scale = PHONE.deviceScaleFactor }) {
  if (found.text.length < 20 || found.elements.length === 0) return null
  return {
    ref,
    file,
    text: found.text,
    width: PHONE.width * scale,
    height: Math.round(height * scale),
    elements: found.elements.map((e, i) => ({
      id: `${ref}.${i + 1}`,
      text: e.text.slice(0, 160),
      box: scaled(e.box, scale),
      ...(e.size ? { size: e.size * scale } : {}),
      ...(e.kind && e.kind !== 'text' ? { kind: e.kind } : {}),
      ...(e.field
        ? { field: { ...e.field, fontPx: e.field.fontPx * scale, padPx: e.field.padPx * scale } }
        : {}),
      ...(e.group && encloses(e.group, e.box) ? { group: scaled(e.group, scale) } : {}),
    })),
    ...(found.lines?.length ? { lines: found.lines.map((l) => scaled(l, scale)) } : {}),
  }
}
