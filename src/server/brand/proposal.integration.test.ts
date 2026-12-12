import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { brandKitSchema, type BrandKit } from '../../shared/brand'
import { publishedByWeek } from '../analytics/published'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { calendarItems, decideDraft, publishDraft } from '../queue/store'
import { RendererError } from '../video/renderer'
import loopscaleSymbols from './loopscale-symbols.json'
import { queueProposalCard, type VideoFrame } from './previews'
import { brandProposalViews } from './queue-view'
import { brandPublisher } from './publisher'
import { activate, activeKit, createVersion, storeAsset } from './store'
import { testKit } from './test-kit'
import { fakeWoff2 } from './test-site'
import { brandBotTools, brandChatTools } from './tools'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

const KIT: BrandKit = brandKitSchema.parse({ ...testKit(), symbols: [loopscaleSymbols[0]] })
const PNG = await sharp({
  create: { width: 12, height: 12, channels: 3, background: '#111415' },
})
  .png()
  .toBuffer()
const DOWN = 'The render service at http://renderer:8090 is unreachable (fetch failed)'

describe.skipIf(!url)('a bot proposing a brand kit change', () => {
  let pool: pg.Pool
  let db: Database
  let imagesDir: string
  const projectIds: string[] = []
  const queued: { versionId: string; rationale: string | null }[] = []
  const queuePreview = async (versionId: string, rationale: string | null) => {
    queued.push({ versionId, rationale })
  }
  const enqueued: { draftId: string; version: number; at: Date }[] = []
  const enqueue = (draftId: string, version: number, at: Date) => {
    enqueued.push({ draftId, version, at })
  }
  const frameOk: VideoFrame = vi.fn(async () => new Uint8Array(PNG))
  const frameDown: VideoFrame = async () => {
    throw new RendererError(DOWN)
  }
  const publish = () =>
    brandPublisher(
      () => db,
      () => 'https://gtm.test',
    )

  /** A project whose kit version 1 is active. */
  async function newProject() {
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'brand proposals', siteUrl: `https://brand-${crypto.randomUUID()}.test/` })
      .returning()
    projectIds.push(project!.id)
    const first = await createVersion(db, {
      projectId: project!.id,
      kit: KIT,
      origin: 'import',
      author: 'import',
      summary: 'Imported',
    })
    await activate(db, first.id)
    return { projectId: project!.id, first }
  }

  const pixel = (projectId: string) =>
    brandBotTools(
      { projectId, handle: 'pixel', tools: ['read_brand', 'propose_brand_change'] },
      { db: () => db, queuePreview },
    )

  async function propose(
    projectId: string,
    patch: unknown,
    rationale = 'The owner asked for blue',
  ) {
    const tool = pixel(projectId).find((t) => t.name === 'propose_brand_change')!
    return String(await tool.handler({ patch, rationale }))
  }

  /** Proposes a change and files its card, as the brand-preview job does. */
  async function proposeCard(projectId: string, patch: unknown, videoFrame = frameOk) {
    const answer = await propose(projectId, patch)
    const { versionId, rationale } = queued.at(-1)!
    const outcome = await queueProposalCard(db, versionId, rationale, { videoFrame, imagesDir })
    if (!('draftId' in outcome)) throw new Error(`No card: ${outcome.skipped}; ${answer}`)
    const [card] = await db
      .select()
      .from(schema.drafts)
      .where(eq(schema.drafts.id, outcome.draftId))
    return { card: card!, versionId }
  }

  const versionOf = async (id: string) =>
    (await db.select().from(schema.brandVersions).where(eq(schema.brandVersions.id, id)))[0]!
  const cardOf = async (id: string) =>
    (await db.select().from(schema.drafts).where(eq(schema.drafts.id, id)))[0]!

  async function approveAndPublish(cardId: string) {
    await decideDraft(db, enqueue, cardId, { action: 'approve' })
    return publishDraft(db, cardId, 1, (card) =>
      publish()({ ...card, attempt: card.publishAttempts }),
    )
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    imagesDir = await mkdtemp(join(tmpdir(), 'brand-previews-'))
  })

  afterAll(async () => {
    for (const id of projectIds) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
    if (imagesDir) await rm(imagesDir, { recursive: true, force: true })
  })

  it('refuses a colour that breaks a contrast pair, naming the measured ratio', async () => {
    const { projectId } = await newProject()
    const answer = await propose(projectId, { colors: { light: { accent: '#A8A8A8' } } })
    expect(answer).toMatch(/^Not proposed: /)
    expect(answer).toContain('2.1:1, needs 4.5:1')
    expect((await activeKit(db, projectId))!.number).toBe(1)
  })

  it('refuses a font file that is not an asset of the project', async () => {
    const { projectId } = await newProject()
    const answer = await propose(projectId, {
      fonts: {
        sans: {
          family: 'Other Sans',
          files: [
            {
              assetId: crypto.randomUUID(),
              format: 'woff2',
              weight: '400',
              style: 'normal',
            },
          ],
        },
      },
    })
    expect(answer).toMatch(/^Not proposed: asset .* is not a font of this project/)
  })

  it('takes a font licence from the project asset, and keeps it when only the fallback changes', async () => {
    const { projectId } = await newProject()
    const font = await storeAsset(db, {
      projectId,
      kind: 'font',
      mimeType: 'font/woff2',
      fileName: 'other.woff2',
      bytes: fakeWoff2('other-sans'),
      licence: 'OFL-1.1',
    })
    const file = { assetId: font.id, format: 'woff2', weight: '400', style: 'normal' }
    await propose(projectId, { fonts: { sans: { family: 'Other Sans', files: [file] } } })
    const withFont = await versionOf(queued.at(-1)!.versionId)
    expect(withFont.kit.fonts.sans).toMatchObject({ family: 'Other Sans', licence: 'OFL-1.1' })

    await activate(db, withFont.id)
    const answer = await propose(projectId, { fonts: { sans: { fallback: 'Georgia, serif' } } })
    expect(answer).not.toMatch(/^Not proposed/)
    expect((await versionOf(queued.at(-1)!.versionId)).kit.fonts.sans).toMatchObject({
      family: 'Other Sans',
      licence: 'OFL-1.1',
      fallback: 'Georgia, serif',
    })
  })

  it('keeps a proposal built on the active version, by the bot, and leaves the kit as it is', async () => {
    const { projectId, first } = await newProject()
    const answer = await propose(projectId, { colors: { light: { accent: '#2C5E99' } } })
    expect(answer).toContain('Accent (light): #556B00 → #2C5E99')
    const proposal = await versionOf(queued.at(-1)!.versionId)
    expect(proposal).toMatchObject({
      state: 'proposed',
      origin: 'proposal',
      author: 'bot:pixel',
      baseVersionId: first.id,
      number: 2,
    })
    expect((await activeKit(db, projectId))!.id).toBe(first.id)
  })

  it('files a brand card with the change list and the before and after images', async () => {
    const { projectId, first } = await newProject()
    const { card, versionId } = await proposeCard(projectId, {
      colors: { light: { accent: '#2C5E99' } },
    })
    expect(card).toMatchObject({
      channel: 'brand',
      agent: 'pixel',
      status: 'draft',
      body: 'Accent (light): #556B00 → #2C5E99',
      rationale: 'The owner asked for blue',
      payload: { brandVersionId: versionId, baseVersionId: first.id },
    })
    expect(card.media.map((m) => m.alt)).toEqual([
      'Before: sample cover',
      'Before: sample diagram',
      'Before: sample video frame',
      'After: sample cover',
      'After: sample diagram',
      'After: sample video frame',
    ])
    expect((await versionOf(versionId)).draftId).toBe(card.id)
  })

  it('still files the card when the video frame fails, and keeps the error', async () => {
    const { projectId } = await newProject()
    const { card, versionId } = await proposeCard(
      projectId,
      { colors: { light: { accent: '#2C5E99' } } },
      frameDown,
    )
    expect(card.status).toBe('draft')
    expect((await versionOf(versionId)).previews).toMatchObject({
      videoFrame: null,
      videoFrameError: DOWN,
    })
    expect(card.media.map((m) => m.alt)).not.toContain('After: sample video frame')
  })

  it('shows the queue the changes, both versions and the frame error of a card', async () => {
    const { projectId } = await newProject()
    const { card } = await proposeCard(
      projectId,
      { colors: { light: { accent: '#2C5E99' } } },
      frameDown,
    )
    const view = (await brandProposalViews(db, [card.id])).get(card.id)
    expect(view).toMatchObject({
      version: 2,
      baseVersion: 1,
      state: 'proposed',
      changes: [{ label: 'Accent (light)', before: '#556B00', after: '#2C5E99', color: true }],
      after: { videoFrame: null, videoFrameError: DOWN },
    })
    expect(view!.before!.figure).toMatch(/^\/api\/images\/[0-9a-f-]{36}$/)
    expect(view!.after!.cover).toMatch(/^\/api\/images\//)
  })

  it('draws the active version once, and reuses its images for the next proposal', async () => {
    const { projectId, first } = await newProject()
    const frame = vi.fn(async () => new Uint8Array(PNG))
    await proposeCard(projectId, { colors: { light: { accent: '#2C5E99' } } }, frame)
    const cached = (await versionOf(first.id)).previews
    expect(frame).toHaveBeenCalledTimes(2)
    await proposeCard(projectId, { video: { mode: 'dark' } }, frame)
    expect(frame).toHaveBeenCalledTimes(3)
    expect((await versionOf(first.id)).previews).toEqual(cached)
  })

  it('approves a brand card at once, never in a later posting slot', async () => {
    const { projectId } = await newProject()
    const a = await proposeCard(projectId, { colors: { light: { accent: '#2C5E99' } } })
    const b = await proposeCard(projectId, { video: { mode: 'dark' } })
    const now = new Date()
    await decideDraft(db, enqueue, a.card.id, { action: 'approve' }, now)
    await decideDraft(db, enqueue, b.card.id, { action: 'approve' }, now)
    expect(enqueued.filter((e) => [a.card.id, b.card.id].includes(e.draftId))).toEqual([
      { draftId: a.card.id, version: 1, at: now },
      { draftId: b.card.id, version: 1, at: now },
    ])
    expect((await cardOf(b.card.id)).status).toBe('approved')
  })

  it('activates the version when the approved card is published', async () => {
    const { projectId, first } = await newProject()
    const { card, versionId } = await proposeCard(projectId, {
      colors: { light: { accent: '#2C5E99' } },
    })
    const outcome = await approveAndPublish(card.id)
    expect(outcome).toEqual({ state: 'published', externalUrl: 'https://gtm.test/brand?version=2' })
    expect((await activeKit(db, projectId))!.id).toBe(versionId)
    expect((await versionOf(first.id)).state).toBe('superseded')
    expect((await cardOf(card.id)).status).toBe('published')
  })

  it('fails the card of a proposal whose base is no longer active, naming both versions', async () => {
    const { projectId } = await newProject()
    const first = await proposeCard(projectId, { colors: { light: { accent: '#2C5E99' } } })
    const second = await proposeCard(projectId, { video: { mode: 'dark' } })
    await approveAndPublish(first.card.id)
    const outcome = await approveAndPublish(second.card.id)
    const reason = 'Proposal built on version 1, active is version 2; ask again'
    expect(outcome).toEqual({ state: 'failed', reason })
    expect(await cardOf(second.card.id)).toMatchObject({ status: 'failed', error: reason })
    expect((await versionOf(second.versionId)).state).toBe('stale')
    expect((await activeKit(db, projectId))!.id).toBe(first.versionId)
  })

  it('rejects the proposal when the owner skips its card', async () => {
    const { projectId, first } = await newProject()
    const { card, versionId } = await proposeCard(projectId, { video: { mode: 'dark' } })
    await decideDraft(db, enqueue, card.id, { action: 'skip', reason: 'Keep it light' })
    expect((await versionOf(versionId)).state).toBe('rejected')
    expect((await activeKit(db, projectId))!.id).toBe(first.id)
  })

  it('leaves an activated kit out of the calendar and of what was published', async () => {
    const { projectId } = await newProject()
    const { card } = await proposeCard(projectId, { video: { mode: 'dark' } })
    await approveAndPublish(card.id)
    const day = 86_400_000
    const items = await calendarItems(db, new Date(Date.now() - day), new Date(Date.now() + day))
    expect(items.map((i) => i.id)).not.toContain(card.id)
    const weeks = await publishedByWeek(db, projectId, '2026-01-01')
    expect(weeks.filter((w) => w.channel === 'brand')).toEqual([])
  })

  it('files the card once, however many times the job runs', async () => {
    const { projectId } = await newProject()
    const { versionId } = await proposeCard(projectId, { video: { mode: 'dark' } })
    const again = await queueProposalCard(db, versionId, null, { videoFrame: frameOk, imagesDir })
    expect(again).toEqual({ skipped: 'version 2 already has its card' })
  })

  it('reads the active kit for a bot, with its version number', async () => {
    const { projectId } = await newProject()
    const read = pixel(projectId).find((t) => t.name === 'read_brand')!
    const answer = JSON.parse(String(await read.handler({})))
    expect(answer.version).toBe(1)
    expect(answer.kit.colors.light.accent).toBe('#556B00')
    expect(answer.kit.symbols[0].shapes.length).toBeGreaterThan(0)
  })

  it('proposes from the chat on the project it names, under the chat as author', async () => {
    const { projectId } = await newProject()
    const tool = brandChatTools({ db: () => db, queuePreview }).find(
      (t) => t.name === 'propose_brand_change',
    )!
    await tool.handler({ projectId, patch: { video: { mode: 'dark' } }, rationale: 'Asked' })
    expect(await versionOf(queued.at(-1)!.versionId)).toMatchObject({
      author: 'chat',
      projectId,
    })
  })
})
