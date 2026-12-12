import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { OverviewNeed, OverviewView } from '../../shared/panel'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { diagnose } from '../overview/diagnosis'
import { diagnosisMeetings, type DiagnosisTriggerDeps } from './diagnosis-trigger'
import { testOverview } from './test-kit'

const url = process.env.DATABASE_URL

/** The test overview with 70 visits then 49: a fall of 30%, a marketing critical. */
const falling = (): OverviewView => testOverview(7)

/** Steady visits, with operational trouble only: failed runs, failed cards, no ChatGPT. */
function operationalOnly(): OverviewView {
  const steady = testOverview(10)
  const needs: OverviewNeed[] = [
    { kind: 'failed_runs', count: 1 },
    { kind: 'failed_cards', count: 2 },
    { kind: 'chatgpt' },
  ]
  return { ...steady, diagnosis: diagnose({ ...steady, needs }) }
}

describe.skipIf(!url)('the diagnosis trigger of the meeting room, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://diagnosis-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  function deps(projectIds: string[], over: Partial<DiagnosisTriggerDeps> = {}) {
    const queued: string[] = []
    const logged: string[] = []
    const value: DiagnosisTriggerDeps = {
      now: new Date('2026-12-12T07:00:00Z'),
      projectIds: async () => projectIds,
      overview: async () => falling(),
      chatgptConnected: () => true,
      enqueue: async (meetingId) => void queued.push(meetingId),
      log: (line) => void logged.push(line),
      ...over,
    }
    return { value, queued, logged }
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

  it('starts one weekly-diagnosis meeting for a project whose visits fell, keyed by the UTC day', async () => {
    const projectId = await newProject('visits fell')
    const run = deps([projectId])
    expect(await diagnosisMeetings(db, run.value)).toBe(1)
    const [meeting] = await meetingsOf(projectId)
    expect(meeting).toMatchObject({
      agenda: 'weekly-diagnosis',
      trigger: 'diagnosis',
      triggerKey: 'diagnosis:2026-12-12',
      requestedBy: 'cron',
      origin: { channel: 'cron', chatKey: null },
      convener: 'gauge',
    })
    expect(meeting!.context).toContain('visits_fell')
    expect(run.queued).toEqual([meeting!.id])
  })

  it('starts none on a second run the same day, and logs the skip', async () => {
    const projectId = await newProject('twice a day')
    await diagnosisMeetings(db, deps([projectId]).value)
    await db
      .update(schema.meetings)
      .set({ state: 'closed' })
      .where(eq(schema.meetings.projectId, projectId))
    const second = deps([projectId])
    expect(await diagnosisMeetings(db, second.value)).toBe(0)
    expect(await meetingsOf(projectId)).toHaveLength(1)
    expect(second.logged.join('\n')).toContain('diagnosis_meeting_skipped')
  })

  it('starts none when only failed runs, failed cards and ChatGPT make the Overview critical', async () => {
    const projectId = await newProject('operational only')
    const run = deps([projectId], { overview: async () => operationalOnly() })
    expect(await diagnosisMeetings(db, run.value)).toBe(0)
    expect(await meetingsOf(projectId)).toEqual([])
  })

  it('starts none when ChatGPT is not connected, whatever the numbers say', async () => {
    const projectId = await newProject('no chatgpt')
    const run = deps([projectId], { chatgptConnected: () => false })
    expect(await diagnosisMeetings(db, run.value)).toBe(0)
    expect(await meetingsOf(projectId)).toEqual([])
    expect(run.logged.join('\n')).toContain('chatgpt_not_connected')
  })
})
