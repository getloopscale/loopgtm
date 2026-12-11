import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'

import { z } from 'zod'

import { brandKitSchema, HEX_COLOR, type BrandKit, type BrandPalette } from '../../shared/brand'
import type { Database } from '../db'
import { readFileBytes, type GitHubRepo } from '../publishers/github'
import loopscaleSymbols from './loopscale-symbols.json'
import { activate, activeKit, createVersion, storeAsset } from './store'
import { shapesToSvg } from './symbols'
import { checkSvg, UnsafeSvgError } from './svg'

/** Raised when the site checkout cannot become a kit; the message names the file and the problem. */
export class BrandImportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrandImportError'
  }
}

/** Where the site's files are read from: a checkout on disk or its GitHub repository. */
export type BrandSource = {
  /** Names the source in messages and in the version summary. */
  label: string
  /** The file's bytes, or null when the site has no such file. */
  read(path: string): Promise<Buffer | null>
}

/** A site checkout on disk. Paths stay inside it. */
export function localSource(dir: string): BrandSource {
  return {
    label: dir,
    async read(path) {
      const relative = normalize(path)
      if (relative.startsWith('..')) throw new BrandImportError(`${path} is outside ${dir}`)
      try {
        return await readFile(join(dir, relative))
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null
        throw error
      }
    },
  }
}

/** The base branch of a site's GitHub repository. */
export function githubSource(repo: GitHubRepo): BrandSource {
  return {
    label: `${repo.owner}/${repo.name}@${repo.base}`,
    read: (path) => readFileBytes(repo, path),
  }
}

/** The website's file layout, which the importer reads. */
const FILES = {
  tokens: 'app/tokens.css',
  fontFaces: 'app/globals.css',
  logoOnLight: 'public/brand/loopscale-logo-on-light.svg',
  logoOnDark: 'public/brand/loopscale-logo-on-dark.svg',
  symbols: 'content/blog/covers/symbols.json',
  covers: 'content/blog/covers',
  topics: 'content/blog/topics.json',
} as const

/** Which `--ls-*` variable of tokens.css fills each role of a kit palette. */
const ROLE_VARIABLES: Record<keyof BrandPalette, string> = {
  background: '--ls-bg',
  surface: '--ls-surface',
  line: '--ls-line',
  text: '--ls-text',
  textMuted: '--ls-text-muted',
  accent: '--ls-accent',
  accentFill: '--ls-accent-fill',
  onAccent: '--ls-on-accent',
  accentMark: '--ls-accent-mark',
}

/**
 * The website's rules for pictures and motion. They are prose in its `docs/decisions.md` ("Covers
 * drawn from a kit of symbols", and the notes of 2026-12-04) and its `CLAUDE.md`, so they are
 * copied here rather than parsed.
 */
const IMAGERY_BANNED = [
  'robots',
  'brains',
  'padlocks on shields',
  'circuits',
  'gradients',
  'isometric 3D',
  'generic people',
]
const IMAGERY_RULES = [
  'An image is a mark or it is proof: a cover is one hand-drawn symbol on a flat colour, and images in the text are diagrams, charts and real screens.',
  'The accent is the only colour inside a symbol.',
  'A cover uses one of the kit symbols; never invent a picture.',
]
const MOTION_RULES = [
  'Motion is CSS only and stays still under reduced motion.',
  'Nothing moves on its own: a carousel waits for the reader.',
]

export type FontStack = { family: string; fallback: string }
export type SiteTokens = {
  light: BrandPalette
  dark: BrandPalette
  sans: FontStack | null
  mono: FontStack | null
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The top-level rules of a stylesheet without nesting: each selector with its declarations. */
function rules(css: string) {
  return [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1]!.trim(),
    declarations: new Map(
      m[2]!
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const colon = d.indexOf(':')
          return [d.slice(0, colon).trim(), d.slice(colon + 1).trim()] as const
        }),
    ),
  }))
}

const paletteSchema = brandKitSchema.shape.colors.shape.light

function paletteOf(vars: Map<string, string>, selector: string): BrandPalette {
  const roles = Object.entries(ROLE_VARIABLES).map(([role, variable]) => {
    const value = vars.get(variable)
    if (!value)
      throw new BrandImportError(`${FILES.tokens}: ${variable} is missing from ${selector}`)
    if (!HEX_COLOR.test(value)) {
      throw new BrandImportError(
        `${FILES.tokens}: ${variable} in ${selector} is "${value}", not # and six hex digits`,
      )
    }
    return [role, value]
  })
  return paletteSchema.parse(Object.fromEntries(roles))
}

const unquote = (name: string) => name.trim().replace(/^['"]|['"]$/g, '')

function stackOf(value: string | undefined): FontStack | null {
  if (!value) return null
  const [first, ...rest] = value.split(',').map((s) => s.trim())
  return { family: unquote(first!), fallback: rest.join(', ') }
}

/**
 * Reads the light palette from `:root` and the dark one from `[data-theme="dark"]`, and the font
 * stacks from `--ls-font-sans` and `--ls-font-mono`.
 */
export function parseTokens(css: string): SiteTokens {
  const all = rules(css)
  const light = all.find((r) => r.selector === ':root')
  const dark = all.find((r) => /\[data-theme=["']?dark["']?\]/.test(r.selector))
  if (!light) throw new BrandImportError(`${FILES.tokens} has no :root rule for the light palette`)
  if (!dark) {
    throw new BrandImportError(
      `${FILES.tokens} has no [data-theme="dark"] rule for the dark palette`,
    )
  }
  return {
    light: paletteOf(light.declarations, light.selector),
    dark: paletteOf(dark.declarations, dark.selector),
    sans: stackOf(light.declarations.get('--ls-font-sans')),
    mono: stackOf(light.declarations.get('--ls-font-mono')),
  }
}

export type FontFace = { family: string; url: string; weight: string; style: 'normal' | 'italic' }

/** The `@font-face` rules of a stylesheet that load one file from the site itself. */
export function parseFontFaces(css: string): FontFace[] {
  return rules(css)
    .filter((r) => r.selector.endsWith('@font-face'))
    .map((r) => {
      const family = unquote(r.declarations.get('font-family') ?? '')
      const url = /url\(\s*['"]?([^'")]+)['"]?\s*\)/.exec(r.declarations.get('src') ?? '')?.[1]
      if (!family || !url) {
        throw new BrandImportError(`${FILES.fontFaces}: an @font-face has no family or no url()`)
      }
      return {
        family,
        url,
        weight: r.declarations.get('font-weight') ?? '400',
        style: r.declarations.get('font-style') === 'italic' ? 'italic' : 'normal',
      }
    })
}

async function required(source: BrandSource, path: string): Promise<Buffer> {
  const bytes = await source.read(path)
  if (!bytes) throw new BrandImportError(`${source.label} has no ${path}`)
  return bytes
}

function json<T>(bytes: Buffer, path: string, schema: z.ZodType<T>): T {
  let value: unknown
  try {
    value = JSON.parse(bytes.toString('utf8'))
  } catch (error) {
    throw new BrandImportError(
      `${path} is not JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new BrandImportError(`${path}: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

const symbolsFileSchema = z.object({
  background: z.string().regex(HEX_COLOR),
  symbols: z.array(z.object({ name: z.string() })),
})
const topicsFileSchema = z.object({
  topics: z.array(z.object({ slug: z.string(), color: z.string().regex(HEX_COLOR) })),
})

/** A file the import will store, read and checked before anything is written. */
type PendingAsset = {
  kind: 'font' | 'logo' | 'licence-text'
  path: string
  bytes: Buffer
  mimeType: string
  licence: string | null
}

const WOFF2_SIGNATURE = Buffer.from('wOF2')

/** LoopScale's symbols, ported from the website's drawing script with their numbers in full. */
const PORTED_SYMBOLS = brandKitSchema.shape.symbols.parse(loopscaleSymbols)

type FontPlan = {
  stack: FontStack
  licence: 'OFL-1.1' | 'unknown'
  files: { path: string; weight: string; style: 'normal' | 'italic' }[]
}

async function readFont(
  source: BrandSource,
  stack: FontStack,
  faces: FontFace[],
  pending: PendingAsset[],
): Promise<FontPlan> {
  const mine = faces.filter((f) => f.family === stack.family)
  if (mine.length === 0) {
    throw new BrandImportError(`${FILES.fontFaces} has no @font-face for "${stack.family}"`)
  }
  let licence: FontPlan['licence'] = 'OFL-1.1'
  const files: FontPlan['files'] = []
  for (const face of mine) {
    if (!face.url.startsWith('/') || face.url.startsWith('//') || !face.url.endsWith('.woff2')) {
      throw new BrandImportError(
        `"${stack.family}" loads ${face.url}; only a .woff2 file of the site itself is imported`,
      )
    }
    const path = `public${face.url}`
    const bytes = await required(source, path)
    if (!bytes.subarray(0, 4).equals(WOFF2_SIGNATURE)) {
      throw new BrandImportError(`${path} does not start with the WOFF2 signature`)
    }
    // The website keeps each font's licence beside it: HankenGrotesk-Variable.woff2, HankenGrotesk-OFL.txt.
    const stem = path.slice(0, path.lastIndexOf('/') + 1) + path.split('/').pop()!.split('-')[0]
    const ofl = await source.read(`${stem}-OFL.txt`)
    const isOfl = ofl?.toString('utf8').includes('SIL Open Font License') ?? false
    if (isOfl) {
      pending.push({
        kind: 'licence-text',
        path: `${stem}-OFL.txt`,
        bytes: ofl!,
        mimeType: 'text/plain; charset=utf-8',
        licence: 'OFL-1.1',
      })
    } else {
      licence = 'unknown'
    }
    pending.push({
      kind: 'font',
      path,
      bytes,
      mimeType: 'font/woff2',
      licence: isOfl ? 'OFL-1.1' : null,
    })
    files.push({ path, weight: face.weight, style: face.style })
  }
  return { stack, licence, files }
}

/** Refuses the import unless every ported symbol draws exactly as the site's own file. */
async function checkSymbols(source: BrandSource, kitColors: BrandPalette, siteNames: string[]) {
  const ported = PORTED_SYMBOLS.map((s) => s.name)
  if (siteNames.join() !== ported.join()) {
    throw new BrandImportError(
      `${FILES.symbols} lists ${siteNames.length} symbols (${siteNames.join(', ')}), the port has ${ported.length} (${ported.join(', ')}); the order sets each seed, so both must match`,
    )
  }
  const palette = { ink: kitColors.text, paper: kitColors.surface, accent: kitColors.accentFill }
  const differ: string[] = []
  for (const symbol of PORTED_SYMBOLS) {
    const path = `${FILES.covers}/${symbol.name}.svg`
    const site = (await required(source, path)).toString('utf8')
    if (shapesToSvg(symbol, palette) !== site) {
      differ.push(symbol.name)
    }
  }
  if (differ.length > 0) {
    throw new BrandImportError(
      `The port draws ${differ.length} symbols differently from ${FILES.covers}: ${differ.join(', ')}. Port the site's change into loopscale-symbols.json first.`,
    )
  }
}

/** JSON with sorted keys, so two kits compare equal whatever order Postgres keeps their keys in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export type ImportResult =
  { status: 'created'; version: number } | { status: 'identical'; version: number }

/** Placeholder ids for checking a kit before its assets exist. */
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000'

/**
 * Reads a site checkout laid out as the LoopScale website (`app/tokens.css`, `@font-face` rules in
 * `app/globals.css`, fonts and their OFL texts, the LoopScale logos, the cover symbols and topics)
 * and makes it the project's active kit. Every file is read and checked before anything is stored,
 * so a refused import leaves the database as it was. When the result equals the active kit, nothing
 * is inserted and the active version's number comes back.
 */
export async function importBrand(
  db: Database,
  projectId: string,
  source: BrandSource,
): Promise<ImportResult> {
  const tokens = parseTokens((await required(source, FILES.tokens)).toString('utf8'))
  const faces = parseFontFaces((await required(source, FILES.fontFaces)).toString('utf8'))
  if (!tokens.sans) throw new BrandImportError(`${FILES.tokens} has no --ls-font-sans`)

  const pending: PendingAsset[] = []
  const sans = await readFont(source, tokens.sans, faces, pending)
  const mono = tokens.mono ? await readFont(source, tokens.mono, faces, pending) : null

  for (const path of [FILES.logoOnLight, FILES.logoOnDark]) {
    const bytes = await required(source, path)
    try {
      checkSvg(bytes)
    } catch (error) {
      if (error instanceof UnsafeSvgError) throw new BrandImportError(`${path}: ${error.message}`)
      throw error
    }
    pending.push({ kind: 'logo', path, bytes, mimeType: 'image/svg+xml', licence: null })
  }

  const symbolsFile = json(await required(source, FILES.symbols), FILES.symbols, symbolsFileSchema)
  await checkSymbols(
    source,
    tokens.light,
    symbolsFile.symbols.map((s) => s.name),
  )
  const topics = json(await required(source, FILES.topics), FILES.topics, topicsFileSchema)

  const build = (idOf: (path: string) => string): BrandKit => {
    const font = (plan: FontPlan) => ({
      family: plan.stack.family,
      files: plan.files.map((f) => ({
        assetId: idOf(f.path),
        format: 'woff2' as const,
        weight: f.weight,
        style: f.style,
      })),
      licence: plan.licence,
      fallback: plan.stack.fallback,
    })
    return {
      schemaVersion: 1,
      colors: { light: tokens.light, dark: tokens.dark },
      fonts: { sans: font(sans), ...(mono ? { mono: font(mono) } : {}) },
      logos: { onLight: idOf(FILES.logoOnLight), onDark: idOf(FILES.logoOnDark) },
      cover: {
        background: symbolsFile.background,
        topicColors: Object.fromEntries(topics.topics.map((t) => [t.slug, t.color])),
      },
      symbols: PORTED_SYMBOLS,
      imagery: { banned: IMAGERY_BANNED, rules: IMAGERY_RULES },
      motion: { rules: MOTION_RULES },
    }
  }
  const checked = brandKitSchema.safeParse(build(() => PLACEHOLDER_ID))
  if (!checked.success) {
    throw new BrandImportError(
      `${source.label} does not make a valid kit: ${z.prettifyError(checked.error)}`,
    )
  }

  const ids = new Map<string, string>()
  for (const asset of pending) {
    const stored = await storeAsset(db, {
      projectId,
      kind: asset.kind,
      mimeType: asset.mimeType,
      fileName: asset.path.split('/').pop()!,
      bytes: asset.bytes,
      licence: asset.licence,
      sourceUrl: `${source.label}/${asset.path}`,
    })
    ids.set(asset.path, stored.id)
  }
  const kit = brandKitSchema.parse(build((path) => ids.get(path)!))

  const active = await activeKit(db, projectId)
  if (active && canonical(brandKitSchema.parse(active.kit)) === canonical(kit)) {
    return { status: 'identical', version: active.number }
  }
  const version = await createVersion(db, {
    projectId,
    kit,
    origin: 'import',
    author: 'import',
    summary: `Imported from ${source.label}`,
    baseVersionId: active?.id ?? null,
  })
  await activate(db, version.id)
  return { status: 'created', version: version.number }
}
