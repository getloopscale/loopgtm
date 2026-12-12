import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { isoWeekKey, weekMeeting, type WeekMeetingDeps } from './meeting'

const url = process.env.DATABASE_URL
const ORIGIN = 'https://panel.example'

describe('the ISO week a week meeting is keyed by', () => {
  it('names the week of a Saturday in December', () => {
    expect(isoWeekKey(new Date('2026-12-12T10:00:00Z'))).toBe('week:2026-W50')
  })

  it('counts the first days of January in the last week of the year before', () => {
    expect(isoWeekKey(new Date('2027-01-01T10:00:00Z'))).toBe('week:2026-W53')
  })

  it('counts a Monday as the first day of its week', () => {
    expect(isoWeekKey(new Date('2026-12-14T00:00:00Z'))).toBe('week:2026-W51')
  })
})

describe.skipIf(!url)('the meeting step of Run the week, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []
  const ctx = () => ({ db, signal: new AbortController().signal, extendLease: async () => {} })

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://week-meeting-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  function deps(queued: string[] = []): WeekMeetingDeps {
    return {
      enqueue: async (meetingId) => void queued.push(meetingId),
      origin: () => ORIGIN,
      now: () => new Date('2026-12-12T10:00:00Z'),
    }
  }

  const meetingsOf = (projectId: string) =>
    db.select().from(schema.meetings).where(eq(schema.meetings.projectId, projectId))

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    if (created.length > 0) {
      await db.delete(schema.projects).where(inArray(schema.projects.id, created))
    }
    await pool?.end()
  })

  it('queues a weekly-diagnosis meeting keyed by the ISO week and answers with its link', async () => {
    const projectId = await newProject('week meeting')
    const queued: string[] = []
    const said = await weekMeeting(projectId, ctx(), deps(queued))
    const [meeting] = await meetingsOf(projectId)
    expect(meeting).toMatchObject({
      agenda: 'weekly-diagnosis',
      trigger: 'week',
      triggerKey: 'week:2026-W50',
      origin: { channel: 'week', chatKey: null },
      state: 'queued',
    })
    expect(queued).toEqual([meeting!.id])
    expect(said).toBe(
      `Meeting queued: ${ORIGIN}/meetings?project=${projectId}&meeting=${meeting!.id}`,
    )
  })

  it('starts none on a second run in the same ISO week, and links the meeting already held', async () => {
    const projectId = await newProject('week meeting twice')
    await weekMeeting(projectId, ctx(), deps())
    const [first] = await meetingsOf(projectId)
    await db
      .update(schema.meetings)
      .set({ state: 'closed' })
      .where(eq(schema.meetings.id, first!.id))
    const queued: string[] = []
    const said = await weekMeeting(projectId, ctx(), deps(queued))
    expect(said).toBe(
      `Already met this week: ${ORIGIN}/meetings?project=${projectId}&meeting=${first!.id}`,
    )
    expect(queued).toEqual([])
    expect(await meetingsOf(projectId)).toHaveLength(1)
  })
})
