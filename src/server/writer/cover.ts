import type { BrandKit } from '../../shared/brand'
import { shapesToSvg, type SymbolPalette } from '../brand/symbols'
import { coverWebp, symbolCoverSvg } from '../images/symbol-cover'
import type { CoverRequest } from './write-article'

/** What a cover may never show when the project's kit bans nothing: the rule from before kits. */
export const DEFAULT_BANNED_IMAGERY = [
  'a robot',
  'a brain',
  'a shield with a lock',
  'circuits',
  'gradients',
  'isometric 3D',
  'generic people',
  'text inside a picture',
] as const

/** The kit's banned imagery, or the default list when the project has no kit or its list is empty. */
export function bannedImagery(kit: BrandKit | null): readonly string[] {
  return kit?.imagery.banned.length ? kit.imagery.banned : DEFAULT_BANNED_IMAGERY
}

/** "a, b or c", the way the writer's rules list things. */
export function listOr(items: readonly string[]): string {
  return items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`
}

/** The colours a kit draws its symbols with: lines in light text, fills in surface and accentFill. */
export function symbolPalette(kit: BrandKit): SymbolPalette {
  const light = kit.colors.light
  return { ink: light.text, paper: light.surface, accent: light.accentFill }
}

/** The cover as SVG: the kit's symbol `name`, drawn with the kit's palette, on `background`. */
export function kitCoverSvg(kit: BrandKit, name: string, background: string): string {
  const symbol = kit.symbols.find((s) => s.name === name)
  if (!symbol) throw new Error(`The brand kit has no cover symbol "${name}"`)
  const palette = symbolPalette(kit)
  return symbolCoverSvg({
    symbolSvg: shapesToSvg(symbol, palette),
    background,
    accent: palette.accent,
    paper: palette.paper,
  })
}

/** What the image model is asked for: the writer's description, its format and what never to show. */
export function coverImagePrompt(description: string, kit: BrandKit | null): string {
  return `${description}. Flat illustration, wide 16:9 composition, no text or letters. Never show ${listOr(bannedImagery(kit))}.`
}

export type CoverImage = { bytes: Uint8Array; mimeType: string }

/**
 * Draws an article's cover. A symbol comes from the project's kit and costs no model call; a
 * described picture goes to `generate`, the image model, with the kit's banned imagery.
 */
export async function drawCover(
  request: CoverRequest,
  kit: BrandKit | null,
  generate: (prompt: string) => Promise<CoverImage>,
): Promise<CoverImage> {
  if ('symbol' in request) {
    if (!kit) {
      throw new Error(
        `The cover symbol "${request.symbol}" was asked for, but the project has no brand kit`,
      )
    }
    const bytes = await coverWebp(kitCoverSvg(kit, request.symbol, request.background))
    return { bytes, mimeType: 'image/webp' }
  }
  return generate(coverImagePrompt(request.prompt, kit))
}
