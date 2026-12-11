import { z } from 'zod'

import { readFile, type GitHubRepo } from '../publishers/github'
import { HEX_COLOR } from '../../shared/brand'

/** Where the site keeps its cover kit: the colours and the symbols a cover may show. */
export const COVER_KIT_PATH = 'content/blog/covers/symbols.json'

/** Where the site keeps the drawing of one symbol of the kit. */
export function symbolPath(name: string) {
  return `content/blog/covers/${name}.svg`
}

const SYMBOL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/** Raised when the site's cover kit, or one of its symbols, is missing or breaks its shape. */
export class CoverKitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CoverKitError'
  }
}

const coverKitSchema = z.object({
  accent: z.string().regex(HEX_COLOR),
  paper: z.string().regex(HEX_COLOR),
  background: z.string().regex(HEX_COLOR),
  symbols: z
    .array(
      z.object({
        name: z.string().regex(SYMBOL_NAME),
        meaning: z.string().min(1),
        alt: z.string().min(5),
      }),
    )
    .min(1)
    .refine((list) => new Set(list.map((s) => s.name)).size === list.length, {
      message: 'Each symbol name may appear only once',
    }),
})

/** The site's cover kit: one accent and one paper colour, a default background and the symbols. */
export type CoverKit = z.infer<typeof coverKitSchema>
export type CoverSymbol = CoverKit['symbols'][number]

/**
 * The cover kit the site keeps in `content/blog/covers/symbols.json`. A site without the file, or
 * no site repository at all, has none, and then covers come from the image model.
 */
export async function siteCoverKit(
  repo: GitHubRepo | { missing: string },
): Promise<CoverKit | null> {
  if ('missing' in repo) return null
  const text = await readFile(repo, COVER_KIT_PATH)
  if (text === null) return null
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new CoverKitError(
      `${repo.owner}/${repo.name} ${COVER_KIT_PATH} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const parsed = coverKitSchema.safeParse(json)
  if (!parsed.success) {
    throw new CoverKitError(
      `${repo.owner}/${repo.name} ${COVER_KIT_PATH} does not have the expected shape: ${z.prettifyError(parsed.error)}`,
    )
  }
  return parsed.data
}

const SVG_DOCUMENT = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg[\s>][\s\S]*<\/svg>\s*$/i

/** The SVG document of one symbol of the site's kit, from `content/blog/covers/<name>.svg`. */
export async function siteSymbolSvg(repo: GitHubRepo, name: string): Promise<string> {
  if (!SYMBOL_NAME.test(name)) {
    throw new CoverKitError(`"${name}" is not a symbol name: lowercase words joined by hyphens`)
  }
  const path = symbolPath(name)
  const text = await readFile(repo, path)
  if (text === null) {
    throw new CoverKitError(
      `${repo.owner}/${repo.name} ${path} does not exist, but ${COVER_KIT_PATH} lists the symbol "${name}"`,
    )
  }
  if (!SVG_DOCUMENT.test(text)) {
    throw new CoverKitError(`${repo.owner}/${repo.name} ${path} is not an <svg> document`)
  }
  return text
}
