import { inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { MeetingOrigin } from '../../shared/meetings'
import type { DeliveryRequest } from 'loopzero-gateway'
import { listBots } from '../bots/store'
import type { RoutineDeliveryRequest } from '../bots/routine-delivery'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { deliverMeeting, type MeetingDeliveryDeps } from './delivery'
import { runMeeting, type EngineDeps } from './engine'
import {
  mirrorSlackTurns,
  slackMirror,
  type SlackMirrorDeps,
  type SlackMirrorPost,
} from './slack-mirror'
import { startMeeting } from './start'
import { fakeRun, testPackDeps, validScript } from './test-kit'

const url = process.env.DATABASE_URL
const ORIGIN = 'https://panel.example'

/**
 * A Slack that keeps every post. A direct message to a user lands in that user's `D` conversation,
 * except one sent under a bot's name and face: like the real Slack, it lands in a conversation of
 * its own that the app cannot reply in, so a thread under it is refused with `channel_not_found`.
 */
function fakeSlack(over: Partial<SlackMirrorDeps> = {}) {
  const posts: (SlackMirrorPost & { ts: string })[] = []
  const logged: string[] = []
  const deps: SlackMirrorDeps = {
    post: async (post) => {
      if (post.channelId === 'D_RENAMED')
        throw new Error('An API error occurred: channel_not_found')
      const ts = `1800.${String(posts.length + 1).padStart(4, '0')}`
      let channelId = post.channelId
      if (post.channelId.startsWith('U')) {
        channelId = post.persona ? 'D_RENAMED' : `D${post.channelId.slice(1)}`
      }
      posts.push({ ...post, channelId, ts })
      return { channelId, ts }
    },
    customize: true,
    slack: async () => ({ platform: 'slack', teamId: 'T9', channelId: 'U_OWNER' }),
    avatarUrl: (bot) => `${ORIGIN}/api/avatars/${bot.handle}.png`,
    origin: ORIGIN,
    log: (line) => void logged.push(line),
    ...over,
  }
  return { deps, posts, logged }
}

/** An outbox that keeps what it was asked to send, and like the real one sends a key once. */
function fakeOutbox() {
  const asked = new Map<string, RoutineDeliveryRequest>()
  return {
    asked,
    outbox: {
      send: async (req: DeliveryRequest, { key }: { key: string }) => {
        if (!asked.has(key)) asked.set(key, req)
      },
    },
  }
}

describe.skipIf(!url)('a meeting mirrored in a Slack thread, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function called(origin: MeetingOrigin, trigger: 'owner' | 'diagnosis' = 'owner') {
    const [project] = await db
      .insert(schema.projects)
      .values({
        name: `mirror ${origin.channel}`,
        siteUrl: `https://mirror-${Date.now()}-${created.length}.example/`,
      })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    const meeting = await startMeeting(
      db,
      {
        projectId: project!.id,
        agenda: 'weekly-diagnosis',
        trigger,
        requestedBy: trigger === 'owner' ? 'owner' : 'cron',
        origin,
        ...(trigger === 'diagnosis' ? { triggerKey: `diagnosis:${Date.now()}` } : {}),
      },
      async () => {},
    )
    return { projectId: project!.id, id: meeting.id }
  }

  function engine(
    slack: SlackMirrorDeps,
    outbox: MeetingDeliveryDeps['outbox'],
    customize = true,
    run: EngineDeps['run'] = fakeRun(validScript()).run,
  ): EngineDeps {
    return {
      run,
      pack: testPackDeps(),
      signal: new AbortController().signal,
      finalAttempt: true,
      retryDelaysMs: [],
      busyDelaysMs: [0, 0],
      origin: ORIGIN,
      mirror: slackMirror(db, slack),
      deliver: (meeting) =>
        deliverMeeting(db, meeting, {
          outbox,
          ownerChatId: null,
          slack: slack.slack,
          origin: ORIGIN,
          log: () => {},
          slackAs: { customize, avatarUrl: slack.avatarUrl },
        }),
    }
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

  it('posts each turn as it is stored, before the synthesis starts', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'slack:T1:C1:1796.00' })
    const slack = fakeSlack()
    const { outbox } = fakeOutbox()
    const valid = validScript()
    let beforeSynthesis = -1
    const { run } = fakeRun((call) => {
      if (call.round === 4) beforeSynthesis = slack.posts.length
      return valid(call)
    })
    await runMeeting(db, id, engine(slack.deps, outbox, true, run))
    // The header, then three readings, three idea turns and three critiques.
    expect(beforeSynthesis).toBe(10)
  })

  it('posts each turn once in the thread it was called from, under the bot name, even when run twice', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'slack:T1:C1:1796.01' })
    const slack = fakeSlack()
    const { outbox } = fakeOutbox()
    await runMeeting(db, id, engine(slack.deps, outbox))
    const once = slack.posts.length
    await runMeeting(db, id, engine(slack.deps, outbox))
    await mirrorSlackTurns(db, id, slack.deps)

    expect(slack.posts).toHaveLength(once)
    expect(slack.posts.every((p) => p.teamId === 'T1' && p.channelId === 'C1')).toBe(true)
    expect(slack.posts.every((p) => p.threadTs === '1796.01')).toBe(true)
    const [header, ...turns] = slack.posts
    expect(header!.persona?.username).toBe('Gauge')
    expect(header!.text).toContain('*Meeting: weekly diagnosis*')
    expect(header!.text).toContain(`${ORIGIN}/meetings?project=`)
    const stored = await db
      .select()
      .from(schema.meetingTurns)
      .where(inArray(schema.meetingTurns.meetingId, [id]))
    // Every turn but the synthesis, which the closing message carries.
    expect(turns).toHaveLength(stored.filter((t) => t.round !== 4).length)
    const atlas = turns.find((p) => p.persona?.username === 'Atlas')
    expect(atlas?.persona?.iconUrl).toBe(`${ORIGIN}/api/avatars/atlas.png`)
    expect(atlas?.text).toContain('Visits were *49* against *70* before.')
  })

  it('closes the thread from the convener, with the actions and the queue link, once', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'slack:T1:C1:1796.02' })
    const slack = fakeSlack()
    const { outbox, asked } = fakeOutbox()
    await runMeeting(db, id, engine(slack.deps, outbox))
    await runMeeting(db, id, engine(slack.deps, outbox))

    expect([...asked.keys()]).toEqual([`meeting:${id}:summary:0`])
    const closing = asked.get(`meeting:${id}:summary:0`)!
    expect(closing.channel).toEqual({ id: 'T1/C1', type: 'thread', topicId: '1796.02' })
    expect(closing.slackMrkdwn?.username).toBe('Gauge')
    expect(closing.text).toContain('1. *Run an SEO audit of the pricing page*, @atlas')
    expect(closing.text).toContain('*49* → *60*')
    expect(closing.text).toContain(`Approve or skip each one in the queue: ${ORIGIN}/queue`)
  })

  it("opens an automatic meeting's thread in the owner's direct messages, under its header", async () => {
    const { id } = await called({ channel: 'cron', chatKey: null }, 'diagnosis')
    const slack = fakeSlack()
    const { outbox, asked } = fakeOutbox()
    await runMeeting(db, id, engine(slack.deps, outbox))

    const [header, ...turns] = slack.posts
    expect(header).toMatchObject({ teamId: 'T9', channelId: 'D_OWNER', threadTs: null })
    expect(turns.length).toBeGreaterThan(0)
    expect(turns.every((p) => p.channelId === 'D_OWNER' && p.threadTs === header!.ts)).toBe(true)
    expect(asked.get(`meeting:${id}:summary:0`)?.channel).toEqual({
      id: 'T9/D_OWNER',
      type: 'thread',
      topicId: header!.ts,
    })
  })

  it("posts in the owner's direct messages as the app, each message opening with the bot name", async () => {
    const { id } = await called({ channel: 'cron', chatKey: null }, 'diagnosis')
    const slack = fakeSlack()
    const { outbox, asked } = fakeOutbox()
    await runMeeting(db, id, engine(slack.deps, outbox))

    expect(slack.logged).toEqual([])
    expect(slack.posts.every((p) => p.persona === undefined)).toBe(true)
    expect(slack.posts[0]!.text.startsWith('*Gauge*: ')).toBe(true)
    expect(asked.get(`meeting:${id}:summary:0`)?.slackMrkdwn).toEqual({})
  })

  it('tries a turn Slack refused again when the next turn is stored, posting each turn once', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'slack:T1:C1:1796.03' })
    const slack = fakeSlack()
    let calls = 0
    const flaky: SlackMirrorDeps = {
      ...slack.deps,
      post: async (post) => {
        calls += 1
        // The first turn after the header is refused once.
        if (calls === 2) throw new Error('ratelimited')
        return slack.deps.post(post)
      },
    }
    const { outbox } = fakeOutbox()
    await runMeeting(db, id, engine(flaky, outbox))

    expect(JSON.parse(slack.logged[0]!)).toMatchObject({
      event: 'meeting_slack_post_failed',
      meetingId: id,
      message: 'ratelimited',
    })
    const stored = await db
      .select()
      .from(schema.meetingTurns)
      .where(inArray(schema.meetingTurns.meetingId, [id]))
    expect(slack.posts).toHaveLength(1 + stored.filter((t) => t.round !== 4).length)
    const keyed = await db
      .select({ ts: schema.meetingSlackPosts.ts })
      .from(schema.meetingSlackPosts)
      .where(inArray(schema.meetingSlackPosts.meetingId, [id]))
    expect(keyed.map((k) => k.ts).sort()).toEqual(slack.posts.map((p) => p.ts).sort())
  })

  it('posts nothing for a meeting called on the panel', async () => {
    const { id } = await called({ channel: 'panel', chatKey: null })
    const slack = fakeSlack()
    const { outbox, asked } = fakeOutbox()
    await runMeeting(db, id, engine(slack.deps, outbox))
    expect(slack.posts).toEqual([])
    expect(asked.size).toBe(0)
  })

  it('opens each message with the bot name in bold when the app cannot post as the bot', async () => {
    const { id } = await called({ channel: 'group', chatKey: 'slack:T1:C1:1796.04' })
    const slack = fakeSlack({ customize: false })
    const { outbox, asked } = fakeOutbox()
    await runMeeting(db, id, engine(slack.deps, outbox, false))

    expect(slack.posts.every((p) => p.persona === undefined)).toBe(true)
    expect(slack.posts[0]!.text.startsWith('*Gauge*: ')).toBe(true)
    expect(slack.posts.some((p) => p.text.startsWith('*Atlas*: '))).toBe(true)
    const closing = asked.get(`meeting:${id}:summary:0`)!
    expect(closing.slackMrkdwn).toEqual({})
    expect(closing.text.startsWith('*Gauge*: ')).toBe(true)
  })
})
