/**
 * The sample renders a proposal is judged by, and its approval card. Each version is drawn once:
 * the renders are kept in `brand_versions.previews`, so the "before" side of a proposal is the
 * active version's cached renders and only the "after" side costs anything.
 */
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'

import { BRAND_CHANNEL, type BrandKit } from '../../shared/brand'
import type { Database } from '../db'
import { brandVersions, type BrandPreviews } from '../db/schema'
import { kitStyle } from '../images/brand-style'
import { renderFigure, type FigureDrawing } from '../images/figure'
import { saveImage, storageDir } from '../images/library'
import { addDraft } from '../queue/store'
import { buildComposition, kitVideoBrand, type VideoScript } from '../video/composition'
import { ratioFolder, type Renderer } from '../video/renderer'
import { coverWebp } from '../images/symbol-cover'
import { kitCoverSvg } from '../writer/cover'
import { changeLine, kitChanges } from './diff'
import { BrandVersionError, type BrandVersion } from './store'
import { kitFontBytes } from './style'

/** Draws a still of a sample video in the kit; throws when the render service cannot. */
export type VideoFrame = (
  kit: BrandKit,
  fontBytes: ReadonlyMap<string, Uint8Array>,
) => Promise<Uint8Array>

export type PreviewDeps = {
  videoFrame: VideoFrame
  /** Where the preview images are stored; the image library's folder by default. */
  imagesDir?: string
}

/** The sample figure: a fixed three step flow with the middle step highlighted. */
const SAMPLE_FIGURE: FigureDrawing = {
  kind: 'flow',
  title: 'How a post goes out',
  steps: [
    { label: 'Draft', note: 'An agent writes it' },
    { label: 'Approve', note: 'You read it first', highlight: true },
    { label: 'Publish', note: 'It goes out' },
  ],
}

/** The sample video: its hook is what the frame shows. */
const SAMPLE_SCRIPT: VideoScript = {
  title: 'Brand preview',
  persona: 'The owner',
  brief: 'A still of the hook scene, to judge the colours and the font of the kit.',
  hook: ['Your brand', 'in motion'],
  scenes: [{ shot: 'S1', caption: 'Every frame in your colours' }],
  close: 'See it on your site',
}

/** The hook is fully in by then and its fade out starts later. */
const FRAME_SECONDS = 1.5
const FRAME_RATIO = '1:1'

/**
 * The video frame from the render service: the sample composition is written to a folder of its
 * own under the videos folder, the service draws it, and the folder goes away afterwards.
 */
export function rendererVideoFrame(
  renderer: Pick<Renderer, 'frame'>,
  videosRoot: string,
): VideoFrame {
  return async (kit, fontBytes) => {
    const folder = randomUUID()
    const dir = join(videosRoot, folder)
    const sub = join(dir, ratioFolder(FRAME_RATIO))
    await mkdir(sub, { recursive: true })
    try {
      const brand = kitVideoBrand(kit, fontBytes)
      await writeFile(
        join(sub, 'index.html'),
        buildComposition({
          script: SAMPLE_SCRIPT,
          shots: [],
          ratio: FRAME_RATIO,
          name: 'Brand preview',
          siteHost: 'example.com',
          brand,
        }),
      )
      for (const font of brand.fontFiles) await writeFile(join(sub, font.file), font.bytes)
      const file = await renderer.frame(folder, FRAME_RATIO, FRAME_SECONDS)
      return await readFile(join(dir, file))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}

/**
 * Draws the samples of one version and stores them as images: the cover (only when the kit has a
 * symbol, since a cover without one would need the image model), the figure and the video frame.
 * A video frame that fails leaves its error in place of the image, so the card still goes out.
 */
async function drawPreviews(
  db: Database,
  version: BrandVersion,
  deps: PreviewDeps,
  coverSymbol: string | undefined,
): Promise<BrandPreviews> {
  const kit = version.kit
  const dir = deps.imagesDir ?? storageDir()
  const fontBytes = await kitFontBytes(db, version.projectId, kit, version.number)
  const save = async (bytes: Uint8Array, alt: string) =>
    (await saveImage(db, { projectId: version.projectId, origin: 'generated', bytes, alt }, dir)).id

  const symbol = coverSymbol ?? kit.symbols[0]?.name
  const background = Object.values(kit.cover.topicColors)[0] ?? kit.cover.background
  const cover = symbol
    ? await save(
        await coverWebp(kitCoverSvg(kit, symbol, background)),
        `Sample cover of brand kit version ${version.number}`,
      )
    : null
  const drawn = cover && symbol ? { coverSymbol: symbol } : {}
  const figure = await save(
    await renderFigure(SAMPLE_FIGURE, kitStyle(kit, fontBytes)),
    `Sample diagram of brand kit version ${version.number}`,
  )
  try {
    const frame = await deps.videoFrame(kit, fontBytes)
    const videoFrame = await save(
      frame,
      `Sample video frame of brand kit version ${version.number}`,
    )
    return { cover, ...drawn, figure, videoFrame }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    console.warn(
      JSON.stringify({
        event: 'brand-preview.video-frame-failed',
        projectId: version.projectId,
        version: version.number,
        reason,
      }),
    )
    return { cover, ...drawn, figure, videoFrame: null, videoFrameError: reason }
  }
}

/**
 * A version's samples: the cached ones, or drawn now and kept for the next proposal. The cover
 * draws `coverSymbol`, or the kit's first symbol without it.
 */
export async function versionPreviews(
  db: Database,
  version: BrandVersion,
  deps: PreviewDeps,
  coverSymbol?: string,
): Promise<BrandPreviews> {
  if (version.previews) return version.previews
  const previews = await drawPreviews(db, version, deps, coverSymbol)
  await db.update(brandVersions).set({ previews }).where(eq(brandVersions.id, version.id))
  return previews
}

/** The queue's agent for a version's author: a bot by its handle, the chat, or `brand`. */
function agentOf(author: string) {
  if (author.startsWith('bot:')) return author.slice('bot:'.length)
  return author === 'chat' ? 'chat' : 'brand'
}

const imageUrl = (id: string) => `/api/images/${id}`

function media(previews: BrandPreviews | null, side: 'Before' | 'After') {
  if (!previews) return []
  const samples: [string, string | null][] = [
    ['cover', previews.cover],
    ['diagram', previews.figure],
    ['video frame', previews.videoFrame],
  ]
  return samples.flatMap(([what, id]) =>
    id ? [{ url: imageUrl(id), alt: `${side}: sample ${what}` }] : [],
  )
}

/**
 * The symbol the "after" cover draws: the one asked for (a new symbol shows itself), else the one
 * the "before" cover drew while the kit still has it, so both covers differ only by the kit.
 */
function afterCoverSymbol(
  kit: BrandKit,
  asked: string | undefined,
  before: BrandPreviews | null,
): string | undefined {
  if (asked) {
    if (!kit.symbols.some((s) => s.name === asked)) {
      throw new BrandVersionError(`The kit has no cover symbol "${asked}" to draw`)
    }
    return asked
  }
  const shown = before?.coverSymbol
  return shown && kit.symbols.some((s) => s.name === shown) ? shown : undefined
}

/**
 * Draws the previews of a proposed version and puts it in the approval queue as a `brand` card.
 * A version that is no longer proposed, or that already has its card, gets nothing. Returns the
 * card, and how long the renders took, for the job's log. `coverSymbol` names the symbol the
 * "after" cover draws, for a proposal that adds one.
 */
export async function queueProposalCard(
  db: Database,
  versionId: string,
  rationale: string | null,
  deps: PreviewDeps,
  coverSymbol?: string,
): Promise<{ draftId: string; ms: number } | { skipped: string }> {
  const started = Date.now()
  const [version] = await db.select().from(brandVersions).where(eq(brandVersions.id, versionId))
  if (!version) throw new BrandVersionError(`No brand version ${versionId}`)
  if (version.draftId) return { skipped: `version ${version.number} already has its card` }
  if (version.state !== 'proposed') {
    return { skipped: `version ${version.number} is ${version.state}, not proposed` }
  }
  const [base] = version.baseVersionId
    ? await db.select().from(brandVersions).where(eq(brandVersions.id, version.baseVersionId))
    : []
  const before = base ? await versionPreviews(db, base, deps) : null
  const after = await versionPreviews(
    db,
    version,
    deps,
    afterCoverSymbol(version.kit, coverSymbol, before),
  )
  const changes = base ? kitChanges(base.kit, version.kit) : []
  const card = await addDraft(db, {
    projectId: version.projectId,
    agent: agentOf(version.author),
    channel: BRAND_CHANNEL,
    title: `Brand kit version ${version.number}`,
    body: changes.length ? changes.map(changeLine).join('\n') : version.summary,
    media: [...media(before, 'Before'), ...media(after, 'After')],
    rationale,
    payload: { brandVersionId: version.id, baseVersionId: version.baseVersionId },
  })
  await db.update(brandVersions).set({ draftId: card.id }).where(eq(brandVersions.id, version.id))
  return { draftId: card.id, ms: Date.now() - started }
}

/**
 * The budget of one proposal's renders on the VPS (plan, risk 8). It is a target, not a measured
 * number: the job logs each duration against it so the first real runs can confirm or move it.
 */
export const PREVIEW_BUDGET_MS = 10_000

/** The job's log line: the card filed and how long the renders took, or why nothing was filed. */
export function previewBudgetLine(
  versionId: string,
  outcome: Awaited<ReturnType<typeof queueProposalCard>>,
): string {
  if ('skipped' in outcome) {
    return JSON.stringify({ event: 'brand-preview.skipped', versionId, reason: outcome.skipped })
  }
  return JSON.stringify({
    event: 'brand-preview.card',
    versionId,
    draftId: outcome.draftId,
    ms: outcome.ms,
    overBudget: outcome.ms > PREVIEW_BUDGET_MS,
  })
}
