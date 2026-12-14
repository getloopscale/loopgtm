import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'

import { readVideoVoice, setVideoVoice, voiceBudget } from './voice-settings'

const url = process.env.DATABASE_URL

describe.skipIf(!url)("a project's narration setting", () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: 2 })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Voice', siteUrl: `https://voice-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('starts silent, keeps the voice it is given, and goes silent again', async () => {
    expect(await readVideoVoice(db, projectId)).toBeNull()
    await setVideoVoice(db, projectId, { voiceId: 'XrExE9yKIg1WjnnlVkGX', music: true })
    expect(await readVideoVoice(db, projectId)).toEqual({
      voiceId: 'XrExE9yKIg1WjnnlVkGX',
      music: true,
    })
    await setVideoVoice(db, projectId, null)
    expect(await readVideoVoice(db, projectId)).toBeNull()
  })

  it('tells a missing project apart from a silent one', async () => {
    const missing = '00000000-0000-4000-8000-000000000000'
    expect(await readVideoVoice(db, missing)).toBeUndefined()
    expect(await setVideoVoice(db, missing, null)).toBe(false)
  })

  it('reports no budget on an instance without an ElevenLabs key', async () => {
    expect(await voiceBudget(db, {})).toEqual({ available: false })
  })

  it('reports the cap from the environment with a key', async () => {
    const budget = await voiceBudget(db, {
      ELEVENLABS_API_KEY: 'k',
      LOOPGTM_VOICE_MONTHLY_USD: '7',
    })
    expect(budget).toMatchObject({ available: true, capUsd: 7 })
  })
})
