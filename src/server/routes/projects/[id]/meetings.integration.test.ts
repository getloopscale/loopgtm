import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { listBots } from '../../../bots/store'
import type { Database } from '../../../db'
import * as schema from '../../../db/schema'
import { OWNER_MEETINGS_PER_DAY } from '../../../meetings/caps'
import { startMeetingResponse } from './meetings'
import { meetingResponse } from './meetings/[meetingId]'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the meeting routes', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []
  const noQueue = async () => {}

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://meeting-routes-${name}-${Date.now()}.test/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    if (created.length) await db.delete(schema.projects).where(inArray(schema.projects.id, created))
    await pool?.end()
  })

  it('answers 202 with the queued meeting', async () => {
    const projectId = await newProject('start')
    const res = await startMeetingResponse(db, projectId, { agenda: 'weekly-diagnosis' }, noQueue)
    expect(res.status).toBe(202)
    expect(await res.json()).toMatchObject({ agenda: 'weekly-diagnosis', state: 'queued' })
  })

  it('answers 409 with the active meeting while one is in progress', async () => {
    const projectId = await newProject('active')
    const first = await startMeetingResponse(db, projectId, { agenda: 'weekly-diagnosis' }, noQueue)
    const { id } = await first.json()
    const second = await startMeetingResponse(db, projectId, { agenda: 'search-and-ai' }, noQueue)
    expect(second.status).toBe(409)
    expect(await second.json()).toMatchObject({ error: 'meeting_active', meetingId: id })
  })

  it("answers 429 with when the count starts again for the owner's 11th meeting of the day", async () => {
    const projectId = await newProject('cap')
    for (let i = 0; i < OWNER_MEETINGS_PER_DAY; i++) {
      await startMeetingResponse(db, projectId, { agenda: 'weekly-diagnosis' }, noQueue)
      await db
        .update(schema.meetings)
        .set({ state: 'closed' })
        .where(eq(schema.meetings.projectId, projectId))
    }
    const res = await startMeetingResponse(db, projectId, { agenda: 'weekly-diagnosis' }, noQueue)
    expect(res.status).toBe(429)
    const body = await res.json()
    expect(body.error).toBe('meeting_cap')
    expect(Date.parse(body.resetsAt)).toBeGreaterThan(Date.now())
  })

  it('answers 422 when an invited bot is turned off', async () => {
    const projectId = await newProject('precondition')
    await db.update(schema.bots).set({ enabled: false }).where(eq(schema.bots.projectId, projectId))
    const res = await startMeetingResponse(db, projectId, { agenda: 'weekly-diagnosis' }, noQueue)
    expect(res.status).toBe(422)
  })

  it('answers 404 for a project that does not exist', async () => {
    const res = await startMeetingResponse(
      db,
      '00000000-0000-4000-8000-000000000000',
      { agenda: 'weekly-diagnosis' },
      noQueue,
    )
    expect(res.status).toBe(404)
  })

  it('answers 404 for a meeting of another project, even to someone who sees both', async () => {
    const mine = await newProject('mine')
    const other = await newProject('other')
    const started = await startMeetingResponse(db, other, { agenda: 'weekly-diagnosis' }, noQueue)
    const { id } = await started.json()
    expect((await meetingResponse(db, mine, id)).status).toBe(404)
    expect((await meetingResponse(db, other, id)).status).toBe(200)
  })
})
