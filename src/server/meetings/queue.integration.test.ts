import { and, asc, eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { MEETING_CHANNEL } from '../../shared/meetings'
import { publishedByDay, publishedByWeek } from '../analytics/published'
import { listMessages, type BotRun } from '../bots/conversation'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { publishGate } from '../queue/rules'
import {
  approveForAutopilot,
  calendarItems,
  decideDraft,
  DecisionError,
  publishDraft,
} from '../queue/store'
import { runMeeting } from './engine'
import { meetingPublisher, runMeetingAction, type ActionQueue } from './publisher'
import { startMeeting } from './start'
import { fakeRun, fiveActions, testPackDeps, validScript } from './test-kit'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('meeting action cards in the approval queue', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  /** A project whose weekly diagnosis closed with five actions: three cards, two held. */
  async function closedMeeting(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://meeting-queue-${Date.now()}-${created.length}.example/` })
      .returning()
    const projectId = project!.id
    created.push(projectId)
    await listBots(db, projectId)
    const meeting = await startMeeting(
      db,
      {
        projectId,
        agenda: 'weekly-diagnosis',
        trigger: 'owner',
        requestedBy: 'owner',
        origin: { channel: 'panel', chatKey: null },
      },
      async () => {},
    )
    await runMeeting(db, meeting.id, {
      run: fakeRun(validScript(fiveActions())).run,
      pack: testPackDeps(),
      signal: new AbortController().signal,
      finalAttempt: true,
      retryDelaysMs: [],
      origin: 'https://panel.test',
    })
    const actions = await db
      .select()
      .from(schema.meetingActions)
      .where(eq(schema.meetingActions.meetingId, meeting.id))
      .orderBy(asc(schema.meetingActions.rank))
    const cards = await db
      .select()
      .from(schema.drafts)
      .where(
        and(eq(schema.drafts.projectId, projectId), eq(schema.drafts.channel, MEETING_CHANNEL)),
      )
    const cardOf = (rank: number) => cards.find((c) => c.id === actions[rank - 1]!.draftId)!
    return { projectId, meetingId: meeting.id, actions, cards, cardOf }
  }

  function recorder() {
    const jobs: { kind: string; key: string; input: unknown }[] = []
    const queue: ActionQueue = {
      task: async (projectId, task, kinds, opts) => {
        jobs.push({
          kind: 'task',
          key: opts.idempotencyKey ?? '',
          input: { projectId, task, kinds },
        })
        return { jobId: `task-${jobs.length}` }
      },
      handoff: async (input, opts) => {
        jobs.push({ kind: 'handoff', key: opts.idempotencyKey, input })
        return { jobId: `handoff-${jobs.length}` }
      },
    }
    return { jobs, queue }
  }

  const actionOf = async (id: string) =>
    (await db.select().from(schema.meetingActions).where(eq(schema.meetingActions.id, id)))[0]!
  const cardRow = async (id: string) =>
    (await db.select().from(schema.drafts).where(eq(schema.drafts.id, id)))[0]!
  const noQueue = async () => {}

  async function approveAndPublish(cardId: string, queue: ActionQueue) {
    const approved = await decideDraft(db, noQueue, cardId, { action: 'approve' })
    const publish = meetingPublisher({ db: () => db, origin: () => 'https://panel.test', queue })
    return publishDraft(db, cardId, approved!.version, (row) =>
      publish({ ...row, attempt: row.publishAttempts }),
    )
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

  it('approves every meeting card for now, with no gap between them', async () => {
    const { cardOf } = await closedMeeting('no gap')
    const first = await decideDraft(db, noQueue, cardOf(1).id, { action: 'approve' })
    const second = await decideDraft(db, noQueue, cardOf(2).id, { action: 'approve' })
    expect([first?.status, second?.status]).toEqual(['approved', 'approved'])
    expect(second?.scheduledFor).toBeNull()
  })

  it("starts the owner's task once, even when the publish runs again", async () => {
    const { cardOf, actions } = await closedMeeting('task once')
    const { jobs, queue } = recorder()
    const outcome = await approveAndPublish(cardOf(1).id, queue)
    expect(outcome).toMatchObject({ state: 'published' })
    const card = await cardRow(cardOf(1).id)
    await meetingPublisher({ db: () => db, origin: () => 'https://panel.test', queue })({
      ...card,
      attempt: 2,
    })
    expect(jobs).toEqual([
      {
        kind: 'task',
        key: `meeting-action:${actions[0]!.id}`,
        input: { projectId: card.projectId, task: 'seo-audit', kinds: undefined },
      },
    ])
    const action = await actionOf(actions[0]!.id)
    expect(action.state).toBe('started')
    expect(action.jobId).toBe('task-1')
    const days = (action.deadlineAt!.getTime() - action.startedAt!.getTime()) / 86_400_000
    expect(Math.round(days)).toBe(action.deadlineDays)
  })

  it('links the published card to the action on the meeting page', async () => {
    const { cardOf, actions, projectId, meetingId } = await closedMeeting('link')
    const outcome = await approveAndPublish(cardOf(1).id, recorder().queue)
    expect(outcome).toEqual({
      state: 'published',
      externalUrl: `https://panel.test/meetings?project=${projectId}&meeting=${meetingId}#action-${actions[0]!.id}`,
    })
  })

  it('queues a hand-off kickoff for the owner bot under the action key', async () => {
    const { cardOf, actions } = await closedMeeting('handoff queued')
    const { jobs, queue } = recorder()
    await approveAndPublish(cardOf(2).id, queue)
    expect(jobs).toEqual([
      {
        kind: 'handoff',
        key: `meeting-action:${actions[1]!.id}`,
        input: { actionId: actions[1]!.id },
      },
    ])
  })

  it('makes the owner bot answer the brief in its conversation, as a hand-off from the convener', async () => {
    const { actions, projectId } = await closedMeeting('handoff answered')
    const run: BotRun = vi.fn(async () => 'Queued three X posts on the pricing page.')
    await runMeetingAction(db, actions[1]!.id, { run })
    const messages = await listMessages(db, projectId, 'quill')
    expect(messages.map((m) => [m.role, m.channel, m.fromHandle])).toEqual([
      ['owner', 'handoff', 'gauge'],
      ['bot', 'handoff', null],
    ])
    expect(messages[0]!.text).toContain('Write three X posts on the new pricing page.')
    expect(messages[1]!.text).toBe('Queued three X posts on the pricing page.')
  })

  it('marks the action skipped with the reason when its card is skipped', async () => {
    const { cardOf, actions } = await closedMeeting('skip')
    await decideDraft(db, noQueue, cardOf(1).id, { action: 'skip', reason: 'Not this month' })
    expect(await actionOf(actions[0]!.id)).toMatchObject({
      state: 'skipped',
      stateReason: 'Not this month',
    })
  })

  it('refuses to edit a meeting card', async () => {
    const { cardOf } = await closedMeeting('edit')
    const error = await decideDraft(db, noQueue, cardOf(1).id, {
      action: 'edit',
      body: 'Something else',
    }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(DecisionError)
    expect(String(error)).toContain('cannot be edited')
  })

  it('is never approved by the autopilot', async () => {
    const { cardOf, projectId } = await closedMeeting('autopilot')
    await db
      .update(schema.projects)
      .set({ autopilot: true })
      .where(eq(schema.projects.id, projectId))
    const approved = await approveForAutopilot(db, noQueue)
    expect(approved).not.toContain(cardOf(1).id)
    expect((await cardRow(cardOf(1).id)).status).toBe('draft')
  })

  it('is refused by the publish gate when the autopilot approved it', () => {
    const gate = publishGate({
      status: 'approved',
      agent: 'atlas',
      channel: MEETING_CHANNEL,
      scheduledFor: null,
      approvedBy: 'autopilot:atlas',
      version: 1,
    })
    expect(gate).toEqual({ allowed: false, reason: 'only a person can approve a meeting card' })
  })

  it('counts as published nowhere and stays off the calendar', async () => {
    const { cardOf, projectId } = await closedMeeting('not published')
    await approveAndPublish(cardOf(1).id, recorder().queue)
    expect((await cardRow(cardOf(1).id)).status).toBe('published')
    const today = new Date().toISOString().slice(0, 10)
    expect(await publishedByDay(db, projectId, today, today)).toEqual([])
    expect(await publishedByWeek(db, projectId, today)).toEqual([])
    const now = Date.now()
    const calendar = await calendarItems(db, new Date(now - 86_400_000), new Date(now + 86_400_000))
    expect(calendar.filter((c) => c.projectId === projectId)).toEqual([])
  })

  it('fails the card and the action when the owner bot is turned off', async () => {
    const { cardOf, actions, projectId } = await closedMeeting('owner off')
    await db
      .update(schema.bots)
      .set({ enabled: false })
      .where(and(eq(schema.bots.projectId, projectId), eq(schema.bots.handle, 'quill')))
    const { jobs, queue } = recorder()
    const outcome = await approveAndPublish(cardOf(2).id, queue)
    expect(outcome).toEqual({ state: 'failed', reason: '@quill is turned off' })
    expect(jobs).toEqual([])
    expect(await actionOf(actions[1]!.id)).toMatchObject({
      state: 'failed',
      stateReason: '@quill is turned off',
    })
  })
})
