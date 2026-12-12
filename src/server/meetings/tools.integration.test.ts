import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { CMO_TOOLS } from '../agents/tools/cmo'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { botMeetingTool, botMeetingTrigger, chatMeetingTool, type MeetingToolDeps } from './tools'

const url = process.env.DATABASE_URL
const ORIGIN = 'https://panel.example'

describe('who a meeting a bot calls counts as', () => {
  it('counts a routine as the bot on its own', () => {
    expect(botMeetingTrigger('routine', false)).toBe('bot')
  })

  it('counts someone other than the owner in a group as the bot on its own', () => {
    expect(botMeetingTrigger('group', false)).toBe('bot')
  })

  it('counts the owner in a group as the owner', () => {
    expect(botMeetingTrigger('group', true)).toBe('owner')
  })

  it("counts the owner's own chat as the owner", () => {
    expect(botMeetingTrigger('app', false)).toBe('owner')
    expect(botMeetingTrigger('telegram', false)).toBe('owner')
  })
})

describe('the web chat', () => {
  it('has call_meeting among its tools', () => {
    expect(CMO_TOOLS.map((t) => t.name)).toContain('call_meeting')
  })
})

describe.skipIf(!url)('call_meeting, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://tools-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  function deps(queued: string[] = []): MeetingToolDeps {
    return {
      db: () => db,
      enqueue: async (meetingId) => void queued.push(meetingId),
      origin: () => ORIGIN,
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

  it("starts the owner's meeting from the web chat and answers with its link", async () => {
    const projectId = await newProject('chat meeting')
    const queued: string[] = []
    const said = await chatMeetingTool(deps(queued)).handler({
      projectId,
      agenda: 'weekly-diagnosis',
    })
    const [meeting] = await meetingsOf(projectId)
    expect(meeting).toMatchObject({
      trigger: 'owner',
      requestedBy: 'owner',
      origin: { channel: 'app', chatKey: null },
    })
    expect(queued).toEqual([meeting!.id])
    expect(said).toContain(`${ORIGIN}/meetings?project=${projectId}&meeting=${meeting!.id}`)
  })

  it('answers an active meeting as text with its link, rather than throwing', async () => {
    const projectId = await newProject('chat meeting active')
    const tool = chatMeetingTool(deps())
    await tool.handler({ projectId, agenda: 'weekly-diagnosis' })
    const [active] = await meetingsOf(projectId)
    const said = await tool.handler({ projectId, agenda: 'search-and-ai' })
    expect(said).toMatch(/^No meeting called: .*in progress/)
    expect(said).toContain(`meeting=${active!.id}`)
    expect(await meetingsOf(projectId)).toHaveLength(1)
  })

  it('answers an agenda that cannot seat its bots as text', async () => {
    const projectId = await newProject('chat meeting nobody')
    const said = await chatMeetingTool(deps()).handler({
      projectId,
      agenda: 'weekly-diagnosis',
      invitees: ['nobody', 'ghost'],
    })
    expect(said).toBe('No meeting called: The project has no bot @nobody')
  })

  it("leads a bot's meeting with the bot, and keeps its thread as the origin", async () => {
    const projectId = await newProject('bot meeting')
    const tool = botMeetingTool(
      { projectId, handle: 'atlas' },
      { channel: 'group', chatKey: 'slack:T1:C1:1796.01' },
      'owner',
      deps(),
    )
    await tool.handler({ agenda: 'search-and-ai' })
    const [meeting] = await meetingsOf(projectId)
    expect(meeting).toMatchObject({
      convener: 'atlas',
      trigger: 'owner',
      requestedBy: 'owner',
      origin: { channel: 'group', chatKey: 'slack:T1:C1:1796.01' },
    })
  })

  it("counts a routine's meetings as the bot's, and refuses the third of the day with the cap", async () => {
    const projectId = await newProject('routine meetings')
    const tool = botMeetingTool(
      { projectId, handle: 'gauge' },
      { channel: 'routine', chatKey: 'routine:r1' },
      botMeetingTrigger('routine', false),
      deps(),
    )
    for (let i = 0; i < 2; i++) {
      await tool.handler({ agenda: 'weekly-diagnosis' })
      await db
        .update(schema.meetings)
        .set({ state: 'closed' })
        .where(eq(schema.meetings.projectId, projectId))
    }
    const said = await tool.handler({ agenda: 'weekly-diagnosis' })
    expect(said).toMatch(
      /^No meeting called: The project already had 2 meetings of this kind today/,
    )
    const rows = await meetingsOf(projectId)
    expect(rows.map((m) => [m.trigger, m.requestedBy])).toEqual([
      ['bot', 'bot:gauge'],
      ['bot', 'bot:gauge'],
    ])
  })
})
