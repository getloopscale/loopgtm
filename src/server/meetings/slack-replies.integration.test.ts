import { eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { answerQuestion, runMeeting, type EngineDeps } from './engine'
import { slackMirror, type SlackMirrorDeps, type SlackMirrorPost } from './slack-mirror'
import { routeSlackReply, type SlackReply, type SlackReplyDeps } from './slack-replies'
import { startMeeting } from './start'
import { fakeRun, testPackDeps, validScript } from './test-kit'

const url = process.env.DATABASE_URL
const OWNER = 'U_OWNER'

describe.skipIf(!url)("the owner's replies in a meeting's Slack thread, in Postgres", () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []
  let thread = 0

  /** A meeting called from a Slack thread of its own, so the tests never share a thread. */
  async function called() {
    thread += 1
    const threadTs = `${Date.now()}.${thread}`
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'replies', siteUrl: `https://replies-${threadTs}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    const meeting = await startMeeting(
      db,
      {
        projectId: project!.id,
        agenda: 'weekly-diagnosis',
        trigger: 'owner',
        requestedBy: 'owner',
        origin: { channel: 'group', chatKey: `slack:T1:C1:${threadTs}` },
      },
      async () => {},
    )
    return { projectId: project!.id, id: meeting.id, threadTs }
  }

  /** Marks a meeting as mirrored in its thread, as its header does. */
  async function mirrored(id: string, threadTs: string) {
    await db
      .update(schema.meetings)
      .set({ slackThread: { teamId: 'T1', channelId: 'C1', threadTs } })
      .where(eq(schema.meetings.id, id))
  }

  const reply = (threadTs: string, text: string, over: Partial<SlackReply> = {}): SlackReply => ({
    teamId: 'T1',
    channelId: 'C1',
    threadTs,
    ts: `${Date.now()}.${Math.random().toString().slice(2, 8)}`,
    userId: OWNER,
    text,
    ...over,
  })

  function replyDeps(over: Partial<SlackReplyDeps> = {}) {
    const said: string[] = []
    const logged: string[] = []
    const questions: string[] = []
    const deps: SlackReplyDeps = {
      ownerId: OWNER,
      onQuestion: async (messageId) => void questions.push(messageId),
      say: async (text) => void said.push(text),
      log: (line) => void logged.push(line),
      ...over,
    }
    return { deps, said, logged, questions }
  }

  const messagesOf = (id: string) =>
    db.select().from(schema.meetingMessages).where(eq(schema.meetingMessages.meetingId, id))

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

  it('stores the owner reply as an owner message, and posts the @atlas answer back in the thread', async () => {
    const { id, threadTs } = await called()
    const posts: SlackMirrorPost[] = []
    const slack: SlackMirrorDeps = {
      post: async (post) => {
        posts.push(post)
        return { channelId: post.channelId, ts: `1900.${posts.length}` }
      },
      customize: true,
      slack: async () => null,
      avatarUrl: (bot) => `https://p.example/${bot.handle}.png`,
      origin: 'https://p.example',
      log: () => {},
    }
    const deps = (run: EngineDeps['run']): EngineDeps => ({
      run,
      pack: testPackDeps(),
      signal: new AbortController().signal,
      finalAttempt: true,
      retryDelaysMs: [],
      busyDelaysMs: [0, 0],
      mirror: slackMirror(db, slack),
    })
    const valid = validScript()
    const fake = fakeRun(async (call) => {
      if (call.round === 1 && call.handle === 'gauge') {
        const owner = replyDeps({
          onQuestion: async (messageId) => {
            await answerQuestion(db, messageId, deps(fake.run))
          },
        })
        expect(await routeSlackReply(db, reply(threadTs, '@atlas which pages?'), owner.deps)).toBe(
          'meeting',
        )
      }
      return valid(call)
    })

    await runMeeting(db, id, deps(fake.run))

    const [message] = await messagesOf(id)
    expect(message).toMatchObject({ text: '@atlas which pages?', mentions: ['atlas'] })
    expect(message!.sourceKey).toMatch(/^slack:/)
    const answer = posts.find((p) => p.text.startsWith('> @atlas which pages?\n'))
    expect(answer).toMatchObject({ teamId: 'T1', channelId: 'C1', threadTs })
    expect(answer!.persona?.username).toBe('Atlas')
    expect(answer!.text).toContain('*49*')
  })

  it('stores a reply Slack delivered twice once', async () => {
    const { id, threadTs } = await called()
    await mirrored(id, threadTs)
    const once = reply(threadTs, 'Focus on the pricing page.')

    await routeSlackReply(db, once, replyDeps().deps)
    await routeSlackReply(db, once, replyDeps().deps)

    expect(await messagesOf(id)).toHaveLength(1)
  })

  it('refuses a fourth question politely in the thread, and stores nothing for it', async () => {
    const { id, threadTs } = await called()
    await mirrored(id, threadTs)
    const owner = replyDeps()
    for (const text of ['@atlas why?', '@relay when?', '@gauge how?']) {
      await routeSlackReply(db, reply(threadTs, text), owner.deps)
    }

    const outcome = await routeSlackReply(db, reply(threadTs, '@atlas and now?'), owner.deps)

    expect(outcome).toBe('meeting')
    expect(owner.questions).toHaveLength(3)
    expect(owner.said).toHaveLength(1)
    expect(owner.said[0]).toMatch(/^Sorry, I cannot take that one\. .*3 questions/)
    expect(await messagesOf(id)).toHaveLength(3)
  })

  it('leaves a reply from anyone but the owner out of the meeting, with a log line', async () => {
    const { id, threadTs } = await called()
    await mirrored(id, threadTs)
    const owner = replyDeps()

    const outcome = await routeSlackReply(
      db,
      reply(threadTs, '@atlas can I ask too?', { userId: 'U_GUEST' }),
      owner.deps,
    )

    expect(outcome).toBe('meeting')
    expect(await messagesOf(id)).toEqual([])
    expect(owner.questions).toEqual([])
    expect(JSON.parse(owner.logged[0]!)).toMatchObject({
      event: 'meeting_slack_reply_ignored',
      meetingId: id,
      userId: 'U_GUEST',
      reason: 'not_the_owner',
    })
  })

  it('hands a reply after the meeting closed back to the team chat', async () => {
    const { id, threadTs } = await called()
    await mirrored(id, threadTs)
    await db
      .update(schema.meetings)
      .set({ state: 'closed', finishedAt: new Date() })
      .where(eq(schema.meetings.id, id))

    const outcome = await routeSlackReply(db, reply(threadTs, 'Thanks, team.'), replyDeps().deps)

    expect(outcome).toBe('not_meeting')
    expect(await messagesOf(id)).toEqual([])
  })
})
