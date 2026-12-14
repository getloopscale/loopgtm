/**
 * Where things sit in a short video, as pure geometry: the text bands, the screen card, the spot a
 * framed element lands on, and the camera that puts it there.
 *
 * A capture is one phone screen of the real site or app. The camera moves inside it, and the card's
 * edge does the cropping, so the page carries on past the frame. Every number here is a pixel of the
 * composition (1080 wide for 9:16 and 1:1, 1920 for 16:9) or of the capture image.
 */
import type { Ratio } from './composition'

export type Rect = { x: number; y: number; w: number; h: number }

/** The composition size of each ratio. */
export const FRAME: Record<Ratio, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
}

/**
 * The 9:16 area no feed covers with its own buttons and caption: the union of the TikTok, Reels
 * and Shorts templates (top 15%, bottom 35%, the right column of buttons below the middle).
 * Other ratios are shown inside a post, with the app's interface outside the video.
 */
export const VERTICAL_SAFE: Rect = { x: 120, y: 288, w: 768, h: 960 }
/** Below this line the right column of TikTok buttons starts, so text stops at x 780. */
const VERTICAL_BUTTONS_FROM_Y = 840
const VERTICAL_BUTTONS_X = 780
/** Where the feed's top and bottom bands begin, for what the camera frames. */
export const VERTICAL_BANDS = { top: 288, bottom: 1248 }

export type Layout = {
  /** Where the hook and the captions are set. */
  text: Rect
  /** The screen card: the capture shows through it. */
  card: Rect
  /** Where a framed element lands, inside the card and, in 9:16, inside the safe area. */
  target: Rect
  /** The size of the hook and caption type. */
  hookPx: number
  captionPx: number
}

export const LAYOUTS: Record<Ratio, Layout> = {
  '9:16': {
    text: { x: 120, y: 300, w: 768, h: 250 },
    card: { x: 40, y: 590, w: 1000, h: 1290 },
    // Between the feed's top and bottom bands. It runs under the right column of buttons, unlike
    // the text: holding a framed element to x 780 forced the camera to pull back below the page's
    // own size, and its text dropped to 6 to 7 pt on a phone (render of 2026-12-13).
    target: { x: 70, y: 620, w: 940, h: 600 },
    hookPx: 84,
    captionPx: 54,
  },
  '1:1': {
    text: { x: 90, y: 60, w: 900, h: 230 },
    card: { x: 90, y: 320, w: 900, h: 720 },
    target: { x: 130, y: 360, w: 820, h: 640 },
    hookPx: 76,
    captionPx: 50,
  },
  '16:9': {
    // The card is as wide as a phone page's text column needs to read at 8 pt or more on a
    // laptop: at 806 px it showed the column at 0.66 and the text measured 6.4 pt (render of
    // 2026-12-13).
    text: { x: 1160, y: 200, w: 700, h: 680 },
    card: { x: 60, y: 60, w: 1040, h: 960 },
    target: { x: 80, y: 120, w: 1000, h: 840 },
    hookPx: 88,
    captionPx: 64,
  },
}

/** Whether a rect of a 9:16 frame stays clear of the feed's buttons and caption. */
export function inVerticalSafeArea(r: Rect): boolean {
  const s = VERTICAL_SAFE
  const inside = r.x >= s.x && r.y >= s.y && r.x + r.w <= s.x + s.w && r.y + r.h <= s.y + s.h
  const clearOfButtons = r.y + r.h <= VERTICAL_BUTTONS_FROM_Y || r.x + r.w <= VERTICAL_BUTTONS_X
  return inside && clearOfButtons
}

/** A camera on a capture: the capture point at the card's centre and the scale it is drawn at. */
export type Camera = { cx: number; cy: number; scale: number }

/**
 * The capture is never drawn above its own pixels: it was taken at three device pixels per CSS
 * pixel, so 1.0 already makes body text large, and more would only blur it.
 */
export const MAX_SCALE = 1
/**
 * Nor drawn below this: at 0.7 the body text of a phone page (16 CSS px at 3x) is about 34 px of a
 * 1080 frame, 12 pt on a 390 pt phone, above the 8 pt floor of the legibility check. An element
 * too large for the target at this scale is centred on it and runs past it.
 */
export const MIN_SCALE = 0.7
/** Room left around a framed element, in capture pixels, so no word touches the card's edge. */
export const FRAME_PAD = 36

/** Keeps the capture covering the card, when it is large enough to, by moving the centre. */
function clampToCapture(cam: Camera, card: Rect, image: { width: number; height: number }) {
  const halfW = card.w / 2 / cam.scale
  const halfH = card.h / 2 / cam.scale
  const clamp = (v: number, half: number, size: number) =>
    size >= half * 2 ? Math.min(Math.max(v, half), size - half) : size / 2
  return {
    ...cam,
    cx: clamp(cam.cx, halfW, image.width),
    cy: clamp(cam.cy, halfH, image.height),
  }
}

/** The whole width of the capture across the card, from its top: how a scene opens. */
export function wideCamera(layout: Layout, image: { width: number; height: number }): Camera {
  const scale = Math.min(MAX_SCALE, layout.card.w / image.width)
  return clampToCapture({ cx: image.width / 2, cy: 0, scale }, layout.card, image)
}

/** The span across the page its text runs in, in capture pixels, from the boxes of its blocks. */
export type Column = { x: number; w: number }

/** Room kept on each side of the text column. */
const COLUMN_PAD = 12

/**
 * The camera that lands an element of the capture on the layout's target: as large as the target
 * and MAX_SCALE allow, with FRAME_PAD around it, but never so large that the page's text column
 * runs past the sides of the card (the words beside the element would be cut: "riting an agent"
 * in the second 16:9 render). The centre is then kept on the capture, so an element near the
 * page's top or bottom sits off the target's centre.
 */
export function focusCamera(
  layout: Layout,
  box: Rect,
  image: { width: number; height: number },
  column?: Column,
): Camera {
  const { card, target } = layout
  const fits = Math.min(target.w / (box.w + 2 * FRAME_PAD), target.h / (box.h + 2 * FRAME_PAD))
  const columnCap = column ? card.w / (column.w + 2 * COLUMN_PAD) : Infinity
  // Never narrower than the card either, so no strip of empty card shows beside the page, unless
  // the column needs the room.
  const floor = Math.min(MAX_SCALE, columnCap, Math.max(MIN_SCALE, card.w / image.width))
  const scale = Math.max(floor, Math.min(MAX_SCALE, columnCap, fits))
  // The card's centre shows the capture point (cx, cy); the target's centre must show the box's.
  const dx = target.x + target.w / 2 - (card.x + card.w / 2)
  const dy = target.y + target.h / 2 - (card.y + card.h / 2)
  let cx = box.x + box.w / 2 - dx / scale
  if (column) {
    // Slide sideways only as far as keeps the whole column on the card.
    const half = card.w / 2 / scale
    const low = column.x + column.w + COLUMN_PAD - half
    const high = column.x - COLUMN_PAD + half
    cx = low <= high ? Math.min(Math.max(cx, low), high) : column.x + column.w / 2
  }
  const cam = { cx, cy: box.y + box.h / 2 - dy / scale, scale }
  // The card never shows past the capture (a grey band over the header was the first render's
  // defect).
  return clampToCapture(cam, card, image)
}

/** The column of a capture's text: from the leftmost block to the rightmost. */
export function textColumn(boxes: Rect[]): Column | undefined {
  if (boxes.length === 0) return undefined
  const left = Math.min(...boxes.map((b) => b.x))
  const right = Math.max(...boxes.map((b) => b.x + b.w))
  return { x: left, w: right - left }
}

/** The part of the capture a camera shows through the card, in capture pixels. */
export function viewport(layout: Layout, cam: Camera): Rect {
  const { card } = layout
  return {
    x: cam.cx - card.w / 2 / cam.scale,
    y: cam.cy - card.h / 2 / cam.scale,
    w: card.w / cam.scale,
    h: card.h / cam.scale,
  }
}

/** Where a rect of the capture is drawn on the frame under a camera. */
export function toFrame(layout: Layout, cam: Camera, r: Rect): Rect {
  const { card } = layout
  return {
    x: card.x + card.w / 2 + (r.x - cam.cx) * cam.scale,
    y: card.y + card.h / 2 + (r.y - cam.cy) * cam.scale,
    w: r.w * cam.scale,
    h: r.h * cam.scale,
  }
}

/** Whether `inner` lies inside `outer`, to a pixel. */
export function contains(outer: Rect, inner: Rect): boolean {
  const e = 1
  return (
    inner.x >= outer.x - e &&
    inner.y >= outer.y - e &&
    inner.x + inner.w <= outer.x + outer.w + e &&
    inner.y + inner.h <= outer.y + outer.h + e
  )
}

/**
 * How close, in capture pixels, an edge of the screen may come to a box: drawn text runs a few
 * pixels past the box the page measures for it (descenders, line height), and an edge 1 px from
 * the box cut "Refunded $49.00" in the eleventh render.
 */
const EDGE_CLEARANCE = 8
/**
 * The room an edge of the screen keeps from a box when the page leaves space for it, in capture
 * pixels (about 20 in the final frame): at 8 a button sat flush with the card's top in render 16.
 */
const EDGE_MARGIN = 24

/** How many blocks the screen's top or bottom edge runs through, or comes within `clearance` of. */
function edgeCuts(view: Rect, blocks: Rect[], clearance: number) {
  const inside = (y: number, b: Rect) => y > b.y - clearance && y < b.y + b.h + clearance
  return blocks.filter((b) => inside(view.y, b) || inside(view.y + view.h, b)).length
}

/**
 * The camera nearest `cam`, up and down by at most a tenth of the screen, whose top and bottom
 * edges fall between text blocks, so the screen never shows half a line (the third render cut
 * "One email at launch" at the card's bottom). Edges keep EDGE_MARGIN from every block where the
 * page leaves room, and EDGE_CLEARANCE where it does not. The framed element stays whole; when no
 * position clears every block, the one that cuts the fewest wins, nearest first.
 */
export function snapToGaps(
  layout: Layout,
  cam: Camera,
  framed: Rect,
  blocks: Rect[],
  image: { width: number; height: number },
): Camera {
  const roomy = nearestClear(layout, cam, framed, blocks, image, EDGE_MARGIN)
  if (edgeCuts(viewport(layout, roomy), blocks, EDGE_MARGIN) === 0) return roomy
  return nearestClear(layout, cam, framed, blocks, image, EDGE_CLEARANCE)
}

/** The camera nearest `cam` whose edges cut, or come within `clearance` of, the fewest blocks. */
function nearestClear(
  layout: Layout,
  cam: Camera,
  framed: Rect,
  blocks: Rect[],
  image: { width: number; height: number },
  clearance: number,
): Camera {
  const reach = 0.1 * viewport(layout, cam).h
  let best = cam
  let fewest = edgeCuts(viewport(layout, cam), blocks, clearance)
  for (let d = 2; fewest > 0 && d <= reach; d += 2) {
    for (const sign of [1, -1]) {
      const moved = clampToCapture({ ...cam, cy: cam.cy + sign * d }, layout.card, image)
      const view = viewport(layout, moved)
      if (!contains(view, framed)) continue
      const n = edgeCuts(view, blocks, clearance)
      if (n < fewest) {
        best = moved
        fewest = n
        if (n === 0) break
      }
    }
  }
  return best
}

/** A move in has to enlarge the element by at least this much, or it reads as a wobble. */
const PUNCH_MIN_GAIN = 1.08

/**
 * The camera a scene moves in to once it has landed on an element alone in its row: as close as
 * MAX_SCALE and FRAME_PAD allow, its edges between lines, and backed off until no line the screen
 * shows runs past its sides (the words beside a zoom would be cut). Undefined when no such camera
 * enlarges the element enough over `from`.
 */
export function punchCamera(
  layout: Layout,
  from: Camera,
  framed: Rect,
  lines: Rect[],
  image: { width: number; height: number },
): Camera | undefined {
  const { card } = layout
  const top = Math.min(
    MAX_SCALE,
    card.w / (framed.w + 2 * FRAME_PAD),
    card.h / (framed.h + 2 * FRAME_PAD),
  )
  const bottom = from.scale * PUNCH_MIN_GAIN
  for (let scale = top; scale >= bottom; scale -= 0.01) {
    const centred = clampToCapture(
      { cx: framed.x + framed.w / 2, cy: framed.y + framed.h / 2, scale },
      card,
      image,
    )
    const cam = snapToGaps(layout, centred, framed, lines, image)
    const view = viewport(layout, cam)
    if (!contains(view, framed)) continue
    const sideCut = lines.some(
      (l) =>
        l.y < view.y + view.h &&
        l.y + l.h > view.y &&
        (l.x < view.x - 1 || l.x + l.w > view.x + view.w + 1),
    )
    if (!sideCut) return cam
  }
  return undefined
}

/**
 * The boxes an edge of the screen runs through: an edge crossing one shows half of it. With
 * `clearance`, an edge that only comes close counts as well.
 */
function cutAt(view: Rect, boxes: Rect[], clearance = 0) {
  const inside = (y: number, b: Rect) => y > b.y - clearance && y < b.y + b.h + clearance
  return new Set(boxes.filter((b) => inside(view.y, b) || inside(view.y + view.h, b)))
}

/**
 * The camera a still scene drifts to while its caption reads: the same scale, between `least` and
 * `most` frame pixels further down the page (or up, when the element would leave the screen),
 * with the element whole, and cutting no line or element (a nav bar, a button) that the landing
 * showed whole. Undefined when no such camera moves at least `least`.
 */
export function driftCamera(
  layout: Layout,
  from: Camera,
  framed: Rect,
  boxes: Rect[],
  image: { width: number; height: number },
  reach: { most: number; least: number },
): Camera | undefined {
  const view = viewport(layout, from)
  const landed = cutAt(view, boxes)
  const most = reach.most / from.scale
  const least = reach.least / from.scale
  // Down moves the view down the page; it may go until the element's top meets the pad.
  const down = Math.min(most, framed.y - FRAME_PAD - view.y)
  const up = Math.min(most, view.y + view.h - FRAME_PAD - (framed.y + framed.h))
  for (const [room, sign] of [
    [down, 1],
    [up, -1],
  ] as const) {
    for (let d = room; d >= least; d -= 2) {
      const moved = clampToCapture({ ...from, cy: from.cy + sign * d }, layout.card, image)
      const there = viewport(layout, moved)
      if (Math.abs(moved.cy - from.cy) < least || !contains(there, framed)) continue
      // Only what the landing really cut may be cut at the end; coming close counts as a cut there.
      if ([...cutAt(there, boxes, EDGE_CLEARANCE)].every((b) => landed.has(b))) return moved
    }
  }
  return undefined
}
