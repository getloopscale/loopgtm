import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import { brandKitSchema, HEX_COLOR, type BrandKit } from '../../shared/brand'
import type { FetchPage } from '../crawl/crawl'
import type { Database } from '../db'
import { documents, projects } from '../db/schema'
import { runForResult } from '../models/run'
import {
  collectBrandSources,
  type BrandSources,
  type FontFaceSource,
  type LogoCandidate,
} from './sources'
import type { QueuePreview } from './propose'
import { activate, activeKit, createVersion, storeAsset, type BrandVersion } from './store'
import { checkSvg, SVG_MAX_BYTES, UnsafeSvgError } from './svg'

/** The largest font file the server downloads from a site. */
export const FONT_MAX_BYTES = 2 * 1024 * 1024
/** The largest PNG or WebP logo the server downloads. A logo file is rarely over 100 KB. */
export const RASTER_LOGO_MAX_BYTES = 1024 * 1024
/** A licence text is a few kilobytes; anything far larger is not one. */
const LICENCE_MAX_BYTES = 200 * 1024
/** How much of each strategy document goes to the model as context. */
const DOCUMENT_MAX_CHARS = 8_000

/** Raised when a font file is not taken; the message names the file and the reason. */
export class FontRefusedError extends Error {
  constructor(url: string, reason: string) {
    super(`Font ${url} refused: ${reason}`)
    this.name = 'FontRefusedError'
  }
}

/** Raised when a logo candidate is not taken; the message names the file and the reason. */
export class LogoRefusedError extends Error {
  constructor(what: string, reason: string) {
    super(`Logo ${what} refused: ${reason}`)
    this.name = 'LogoRefusedError'
  }
}

/** Raised when the model's draft is refused twice; the message holds the last validation error. */
export class BrandGenerationError extends Error {
  constructor(siteUrl: string, detail: string) {
    super(`The brand kit generated from ${siteUrl} was refused twice: ${detail}`)
    this.name = 'BrandGenerationError'
  }
}

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`
const limitText = (limit: number) => `${limit / (1024 * 1024)} MB`

/** Why a file of `size` bytes is refused under `limit`: its size in bytes and megabytes, and the limit. */
export const tooLargeReason = (size: number, limit: number, more = false) =>
  `it is ${more ? 'more than ' : ''}${size} bytes (${megabytes(size)}); the limit is ${limitText(limit)}`
/** How far past its limit a body is read to report its size; beyond this it is "more than". */
const MEASURE_FACTOR = 16

/**
 * The response body, refused when it is over `limit` bytes. A declared length over the limit is
 * refused before reading; otherwise the body is counted to its end (up to `MEASURE_FACTOR` times
 * the limit) so the refusal names its real size.
 */
async function readCapped(
  res: Response,
  limit: number,
  refuse: (reason: string) => Error,
): Promise<Buffer> {
  const tooLarge = (size: number, more = false) => refuse(tooLargeReason(size, limit, more))
  const declared = Number(res.headers.get('content-length'))
  if (declared > limit) {
    await res.body?.cancel()
    throw tooLarge(declared)
  }
  const reader = res.body?.getReader()
  if (!reader) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit * MEASURE_FACTOR) {
      await reader.cancel()
      throw tooLarge(limit * MEASURE_FACTOR, true)
    }
    if (size <= limit) chunks.push(value)
  }
  if (size > limit) throw tooLarge(size)
  return Buffer.concat(chunks)
}

const SIGNATURES: Record<FontFaceSource['format'], { name: string; bytes: Buffer[] }> = {
  woff2: { name: 'WOFF2', bytes: [Buffer.from('wOF2')] },
  ttf: { name: 'TrueType', bytes: [Buffer.from([0, 1, 0, 0]), Buffer.from('true')] },
  otf: { name: 'OpenType', bytes: [Buffer.from('OTTO')] },
}

/**
 * Downloads one font file of the site: same origin only, at most `FONT_MAX_BYTES`, and only when
 * it starts with the signature of its format. A font on another host is refused without a request.
 */
export async function downloadFont(
  face: FontFaceSource,
  siteUrl: string,
  fetch: FetchPage,
): Promise<{ bytes: Buffer }> {
  const refuse = (reason: string) => new FontRefusedError(face.url, reason)
  if (new URL(face.url).origin !== new URL(siteUrl).origin) {
    throw refuse(`it is on another host than ${new URL(siteUrl).origin}`)
  }
  const res = await fetch(face.url)
  if (!res.ok) throw refuse(`the site answered ${res.status}`)
  const bytes = await readCapped(res, FONT_MAX_BYTES, refuse)
  checkFontSignature(bytes, face.format, refuse)
  return { bytes }
}

/** Throws `refuse(reason)` unless the bytes start with the signature of the declared font format. */
export function checkFontSignature(
  bytes: Buffer,
  format: FontFaceSource['format'],
  refuse: (reason: string) => Error,
): void {
  const signature = SIGNATURES[format]
  if (!signature.bytes.some((s) => bytes.subarray(0, 4).equals(s))) {
    throw refuse(`it does not start with the ${signature.name} signature`)
  }
}

/**
 * Families published on Google Fonts under the SIL Open Font License, so a copy a site serves may
 * be used in images and video. Kept short on purpose: a family is added only after checking its
 * licence on fonts.google.com.
 */
const OFL_FAMILIES = new Set(
  [
    'Inter',
    'Hanken Grotesk',
    'JetBrains Mono',
    'IBM Plex Sans',
    'IBM Plex Mono',
    'Source Sans 3',
    'Source Code Pro',
    'Lato',
    'Montserrat',
    'Poppins',
    'Work Sans',
    'DM Sans',
    'DM Mono',
    'Manrope',
    'Space Grotesk',
    'Space Mono',
    'Nunito',
    'Fira Sans',
    'Fira Code',
    'Geist',
    'Geist Mono',
  ].map((f) => f.toLowerCase()),
)

type Licence = 'OFL-1.1' | 'Apache-2.0'

/**
 * The licence text the site serves beside a font file, if any: `OFL.txt`, `LICENSE.txt` or
 * `<Name>-OFL.txt` in the same folder. A page that answers HTML for any address is not a licence.
 */
async function licenceBeside(
  fontUrl: string,
  fetch: FetchPage,
): Promise<{ licence: Licence; url: string; bytes: Buffer } | null> {
  const folder = new URL('.', fontUrl).href
  const stem = new URL(fontUrl).pathname.split('/').pop()!.split(/[-.]/)[0]
  for (const name of ['OFL.txt', 'LICENSE.txt', `${stem}-OFL.txt`]) {
    const url = new URL(name, folder).href
    const res = await fetch(url)
    if (!res.ok) continue
    // A file this large is not a licence text, so it is passed over rather than failing the run.
    const tooLarge = new Error(`${url} is over ${LICENCE_MAX_BYTES} bytes`)
    const bytes = await readCapped(res, LICENCE_MAX_BYTES, () => tooLarge).catch((error) => {
      if (error === tooLarge) return null
      throw error
    })
    if (!bytes) continue
    const text = bytes.toString('utf8')
    if (text.trimStart().startsWith('<')) continue
    if (text.includes('SIL Open Font License')) return { licence: 'OFL-1.1', url, bytes }
    if (text.includes('Apache License') && text.includes('Version 2.0')) {
      return { licence: 'Apache-2.0', url, bytes }
    }
  }
  return null
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The largest logo file of any type: a raster cap, since an SVG is checked against its own. */
export const LOGO_MAX_BYTES = Math.max(SVG_MAX_BYTES, RASTER_LOGO_MAX_BYTES)

/** A logo's bytes and type: an SVG that passes `checkSvg`, or a PNG or WebP under the size cap. */
export async function downloadLogo(
  candidate: LogoCandidate,
  fetch: FetchPage,
): Promise<{ bytes: Buffer; mimeType: string; fileName: string }> {
  const what = candidate.url ?? `inline svg (${candidate.id})`
  const refuse = (reason: string) => new LogoRefusedError(what, reason)
  if (candidate.svg) return svgLogo(Buffer.from(candidate.svg), refuse)
  const res = await fetch(candidate.url!)
  if (!res.ok) throw refuse(`the site answered ${res.status}`)
  return logoFromBytes(await readCapped(res, LOGO_MAX_BYTES, refuse), refuse)
}

function svgLogo(bytes: Buffer, refuse: (reason: string) => Error) {
  try {
    checkSvg(bytes)
  } catch (error) {
    if (error instanceof UnsafeSvgError) throw refuse(error.message)
    throw error
  }
  return { bytes, mimeType: 'image/svg+xml', fileName: 'logo.svg' }
}

/**
 * A logo's type from its bytes: a PNG or WebP by its signature, or an SVG that passes `checkSvg`.
 * Anything else throws `refuse(reason)`. The caller has already capped the size.
 */
export function logoFromBytes(
  bytes: Buffer,
  refuse: (reason: string) => Error,
): { bytes: Buffer; mimeType: string; fileName: string } {
  if (bytes.subarray(0, 8).equals(PNG) || isWebp(bytes)) {
    const png = bytes.subarray(0, 8).equals(PNG)
    return {
      bytes,
      mimeType: png ? 'image/png' : 'image/webp',
      fileName: png ? 'logo.png' : 'logo.webp',
    }
  }
  const head = bytes.subarray(0, 256).toString('utf8').trimStart()
  if (head.startsWith('<svg') || head.startsWith('<?xml')) return svgLogo(bytes, refuse)
  throw refuse('it is not an SVG, PNG or WebP file')
}

const isWebp = (bytes: Buffer) =>
  bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
  bytes.subarray(8, 12).toString('latin1') === 'WEBP'

const kit = brandKitSchema.shape
const draftFont = z.object({
  family: kit.fonts.shape.sans.shape.family,
  fallback: kit.fonts.shape.sans.shape.fallback,
})

/** What the model answers: the kit without files, which the server downloads itself. */
export const brandDraftSchema = z.object({
  summary: z.string().min(1).max(200),
  colors: kit.colors,
  fonts: z.object({ sans: draftFont, mono: draftFont.optional() }),
  logos: z.object({ onLight: z.string().optional(), onDark: z.string().optional() }),
  coverBackground: z.string().regex(HEX_COLOR, 'Expected a colour written as # and six hex digits'),
  imagery: kit.imagery,
  motion: kit.motion,
})

export type BrandDraft = z.infer<typeof brandDraftSchema>

/** Stands in for asset ids while a draft is checked against the kit schema. */
const PLACEHOLDER_ID = '00000000-0000-4000-8000-000000000000'

function draftKit(draft: BrandDraft, assets: Assets): BrandKit {
  const font = (role: 'sans' | 'mono') => {
    const chosen = draft.fonts[role]
    const files = assets.fonts[role]
    return chosen
      ? {
          family: chosen.family,
          files: files?.files ?? [],
          licence: files?.licence ?? 'unknown',
          fallback: chosen.fallback,
        }
      : undefined
  }
  const mono = font('mono')
  return {
    schemaVersion: 1,
    colors: draft.colors,
    fonts: { sans: font('sans')!, ...(mono ? { mono } : {}) },
    logos: {
      ...(assets.logos.onLight ? { onLight: assets.logos.onLight } : {}),
      ...(assets.logos.onDark ? { onDark: assets.logos.onDark } : {}),
    },
    cover: { background: draft.coverBackground, topicColors: {} },
    symbols: [],
    imagery: draft.imagery,
    motion: draft.motion,
  }
}

export type DraftCheck = { ok: true; draft: BrandDraft } | { ok: false; error: string }

/**
 * Checks the model's draft: its shape, that every colour is one the site writes (the dark palette
 * may be derived only when the site has none), that each logo is a candidate, and every contrast
 * pair of the kit schema.
 */
export function checkDraft(input: unknown, sources: BrandSources): DraftCheck {
  const parsed = brandDraftSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: z.prettifyError(parsed.error) }
  const draft = parsed.data
  const problems: string[] = []
  const site = new Set(sources.colors.map((c) => c.toUpperCase()))
  const fromSite = (path: string, color: string) => {
    if (!site.has(color.toUpperCase()))
      problems.push(`${path} ${color} is not a colour of the site`)
  }
  for (const [role, color] of Object.entries(draft.colors.light))
    fromSite(`colors.light.${role}`, color)
  if (sources.hasDarkPalette) {
    for (const [role, color] of Object.entries(draft.colors.dark))
      fromSite(`colors.dark.${role}`, color)
  }
  fromSite('coverBackground', draft.coverBackground)
  const ids = new Set(sources.logos.map((l) => l.id))
  for (const side of ['onLight', 'onDark'] as const) {
    const id = draft.logos[side]
    if (id !== undefined && !ids.has(id))
      problems.push(`logos.${side} "${id}" is not a logo candidate`)
  }
  const placeholders: Assets = {
    fonts: {},
    logos: {
      onLight: draft.logos.onLight ? PLACEHOLDER_ID : undefined,
      onDark: draft.logos.onDark ? PLACEHOLDER_ID : undefined,
    },
  }
  const asKit = brandKitSchema.safeParse(draftKit(draft, placeholders))
  if (!asKit.success) problems.push(z.prettifyError(asKit.error))
  return problems.length === 0 ? { ok: true, draft } : { ok: false, error: problems.join('\n') }
}

type FontAssets = {
  files: BrandKit['fonts']['sans']['files']
  licence: BrandKit['fonts']['sans']['licence']
}
type Assets = {
  fonts: Partial<Record<'sans' | 'mono', FontAssets>>
  logos: { onLight?: string; onDark?: string }
}

const WEIGHT = /^\d{3}( \d{3})?$/
const MAX_FONT_FILES = 8

/** Downloads and stores the files of one family; each file refused becomes a note. */
async function storeFont(
  db: Database,
  projectId: string,
  family: string,
  sources: BrandSources,
  fetch: FetchPage,
  notes: string[],
): Promise<FontAssets> {
  const faces = sources.fontFaces.filter((f) => f.family.toLowerCase() === family.toLowerCase())
  const files: FontAssets['files'] = []
  const licences: (Licence | null)[] = []
  for (const face of faces.slice(0, MAX_FONT_FILES)) {
    if (!WEIGHT.test(face.weight)) {
      notes.push(`Font ${face.url} skipped: weight "${face.weight}" is not a number`)
      continue
    }
    let bytes: Buffer
    try {
      ;({ bytes } = await downloadFont(face, sources.siteUrl, fetch))
    } catch (error) {
      if (!(error instanceof FontRefusedError)) throw error
      notes.push(error.message)
      continue
    }
    const text = await licenceBeside(face.url, fetch)
    if (text) {
      await storeAsset(db, {
        projectId,
        kind: 'licence-text',
        mimeType: 'text/plain; charset=utf-8',
        fileName: text.url.split('/').pop()!,
        bytes: text.bytes,
        licence: text.licence,
        sourceUrl: text.url,
      })
    }
    licences.push(text?.licence ?? null)
    const asset = await storeAsset(db, {
      projectId,
      kind: 'font',
      mimeType: `font/${face.format}`,
      fileName: face.url.split('/').pop()!.split(/[?#]/)[0]!,
      bytes,
      licence: text?.licence ?? null,
      sourceUrl: face.url,
    })
    files.push({ assetId: asset.id, format: face.format, weight: face.weight, style: face.style })
  }
  const served =
    licences.length > 0 && licences.every((l) => l === licences[0]) ? licences[0] : null
  const licence = OFL_FAMILIES.has(family.toLowerCase()) ? 'OFL-1.1' : (served ?? 'unknown')
  return { files, licence }
}

/** Asks the model for a draft. Tests pass a fake; production runs `modelDraft`. */
export type GenerateDraft = (prompt: { system: string; message: string }) => Promise<unknown>

const SYSTEM = `You turn a website's CSS into a brand kit draft for LoopGTM, which draws covers, figures, slides and videos in the site's brand.

Colour roles, for each of the light and the dark palette:
- background: the page background. text: body text, at least 4.5:1 on background. textMuted: secondary text.
- surface: cards and panels. line: borders and rules.
- accent: links and accented text, at least 4.5:1 on background.
- accentFill: filled buttons and highlights. onAccent: text on accentFill, at least 4.5:1 on it.
- accentMark: large marks such as a logo dot, at least 3:1 on background.

Rules:
- Choose colours from the site's variables, by what their names and selectors say. Every colour you give is one of the site colours listed, copied exactly. Never invent a value.
- coverBackground is a calm site colour that a hand-drawn symbol in text and accentFill reads on.
- fonts.sans is the family the site uses for body text, fonts.mono its code font if it has one. A family is letters, digits and spaces. fallback is a generic CSS stack such as "ui-sans-serif, system-ui, sans-serif".
- logos.onLight and logos.onDark are ids from the logo candidates: one that reads on a light background, one that reads on a dark one. Leave a side out when no candidate fits it. An icon or og:image is a logo only if nothing better exists.
- imagery.banned lists short phrases for what never appears in the brand's pictures, imagery.rules how its pictures look, motion.rules how things move. Take them from the design guide and brand voice; leave a list empty rather than guess.
- summary is one sentence on where the palette and type came from.`

const DARK_RULE = {
  site: 'The site has a dark palette: colors.dark uses only site colours too.',
  derived:
    'The site has no dark palette. Derive colors.dark from the light one: a dark background, light text, and an accent that keeps the contrast minimums. Only colors.dark may hold colours the site does not write.',
}

function prompt(sources: BrandSources, docs: { kind: string; content: string }[]): string {
  const groups = sources.groups
    .slice(0, 60)
    .map(
      (g) =>
        `${g.selector} [${g.scheme}]${g.media ? ` (@media ${g.media})` : ''}: ${Object.entries(
          g.variables,
        )
          .map(([k, v]) => `${k}: ${v}`)
          .join('; ')}`,
    )
    .join('\n')
    .slice(0, 12_000)
  const families = [
    ...new Set(sources.fontFaces.map((f) => `${f.family} (${f.format}, ${f.weight}, ${f.style})`)),
  ]
  const logos = sources.logos.map(
    (l) => `${l.id}: ${l.source}, ${l.url ?? 'inline svg'}, ${l.hint}`,
  )
  return [
    `Site: ${sources.siteUrl}`,
    sources.hasDarkPalette ? DARK_RULE.site : DARK_RULE.derived,
    `## Variables by selector\n${groups || 'none'}`,
    `## Site colours\n${sources.colors.slice(0, 200).join(', ') || 'none'}`,
    `## Font files on the site\n${families.join('\n') || 'none'}`,
    sources.crossOriginFonts.length > 0 &&
      `## Fonts on other hosts (not downloaded)\n${sources.crossOriginFonts.slice(0, 10).join('\n')}`,
    `## Logo candidates\n${logos.join('\n') || 'none'}`,
    ...docs.map(
      (d) => `## Strategy document: ${d.kind}\n${d.content.slice(0, DOCUMENT_MAX_CHARS)}`,
    ),
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** The real `GenerateDraft`: one agent run whose result must match the draft's shape. */
export function modelDraft(projectId: string, signal?: AbortSignal): GenerateDraft {
  return async ({ system, message }) => {
    const run = await runForResult({
      name: 'brand',
      system,
      message,
      schema: brandDraftSchema,
      signal,
      ledger: { agent: 'brand', projectId },
    })
    return run.result
  }
}

export type GenerateResult = {
  version: number
  versionId: string
  state: BrandVersion['state']
  notes: string[]
}

/**
 * Generates a kit from the project's site and stores it as the next version. One model call
 * chooses colours, fonts and logos from what the site serves; a draft the checks refuse is asked
 * for again once with the error, and a second refusal throws `BrandGenerationError`. The server
 * then downloads the fonts and the logo itself. With no active kit the version is activated at
 * once; otherwise it stays `proposed`, built on the active version, and goes to the approval queue.
 */
export async function generateBrand(
  db: Database,
  projectId: string,
  deps: {
    fetch: FetchPage
    generate: GenerateDraft
    author?: string
    /** Called before each model call, so a job can extend its lease. */
    beforeModel?: () => Promise<void>
    /**
     * Queues the previews and the approval card of a proposal, so a kit generated while another
     * is active reaches the owner. Called only for a proposal.
     */
    queuePreview: QueuePreview
  },
): Promise<GenerateResult> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  const sources = await collectBrandSources(project.siteUrl, deps.fetch)
  const docs = await db
    .select({ kind: documents.kind, content: documents.content })
    .from(documents)
    .where(
      and(
        eq(documents.projectId, projectId),
        inArray(documents.kind, ['brand-voice', 'design-guide']),
        eq(documents.state, 'ready'),
      ),
    )
  const message = prompt(sources, docs)

  let check: DraftCheck | undefined
  for (const attempt of [1, 2]) {
    await deps.beforeModel?.()
    const ask =
      attempt === 1 || !check || check.ok
        ? message
        : `${message}\n\n## Your previous draft was refused\nFix every problem below and submit again:\n${check.error}`
    check = checkDraft(await deps.generate({ system: SYSTEM, message: ask }), sources)
    if (check.ok) break
  }
  if (!check || !check.ok)
    throw new BrandGenerationError(project.siteUrl, check?.error ?? 'no draft')
  const draft = check.draft

  const notes: string[] = []
  if (sources.crossOriginFonts.length > 0) {
    notes.push(`${sources.crossOriginFonts.length} font files on other hosts were not downloaded`)
  }
  const assets: Assets = { fonts: {}, logos: {} }
  for (const role of ['sans', 'mono'] as const) {
    const family = draft.fonts[role]?.family
    if (family)
      assets.fonts[role] = await storeFont(db, projectId, family, sources, deps.fetch, notes)
  }
  const stored = new Map<string, string | null>()
  for (const side of ['onLight', 'onDark'] as const) {
    const id = draft.logos[side]
    if (!id) continue
    if (!stored.has(id)) {
      const candidate = sources.logos.find((l) => l.id === id)!
      try {
        const logo = await downloadLogo(candidate, deps.fetch)
        const asset = await storeAsset(db, {
          projectId,
          kind: 'logo',
          ...logo,
          sourceUrl: candidate.url ?? project.siteUrl,
        })
        stored.set(id, asset.id)
      } catch (error) {
        if (!(error instanceof LogoRefusedError)) throw error
        notes.push(error.message)
        stored.set(id, null)
      }
    }
    assets.logos[side] = stored.get(id) ?? undefined
  }

  const kitToStore = brandKitSchema.parse(draftKit(draft, assets))
  const active = await activeKit(db, projectId)
  const version = await createVersion(db, {
    projectId,
    kit: kitToStore,
    origin: 'site',
    author: deps.author ?? 'generate',
    summary: [`Generated from ${project.siteUrl}: ${draft.summary}`, ...notes].join(' · '),
    baseVersionId: active?.id ?? null,
  })
  const final = active ? version : await activate(db, version.id)
  if (active) {
    // The job input caps a rationale at 400 characters, as the tools do.
    const why = `Generated from ${project.siteUrl}: ${draft.summary}`.slice(0, 400)
    await deps.queuePreview(version.id, why)
  }
  return { version: final.number, versionId: final.id, state: final.state, notes }
}

/** Queues one job; production passes the job backend's `enqueue`. */
export type EnqueueBrand = (job: {
  name: 'generate-brand'
  input: { projectId: string }
  idempotencyKey: string
}) => Promise<unknown>

/**
 * After the strategy documents run, queues the generation of a first kit when at least one
 * document was written and the project has no active kit. The idempotency key makes this the
 * project's one automatic generation: the owner can always ask again from the Brand page.
 */
export async function queueBrandAfterDocuments(
  db: Database,
  projectId: string,
  outcomes: { state: string }[],
  enqueue: EnqueueBrand,
): Promise<boolean> {
  if (!outcomes.some((o) => o.state === 'ready')) return false
  if (await activeKit(db, projectId)) return false
  await enqueue({
    name: 'generate-brand',
    input: { projectId },
    idempotencyKey: `first-kit:${projectId}`,
  })
  return true
}
