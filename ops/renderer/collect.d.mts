// Types of collect.mjs for the app, which imports it to capture a signed-in app.
type Box = { x: number; y: number; w: number; h: number }

export type FoundPage = {
  text: string
  elements: { text: string; box: Box; group?: Box }[]
  links: { href: string; text: string }[]
  signIn: boolean
}

export type CollectedShot = {
  ref: string
  file: string
  text: string
  width: number
  height: number
  elements: { id: string; text: string; box: Box; group?: Box }[]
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
