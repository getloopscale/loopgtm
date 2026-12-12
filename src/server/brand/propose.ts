import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import {
  brandFontFileSchema,
  brandKitSchema,
  brandHexSchema,
  brandPaletteSchema,
  brandSymbolSchema,
  type BrandKit,
} from '../../shared/brand'
import type { Database } from '../db'
import { brandAssets } from '../db/schema'
import { changeLine, kitChanges } from './diff'
import { activeKit, createVersion, InvalidBrandKitError, type BrandVersion } from './store'

const fontPatch = z
  .object({
    family: z.string().describe('The family name, as the font files declare it.'),
    files: z
      .array(brandFontFileSchema)
      .max(8)
      .describe(
        'Font files already in the project, by asset id. Required when the family changes.',
      ),
    fallback: z.string().max(120).describe('The CSS font list used before the file loads.'),
  })
  .partial()

const lines = (max: number, min: number, len: number) =>
  z.array(z.string().min(min).max(len)).max(max)

/**
 * What a bot may change in the active kit. Every field is optional; a list given replaces the
 * kit's list. Symbols are left out: a new symbol has its own tool, so its seed is the server's.
 */
export const brandPatchSchema = z
  .object({
    colors: z
      .object({
        light: brandPaletteSchema.partial().optional(),
        dark: brandPaletteSchema.partial().optional(),
      })
      .optional(),
    fonts: z.object({ sans: fontPatch.optional(), mono: fontPatch.optional() }).optional(),
    logos: z
      .object({
        onLight: z.uuid().nullable().optional(),
        onDark: z.uuid().nullable().optional(),
      })
      .optional()
      .describe('Logo assets of the project by id; null removes one.'),
    cover: z
      .object({
        background: brandHexSchema.optional(),
        topicColors: z.record(z.string(), brandHexSchema).optional(),
      })
      .optional(),
    imagery: z
      .object({ banned: lines(30, 2, 80).optional(), rules: lines(20, 5, 300).optional() })
      .optional(),
    motion: z.object({ rules: lines(20, 5, 300).optional() }).optional(),
    video: z.object({ mode: z.enum(['light', 'dark']) }).optional(),
  })
  .strict()

export type BrandPatch = z.infer<typeof brandPatchSchema>

/** A proposal that was not made; the message says why, so the bot can fix it and ask again. */
export class BrandProposalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrandProposalError'
  }
}

/** The licences a renderer may draw a font under without asking the owner. */
const DRAWABLE = z.enum(['OFL-1.1', 'Apache-2.0', 'owner-confirmed'])

type AssetRow = { id: string; kind: string; licence: string | null }

async function projectAssets(db: Database, projectId: string, ids: string[]) {
  if (ids.length === 0) return new Map<string, AssetRow>()
  const rows = await db
    .select({ id: brandAssets.id, kind: brandAssets.kind, licence: brandAssets.licence })
    .from(brandAssets)
    .where(and(eq(brandAssets.projectId, projectId), inArray(brandAssets.id, ids)))
  return new Map(rows.map((r) => [r.id, r]))
}

function requireAsset(assets: Map<string, AssetRow>, id: string, kind: 'font' | 'logo') {
  const asset = assets.get(id)
  if (!asset || asset.kind !== kind) {
    throw new BrandProposalError(`asset ${id} is not a ${kind} of this project`)
  }
  return asset
}

/**
 * The licence of a font made of these files: the one licence their assets share when a renderer
 * may draw it, else `unknown`. It follows the files, so the server never takes a bot's word for it.
 */
function filesLicence(
  files: readonly { assetId: string }[],
  assets: Map<string, AssetRow>,
): BrandKit['fonts']['sans']['licence'] {
  const licences = new Set(files.map((f) => requireAsset(assets, f.assetId, 'font').licence))
  const shared = DRAWABLE.safeParse([...licences][0])
  return licences.size === 1 && shared.success ? shared.data : 'unknown'
}

function mergeFont(
  current: BrandKit['fonts']['sans'] | undefined,
  patch: z.infer<typeof fontPatch>,
  role: 'sans' | 'mono',
  assets: Map<string, AssetRow>,
): BrandKit['fonts']['sans'] {
  if (!current && (!patch.family || !patch.files || patch.fallback === undefined)) {
    throw new BrandProposalError(`a new ${role} font needs its family, files and fallback`)
  }
  if (patch.family && patch.family !== current?.family && !patch.files) {
    throw new BrandProposalError(
      `the ${role} family changes to ${patch.family}, so its files must be given too`,
    )
  }
  return {
    family: patch.family ?? current!.family,
    files: patch.files ?? current!.files,
    licence: patch.files ? filesLicence(patch.files, assets) : current!.licence,
    fallback: patch.fallback ?? current!.fallback,
  }
}

/** The active kit with the patch applied. Every asset the patch names must be the project's own. */
export async function applyPatch(
  db: Database,
  projectId: string,
  kit: BrandKit,
  patch: BrandPatch,
): Promise<unknown> {
  const fontIds = [patch.fonts?.sans?.files ?? [], patch.fonts?.mono?.files ?? []]
    .flat()
    .map((f) => f.assetId)
  const logoIds = [patch.logos?.onLight, patch.logos?.onDark].filter(
    (id): id is string => typeof id === 'string',
  )
  const assets = await projectAssets(db, projectId, [...fontIds, ...logoIds])
  for (const id of logoIds) requireAsset(assets, id, 'logo')

  const logos = { ...kit.logos }
  for (const side of ['onLight', 'onDark'] as const) {
    const value = patch.logos?.[side]
    if (value === null) delete logos[side]
    else if (value) logos[side] = value
  }
  const sans = patch.fonts?.sans
    ? mergeFont(kit.fonts.sans, patch.fonts.sans, 'sans', assets)
    : kit.fonts.sans
  const mono = patch.fonts?.mono
    ? mergeFont(kit.fonts.mono, patch.fonts.mono, 'mono', assets)
    : kit.fonts.mono
  return {
    ...kit,
    colors: {
      light: { ...kit.colors.light, ...patch.colors?.light },
      dark: { ...kit.colors.dark, ...patch.colors?.dark },
    },
    fonts: { sans, ...(mono ? { mono } : {}) },
    logos,
    cover: { ...kit.cover, ...patch.cover },
    imagery: { ...kit.imagery, ...patch.imagery },
    motion: { ...kit.motion, ...patch.motion },
    ...(patch.video ? { video: patch.video } : {}),
  }
}

/**
 * Queues the preview renders and the approval card of a proposed version. `coverSymbol` names the
 * symbol its sample cover draws; without it the cover keeps the symbol the base version's cover has.
 */
export type QueuePreview = (
  versionId: string,
  rationale: string | null,
  coverSymbol?: string,
) => Promise<unknown>

async function requireActiveKit(db: Database, projectId: string): Promise<BrandVersion> {
  const active = await activeKit(db, projectId)
  if (!active) {
    throw new BrandProposalError(
      'the project has no brand kit yet; generate one from the site first (start_task brand)',
    )
  }
  return active
}

/** What a model sends to draw a new cover symbol: everything but the seed, which the server picks. */
export const symbolProposalSchema = brandSymbolSchema.omit({ seed: true })

/**
 * Proposes a new cover symbol: the active kit plus the symbol, as a `proposed` version whose sample
 * cover draws the new symbol. The seed is the highest in the kit plus 1, so the symbol never takes
 * the drawing of another. Shapes that break the schema, or a name the kit has, throw
 * `BrandProposalError`.
 */
export async function proposeSymbol(
  db: Database,
  input: { projectId: string; author: string; symbol: unknown },
  queuePreview: QueuePreview,
): Promise<BrandVersion> {
  const proposed = symbolProposalSchema.safeParse(input.symbol)
  if (!proposed.success) throw new BrandProposalError(z.prettifyError(proposed.error))
  const { name, meaning } = proposed.data
  const active = await requireActiveKit(db, input.projectId)
  if (active.kit.symbols.some((s) => s.name === name)) {
    throw new BrandProposalError(`the kit already has a symbol named "${name}"; pick another name`)
  }
  const seed = Math.max(0, ...active.kit.symbols.map((s) => s.seed)) + 1
  const kit = brandKitSchema.safeParse({
    ...active.kit,
    symbols: [...active.kit.symbols, { ...proposed.data, seed }],
  })
  if (!kit.success) {
    throw new BrandProposalError(new InvalidBrandKitError(z.prettifyError(kit.error)).message)
  }
  const version = await createVersion(db, {
    projectId: input.projectId,
    kit: kit.data,
    origin: 'proposal',
    author: input.author,
    summary: `New cover symbol ${name}: ${meaning}`,
    baseVersionId: active.id,
  })
  await queuePreview(version.id, null, name)
  return version
}

/**
 * Builds a proposal from the active kit and a patch: the merged kit is checked like any kit, kept
 * as a `proposed` version built on the active one, and its previews and approval card are queued.
 * Nothing changes for the project until the owner approves the card. A patch that cannot become a
 * valid kit throws `BrandProposalError` with every problem.
 */
export async function proposeBrandChange(
  db: Database,
  input: { projectId: string; author: string; patch: BrandPatch; rationale: string },
  queuePreview: QueuePreview,
): Promise<BrandVersion> {
  const active = await requireActiveKit(db, input.projectId)
  const merged = await applyPatch(db, input.projectId, active.kit, input.patch)
  const parsed = brandKitSchema.safeParse(merged)
  if (!parsed.success) {
    throw new BrandProposalError(new InvalidBrandKitError(z.prettifyError(parsed.error)).message)
  }
  const changes = kitChanges(active.kit, parsed.data)
  if (changes.length === 0) {
    throw new BrandProposalError(`the patch changes nothing in version ${active.number}`)
  }
  const version = await createVersion(db, {
    projectId: input.projectId,
    kit: parsed.data,
    origin: 'proposal',
    author: input.author,
    summary: changes.map(changeLine).join('\n'),
    baseVersionId: active.id,
  })
  await queuePreview(version.id, input.rationale)
  return version
}

/** How many symbols `read_brand` shows with their shapes, as examples of the scale to draw at. */
const EXAMPLE_SYMBOLS = 3

/** The active kit as `read_brand` returns it: every value, and the shapes of a few symbols only. */
export async function readBrand(db: Database, projectId: string): Promise<string> {
  const active = await activeKit(db, projectId)
  if (!active) return 'The project has no brand kit yet. It can be generated with start_task brand.'
  const { symbols, ...rest } = active.kit
  return JSON.stringify({
    version: active.number,
    kit: {
      ...rest,
      symbols: symbols.map((s, i) =>
        i < EXAMPLE_SYMBOLS ? s : { name: s.name, meaning: s.meaning, seed: s.seed },
      ),
    },
  })
}
