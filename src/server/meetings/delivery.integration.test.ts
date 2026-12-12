import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { MeetingOrigin } from '../../shared/meetings'
import type { RoutineDestination } from '../bots/routine-delivery'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { deliverMeeting, projectSlackDestination, type MeetingDeliveryDeps } from './delivery'
import { runMeeting, type EngineDeps } from './engine'
import { startMeeting } from './start'
import { fakeRun, testPackDeps, validScript } from './test-kit'

const url = process.env.DATABASE_URL
const ORIGIN = 'https://panel.example'
const OWNER_SLACK: RoutineDestination = { platform: 'slack', teamId: 'T9', channelId: 'U_OWNER' }

type Sent = { key: string; channel: unknown; text: string }

/** An outbox that keeps what it was asked to send, and like the real one sends a key once. */
function world(over: Partial<MeetingDeliveryDeps> = {}) {
  const asked: Sent[] = []
  const logged: string[] = []
  const deps: MeetingDeliveryDeps = {
    outbox: {
      send: async (req, { key }) => {
        asked.push({ key, channel: req.channel, text: req.text ?? '' })
      },
    },
    ownerChatId: 777,
    slack: async () => OWNER_SLACK,
    origin: ORIGIN,
    log: (line) => void logged.push(line),
    ...over,
  }
  const sent = () => [...new Map(asked.map((s) => [s.key, s])).values()]
  return { deps, asked, sent, logged }
}

describe.skipIf(!url)("where a meeting's end is told, in Postgres", () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://delivery-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  async function called(origin: MeetingOrigin, trigger: 'owner' | 'diagnosis' = 'owner') {
    const projectId = await newProject(`from ${origin.channel}`)
    const meeting = await startMeeting(
      db,
      {
        projectId,
        agenda: 'weekly-diagnosis',
        trigger,
        requestedBy: trigger === 'owner' ? 'owner' : 'cron',
        origin,
        ...(trigger === 'diagnosis' ? { triggerKey: `diagnosis:${Date.now()}` } : {}),
      },
      async () => {},
    )
    return { projectId, id: meeting.id }
  }

  function engine(delivery: MeetingDeliveryDeps, run: EngineDeps['run']): EngineDeps {
    return {
      run,
      pack: testPackDeps(),
      signal: new AbortController().signal,
      finalAttempt: true,
      retryDelaysMs: [],
      busyDelaysMs: [0, 0],
      origin: ORIGIN,
      deliver: (meeting) => deliverMeeting(db, meeting, delivery),
    }
  }

  const closes = () => fakeRun(validScript()).run
  /** A synthesis that never gives an action, so the meeting fails with why. */
  const fails = () => {
    const valid = validScript()
    return fakeRun((call) =>
      call.round === 4
        ? [{ message: 'Visits fell to [[q1.last.visits]]; nothing to do.', actions: [] }]
        : valid(call),
    ).run
  }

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

  it('posts the summary once to the Slack thread it was called from, with the actions and the link', async () => {
    const { projectId, id } = await called({ channel: 'group', chatKey: 'slack:T1:C1:1796.01' })
    const w = world()
    await runMeeting(db, id, engine(w.deps, closes()))
    await runMeeting(db, id, engine(w.deps, closes()))
    expect(w.asked.map((s) => s.key)).toEqual([
      `meeting:${id}:summary:0`,
      `meeting:${id}:summary:0`,
    ])
    const [summary] = w.sent()
    expect(summary!.channel).toEqual({ id: 'T1/C1', type: 'thread', topicId: '1796.01' })
    expect(summary!.text).toContain('The weekly diagnosis meeting closed.')
    expect(summary!.text).toContain('Visits fell to 49')
    expect(summary!.text).toContain('1. Run an SEO audit of the pricing page, @atlas')
    expect(summary!.text).toContain('49 → 60, ICE 7.0')
    expect(summary!.text).toContain('Approve them in the queue.')
    expect(summary!.text).toContain(`${ORIGIN}/meetings?project=${projectId}&meeting=${id}`)
  })

  it('posts the reason of a failed meeting to the Telegram topic it was called from', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'telegram:-1001:32' })
    const w = world()
    await expect(runMeeting(db, id, engine(w.deps, fails()))).rejects.toThrow(/actions/)
    expect(w.sent()).toHaveLength(1)
    expect(w.sent()[0]).toMatchObject({
      key: `meeting:${id}:failed:0`,
      channel: { id: '-1001', type: 'thread', topicId: '32' },
    })
    expect(w.sent()[0]!.text).toContain('The weekly diagnosis meeting failed:')
  })

  it("posts the summary of a meeting called in the owner's private Telegram chat there", async () => {
    const { id } = await called({ channel: 'telegram', chatKey: null })
    const w = world()
    await runMeeting(db, id, engine(w.deps, closes()))
    expect(w.sent().map((s) => s.channel)).toEqual([{ id: '777', type: 'group' }])
  })

  it('sends nothing for a Discord origin and logs meeting_summary_not_delivered', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'discord:G1:C1' })
    const w = world()
    await runMeeting(db, id, engine(w.deps, closes()))
    expect(w.asked).toEqual([])
    expect(w.logged).toHaveLength(1)
    expect(JSON.parse(w.logged[0]!)).toMatchObject({
      event: 'meeting_summary_not_delivered',
      meetingId: id,
      reason: 'discord',
    })
  })

  it("sends the summary of an automatic meeting to the project's Slack destination", async () => {
    const { id } = await called({ channel: 'cron', chatKey: null }, 'diagnosis')
    const w = world()
    await runMeeting(db, id, engine(w.deps, closes()))
    expect(w.sent()).toHaveLength(1)
    expect(w.sent()[0]).toMatchObject({
      key: `meeting:${id}:summary:0`,
      channel: { id: 'T9/U_OWNER', type: 'group' },
    })
  })

  it('keeps an automatic summary on the panel when the project has no Slack, with one log line', async () => {
    const { id } = await called({ channel: 'cron', chatKey: null }, 'diagnosis')
    const w = world({ slack: async () => null })
    await runMeeting(db, id, engine(w.deps, closes()))
    expect(w.asked).toEqual([])
    expect(w.logged).toHaveLength(1)
    expect(JSON.parse(w.logged[0]!)).toMatchObject({
      event: 'meeting_summary_not_delivered',
      meetingId: id,
      reason: 'no_slack_destination',
    })
  })

  it('sends nothing for a meeting called on the panel or in the app', async () => {
    for (const channel of ['panel', 'app'] as const) {
      const { id } = await called({ channel, chatKey: null })
      const w = world()
      await runMeeting(db, id, engine(w.deps, closes()))
      expect(w.asked).toEqual([])
      expect(w.logged).toEqual([])
    }
  })

  it("finds the project's Slack destination in the owner's direct messages of its workspace", async () => {
    const projectId = await newProject('slack destination')
    expect(await projectSlackDestination(db, projectId, 'U_OWNER')).toBeNull()
    const teamId = `T${Date.now()}`
    await db
      .insert(schema.slackWorkspaces)
      .values({ teamId, projectId, name: 'Acme', botUserId: 'UBOT' })
    expect(await projectSlackDestination(db, projectId, 'U_OWNER')).toEqual({
      platform: 'slack',
      teamId,
      channelId: 'U_OWNER',
    })
    expect(await projectSlackDestination(db, projectId, null)).toBeNull()
    await db.delete(schema.slackWorkspaces).where(eq(schema.slackWorkspaces.teamId, teamId))
  })
})
