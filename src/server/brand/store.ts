import { createHash } from 'node:crypto'

import { and, desc, eq, max, sql } from 'drizzle-orm'
import { z } from 'zod'

import { brandKitSchema, type BrandKit, type BrandOrigin } from '../../shared/brand'
import type { Database } from '../db'
import { brandAssets, brandVersions } from '../db/schema'

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

export type BrandVersion = typeof brandVersions.$inferSelect
export type BrandAsset = Omit<typeof brandAssets.$inferSelect, 'bytes'>

/** Raised when a kit breaks the schema or a contrast check; the message lists every problem. */
export class InvalidBrandKitError extends Error {
  constructor(detail: string) {
    super(`The brand kit is not valid: ${detail}`)
    this.name = 'InvalidBrandKitError'
  }
}

/**
 * Raised when a proposal was built on a version that is no longer active. The proposal is marked
 * `stale` and the active version stays as it was.
 */
export class StaleBaseError extends Error {
  constructor(baseNumber: number | null, activeNumber: number) {
    super(
      `Proposal built on ${baseNumber === null ? 'no kit' : `version ${baseNumber}`}, active is version ${activeNumber}; ask again`,
    )
    this.name = 'StaleBaseError'
  }
}

/** Raised when a version does not exist in the project, or is in a state that cannot be activated. */
export class BrandVersionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrandVersionError'
  }
}

/** Raised when a change needs the project's active kit and the project has none yet. */
export class NoActiveKitError extends Error {
  constructor(projectId: string) {
    super(
      `Project ${projectId} has no brand kit yet; generate one first with Generate from site on the Brand page`,
    )
    this.name = 'NoActiveKitError'
  }
}

/** Activation, version numbering and restore take turns per project. */
async function lockBrand(tx: Transaction, projectId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`brand:${projectId}`}))`)
}

function parseKit(kit: unknown): BrandKit {
  const parsed = brandKitSchema.safeParse(kit)
  if (!parsed.success) throw new InvalidBrandKitError(z.prettifyError(parsed.error))
  return parsed.data
}

/** The project's active version, with its kit, or null when the project has no kit yet. */
export async function activeKit(db: Database, projectId: string): Promise<BrandVersion | null> {
  const [row] = await db
    .select()
    .from(brandVersions)
    .where(and(eq(brandVersions.projectId, projectId), eq(brandVersions.state, 'active')))
  return row ?? null
}

/** Every version of the project, newest first. */
export async function listVersions(db: Database, projectId: string): Promise<BrandVersion[]> {
  return db
    .select()
    .from(brandVersions)
    .where(eq(brandVersions.projectId, projectId))
    .orderBy(desc(brandVersions.number))
}

export type NewBrandVersion = {
  projectId: string
  kit: unknown
  origin: BrandOrigin
  author: string
  summary: string
  /** The version active when this one was built; null or absent when none was. */
  baseVersionId?: string | null
  restoredFromId?: string | null
  draftId?: string | null
}

async function insertVersion(tx: Transaction, input: NewBrandVersion): Promise<BrandVersion> {
  const kit = parseKit(input.kit)
  await lockBrand(tx, input.projectId)
  const [last] = await tx
    .select({ number: max(brandVersions.number) })
    .from(brandVersions)
    .where(eq(brandVersions.projectId, input.projectId))
  const [row] = await tx
    .insert(brandVersions)
    .values({
      projectId: input.projectId,
      number: (last?.number ?? 0) + 1,
      kit,
      state: 'proposed',
      origin: input.origin,
      author: input.author,
      summary: input.summary,
      baseVersionId: input.baseVersionId ?? null,
      restoredFromId: input.restoredFromId ?? null,
      draftId: input.draftId ?? null,
    })
    .returning()
  if (!row) throw new Error(`Could not add a brand version to project ${input.projectId}`)
  return row
}

/** Validates the kit and stores it as the project's next version, in the `proposed` state. */
export async function createVersion(db: Database, input: NewBrandVersion): Promise<BrandVersion> {
  return db.transaction((tx) => insertVersion(tx, input))
}

type Activation = { activated: BrandVersion } | { stale: StaleBaseError }

async function activateIn(tx: Transaction, versionId: string, now: Date): Promise<Activation> {
  const [version] = await tx.select().from(brandVersions).where(eq(brandVersions.id, versionId))
  if (!version) throw new BrandVersionError(`No brand version ${versionId}`)
  await lockBrand(tx, version.projectId)
  // Read again under the lock: another activation may have changed it while this one waited.
  const [current] = await tx.select().from(brandVersions).where(eq(brandVersions.id, versionId))
  if (current!.state !== 'proposed') {
    throw new BrandVersionError(
      `Brand version ${current!.number} is ${current!.state}; only a proposed version can be activated`,
    )
  }
  const [active] = await tx
    .select()
    .from(brandVersions)
    .where(and(eq(brandVersions.projectId, version.projectId), eq(brandVersions.state, 'active')))
  if (active && active.id !== current!.baseVersionId) {
    const [base] = current!.baseVersionId
      ? await tx
          .select({ number: brandVersions.number })
          .from(brandVersions)
          .where(eq(brandVersions.id, current!.baseVersionId))
      : []
    await tx.update(brandVersions).set({ state: 'stale' }).where(eq(brandVersions.id, versionId))
    return { stale: new StaleBaseError(base?.number ?? null, active.number) }
  }
  if (active) {
    await tx
      .update(brandVersions)
      .set({ state: 'superseded' })
      .where(eq(brandVersions.id, active.id))
  }
  const [activated] = await tx
    .update(brandVersions)
    .set({ state: 'active', activatedAt: now })
    .where(eq(brandVersions.id, versionId))
    .returning()
  return { activated: activated! }
}

/**
 * Makes a proposed version the project's active kit and supersedes the one before it. When the
 * active version is no longer the one the proposal was built on, the proposal becomes `stale`
 * (that change is kept) and `StaleBaseError` is thrown.
 */
export async function activate(
  db: Database,
  versionId: string,
  now = new Date(),
): Promise<BrandVersion> {
  const result = await db.transaction((tx) => activateIn(tx, versionId, now))
  if ('stale' in result) throw result.stale
  return result.activated
}

/**
 * Copies an old version's kit into the project's next version and activates it at once, because
 * the owner asked for it. The old version is left as it was.
 */
export async function restore(
  db: Database,
  projectId: string,
  versionId: string,
  author: string,
  now = new Date(),
): Promise<BrandVersion> {
  const result = await db.transaction(async (tx) => {
    const [source] = await tx
      .select()
      .from(brandVersions)
      .where(and(eq(brandVersions.id, versionId), eq(brandVersions.projectId, projectId)))
    if (!source)
      throw new BrandVersionError(`No brand version ${versionId} in project ${projectId}`)
    await lockBrand(tx, projectId)
    const [active] = await tx
      .select({ id: brandVersions.id })
      .from(brandVersions)
      .where(and(eq(brandVersions.projectId, projectId), eq(brandVersions.state, 'active')))
    const copy = await insertVersion(tx, {
      projectId,
      kit: source.kit,
      origin: 'restore',
      author,
      summary: `Restored version ${source.number}`,
      baseVersionId: active?.id ?? null,
      restoredFromId: source.id,
    })
    return activateIn(tx, copy.id, now)
  })
  // The lock is held from reading the active version to activating the copy, so it cannot go stale.
  if ('stale' in result) throw result.stale
  return result.activated
}

/**
 * Applies `change` to the active kit, stores the result as the project's next version and
 * activates it at once, because the owner made the change. Throws `NoActiveKitError` when the
 * project has no kit, and `InvalidBrandKitError` when the changed kit breaks the schema.
 */
export async function reviseActive(
  db: Database,
  input: {
    projectId: string
    origin: BrandOrigin
    author: string
    summary: string
    change: (kit: BrandKit) => BrandKit
  },
  now = new Date(),
): Promise<BrandVersion> {
  const result = await db.transaction(async (tx) => {
    await lockBrand(tx, input.projectId)
    const [active] = await tx
      .select()
      .from(brandVersions)
      .where(and(eq(brandVersions.projectId, input.projectId), eq(brandVersions.state, 'active')))
    if (!active) throw new NoActiveKitError(input.projectId)
    const next = await insertVersion(tx, {
      projectId: input.projectId,
      kit: input.change(active.kit),
      origin: input.origin,
      author: input.author,
      summary: input.summary,
      baseVersionId: active.id,
    })
    return activateIn(tx, next.id, now)
  })
  // The lock is held from reading the active version to activating the new one.
  if ('stale' in result) throw result.stale
  return result.activated
}

export type NewBrandAsset = {
  projectId: string
  kind: 'font' | 'logo' | 'licence-text'
  mimeType: string
  fileName: string
  bytes: Buffer
  licence?: string | null
  sourceUrl?: string | null
}

const assetColumns = {
  id: brandAssets.id,
  projectId: brandAssets.projectId,
  kind: brandAssets.kind,
  sha256: brandAssets.sha256,
  mimeType: brandAssets.mimeType,
  fileName: brandAssets.fileName,
  size: brandAssets.size,
  licence: brandAssets.licence,
  sourceUrl: brandAssets.sourceUrl,
  createdAt: brandAssets.createdAt,
}

/**
 * Stores a file once per project, keyed by its SHA-256: the same bytes stored again return the
 * asset that already holds them, with its first name and licence.
 */
export async function storeAsset(db: Database, input: NewBrandAsset): Promise<BrandAsset> {
  const sha256 = createHash('sha256').update(input.bytes).digest('hex')
  const [inserted] = await db
    .insert(brandAssets)
    .values({
      projectId: input.projectId,
      kind: input.kind,
      sha256,
      mimeType: input.mimeType,
      fileName: input.fileName,
      size: input.bytes.length,
      bytes: input.bytes,
      licence: input.licence ?? null,
      sourceUrl: input.sourceUrl ?? null,
    })
    .onConflictDoNothing({ target: [brandAssets.projectId, brandAssets.sha256] })
    .returning(assetColumns)
  if (inserted) return inserted
  const [existing] = await db
    .select(assetColumns)
    .from(brandAssets)
    .where(and(eq(brandAssets.projectId, input.projectId), eq(brandAssets.sha256, sha256)))
  if (!existing) {
    throw new Error(`Brand asset ${sha256} of project ${input.projectId} vanished after a conflict`)
  }
  return existing
}

/** One asset with its bytes, for serving it, or null when there is no asset with this id. */
export async function readAsset(
  db: Database,
  id: string,
): Promise<(BrandAsset & { bytes: Buffer }) | null> {
  const [row] = await db
    .select({ ...assetColumns, bytes: brandAssets.bytes })
    .from(brandAssets)
    .where(eq(brandAssets.id, id))
  return row ?? null
}
