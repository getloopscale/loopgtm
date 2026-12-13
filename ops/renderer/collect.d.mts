// Types of collect.mjs for the app, which imports it to capture a signed-in app.
type Box = { x: number; y: number; w: number; h: number }
/** How a field is drawn, so typed text can be drawn over it the same way. */
type FieldLook = { background: string; color: string; font: string; fontPx: number; padPx: number }
type Kind = 'text' | 'control' | 'field'

export type FoundPage = {
  text: string
  elements: {
    text: string
    kind?: Kind
    field?: FieldLook
    size?: number
    box: Box
    group?: Box
  }[]
  /** Every line of text the page draws, one box per line. */
  lines?: Box[]
  links: { href: string; text: string }[]
  signIn: boolean
}

export type CollectedShot = {
  ref: string
  file: string
  text: string
  width: number
  height: number
  elements: {
    id: string
    text: string
    kind?: 'control' | 'field'
    field?: FieldLook
    size?: number
    box: Box
    group?: Box
  }[]
  lines?: Box[]
}

export const PHONE: { width: number; height: number; deviceScaleFactor: number }
export const MAX_ELEMENTS: number
export function flattenPage(arg: { max: number }): number
export function collectPage(arg: { max: number; bottom: number }): FoundPage
export function encloses(g: Box, b: Box): boolean
export function scaled(b: Box, k: number): Box
export function toShot(
  found: FoundPage,
  at: { ref: string; file: string; height: number; scale?: number },
): CollectedShot | null
