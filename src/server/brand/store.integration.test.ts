import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { projectBrand } from '../routes/projects/[id]/brand'
import {
  activate,
  activeKit,
  createVersion,
  InvalidBrandKitError,
  restore,
  StaleBaseError,
  storeAsset,
} from './store'
import { testKit } from './test-kit'

/** Real Postgres. Skipped without `DATABASE_URL`, as the other integration tests are. */
const url = process.env.DATABASE_URL

describe.skipIf(!url)('brand kit versions in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const projectIds: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://brand-${name}-${Date.now()}-${Math.random()}.test/` })
      .returning()
    projectIds.push(project!.id)
    return project!.id
  }

  const versionRow = async (id: string) =>
    (await db.select().from(schema.brandVersions).where(eq(schema.brandVersions.id, id)))[0]!

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    for (const id of projectIds) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool?.end()
  })

  it('reads a project with no kit as no active version and no history', async () => {
    const projectId = await newProject('empty')
    expect(await activeKit(db, projectId)).toBeNull()
    expect(await projectBrand(db, projectId)).toEqual({ active: null, versions: [] })
  })

  it('reads no brand at all for a project that does not exist', async () => {
    expect(await projectBrand(db, '00000000-0000-4000-8000-000000000000')).toBeUndefined()
  })

  it('numbers versions from 1 and serves the activated one', async () => {
    const projectId = await newProject('first')
    const first = await createVersion(db, {
      projectId,
      kit: testKit(),
      origin: 'import',
      author: 'import',
      summary: 'Imported from the website',
    })
    expect(first.number).toBe(1)
    expect(first.state).toBe('proposed')
    await activate(db, first.id)

    const active = await activeKit(db, projectId)
    expect(active?.id).toBe(first.id)
    expect(active?.kit).toEqual(testKit())
    const view = await projectBrand(db, projectId)
    expect(view?.active?.number).toBe(1)
    expect(view?.active?.kit).toEqual(testKit())
    expect(view?.versions.map((v) => [v.number, v.state])).toEqual([[1, 'active']])
  })

  it('refuses to store a kit that breaks the schema, saying why', async () => {
    const projectId = await newProject('invalid')
    const kit = testKit()
    kit.colors.light.text = '#AAAAAA'
    await expect(
      createVersion(db, { projectId, kit, origin: 'upload', author: 'owner', summary: 'x' }),
    ).rejects.toThrow(InvalidBrandKitError)
    await expect(
      createVersion(db, { projectId, kit, origin: 'upload', author: 'owner', summary: 'x' }),
    ).rejects.toThrow(/Light text #AAAAAA on background #F4F3EF is 2:1, needs 4.5:1/)
  })

  it('refuses to activate a proposal built on a version that is no longer active, and keeps the active one', async () => {
    const projectId = await newProject('stale')
    const v1 = await createVersion(db, {
      projectId,
      kit: testKit(),
      origin: 'import',
      author: 'import',
      summary: 'Imported',
    })
    await activate(db, v1.id)
    const proposalOnV1 = await createVersion(db, {
      projectId,
      kit: testKit({ cover: { background: '#DDDDDD', topicColors: {} } }),
      origin: 'proposal',
      author: 'bot:pixel',
      summary: 'Grey cover',
      baseVersionId: v1.id,
    })
    const otherOnV1 = await createVersion(db, {
      projectId,
      kit: testKit({ cover: { background: '#EEEEEE', topicColors: {} } }),
      origin: 'proposal',
      author: 'bot:pixel',
      summary: 'Lighter cover',
      baseVersionId: v1.id,
    })
    await activate(db, otherOnV1.id)

    const refused = await activate(db, proposalOnV1.id).catch((e: unknown) => e)
    expect(refused).toBeInstanceOf(StaleBaseError)
    expect(refused).toHaveProperty(
      'message',
      'Proposal built on version 1, active is version 3; ask again',
    )
    expect((await activeKit(db, projectId))?.id).toBe(otherOnV1.id)
    expect((await versionRow(proposalOnV1.id)).state).toBe('stale')
    expect((await versionRow(v1.id)).state).toBe('superseded')
  })

  it('lets the database refuse a second active version of one project', async () => {
    const projectId = await newProject('two-active')
    const row = (number: number) => ({
      projectId,
      number,
      kit: testKit(),
      state: 'active' as const,
      origin: 'import' as const,
      author: 'import',
      summary: 'x',
    })
    await db.insert(schema.brandVersions).values(row(1))
    await expect(db.insert(schema.brandVersions).values(row(2))).rejects.toMatchObject({
      cause: { code: '23505', constraint: 'brand_versions_one_active_idx' },
    })
  })

  it('restores an old version as the next number, with the same kit, and activates it', async () => {
    const projectId = await newProject('restore')
    const original = testKit({ cover: { background: '#123456', topicColors: {} } })
    const v1 = await createVersion(db, {
      projectId,
      kit: original,
      origin: 'import',
      author: 'import',
      summary: 'Imported',
    })
    await activate(db, v1.id)
    const v2 = await createVersion(db, {
      projectId,
      kit: testKit(),
      origin: 'proposal',
      author: 'chat',
      summary: 'Default cover',
      baseVersionId: v1.id,
    })
    await activate(db, v2.id)

    const v3 = await restore(db, projectId, v1.id, 'owner')
    expect(v3.number).toBe(3)
    expect(v3.origin).toBe('restore')
    expect(v3.restoredFromId).toBe(v1.id)
    expect(v3.kit).toEqual(original)
    expect(v3.state).toBe('active')
    expect((await activeKit(db, projectId))?.id).toBe(v3.id)
    expect((await versionRow(v2.id)).state).toBe('superseded')
  })

  it('refuses to restore a version of another project', async () => {
    const mine = await newProject('restore-mine')
    const theirs = await newProject('restore-theirs')
    const v1 = await createVersion(db, {
      projectId: theirs,
      kit: testKit(),
      origin: 'import',
      author: 'import',
      summary: 'Imported',
    })
    await expect(restore(db, mine, v1.id, 'owner')).rejects.toThrow(/No brand version/)
  })

  it('stores the same font file once, however often it is uploaded', async () => {
    const projectId = await newProject('assets')
    const font = {
      projectId,
      kind: 'font' as const,
      mimeType: 'font/woff2',
      fileName: 'hanken.woff2',
      bytes: Buffer.from('wOF2 not really a font'),
      licence: 'OFL-1.1',
      sourceUrl: 'https://www.getloopscale.com/fonts/hanken.woff2',
    }
    const first = await storeAsset(db, font)
    const second = await storeAsset(db, { ...font, fileName: 'again.woff2' })
    expect(second.id).toBe(first.id)
    expect(first.size).toBe(font.bytes.length)
    const rows = await db
      .select()
      .from(schema.brandAssets)
      .where(and(eq(schema.brandAssets.projectId, projectId)))
    expect(rows).toHaveLength(1)
    expect(Buffer.from(rows[0]!.bytes).equals(font.bytes)).toBe(true)
  })
})
