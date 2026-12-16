import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import {
  deleteScreen,
  filmScreens,
  listScreens,
  saveScreen,
  ScreenRefusedError,
  screensText,
} from './screens'

const url = process.env.DATABASE_URL

const png = async (width: number, height: number) =>
  (
    await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
      .png()
      .toBuffer()
  ).toString('base64')

describe.skipIf(!url)('the real screens a film uses', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Screens', siteUrl: `https://screens-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('keeps a screen with its measured size, and a second upload of the name replaces it', async () => {
    const caption = 'The Slack card where the owner taps Publish.'
    await saveScreen(db, projectId, { name: 'slack-card', caption, data: await png(40, 30) })
    await saveScreen(db, projectId, { name: 'slack-card', caption, data: await png(80, 60) })

    const [screen] = await listScreens(db, projectId)
    expect(await listScreens(db, projectId)).toHaveLength(1)
    expect(screen).toMatchObject({
      name: 'slack-card',
      mimeType: 'image/png',
      width: 80,
      height: 60,
    })
    expect((await filmScreens(db, projectId, 'en'))[0]!.bytes.length).toBe(screen!.size)
  })

  it('gives a film the screens in its own language and those with no language', async () => {
    const data = await png(20, 20)
    const caption = 'A scene of the panel drawn with demo data.'
    await saveScreen(db, projectId, { name: 'team-en', caption, language: 'en', data })
    await saveScreen(db, projectId, { name: 'team-pt', caption, language: 'pt-BR', data })
    await saveScreen(db, projectId, { name: 'logo-only', caption, data })

    const names = (await filmScreens(db, projectId, 'pt-BR')).map((s) => s.name)

    expect(names).toContain('team-pt')
    expect(names).toContain('logo-only')
    expect(names).not.toContain('team-en')
  })

  it('refuses a file that is not a PNG or JPEG, whatever it is called', async () => {
    const data = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')

    await expect(
      saveScreen(db, projectId, { name: 'fake', caption: 'Not really a screen at all.', data }),
    ).rejects.toThrow(ScreenRefusedError)
  })

  it('takes a screen out of the films', async () => {
    const saved = await saveScreen(db, projectId, {
      name: 'queue',
      caption: 'The approval queue with three drafts waiting.',
      data: await png(20, 20),
    })

    expect(await deleteScreen(db, projectId, saved.id)).toBe(true)
    expect((await listScreens(db, projectId)).map((s) => s.name)).not.toContain('queue')
  })
})

describe('the screens as facts for the planner', () => {
  it('lists each screen with its caption, and nothing when there is none', () => {
    expect(screensText([{ name: 'queue', caption: 'The approval queue.' }])).toContain(
      '- queue: The approval queue.',
    )
    expect(screensText([])).toBe('')
  })
})
