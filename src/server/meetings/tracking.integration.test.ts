import { and, asc, eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MEETING_CHANNEL } from '../../shared/meetings'
import { MetricUnavailableError } from '../analysis/catalog'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { addDraft } from '../queue/store'
import { fileActionResponse } from '../routes/projects/[id]/meetings/[meetingId]/actions/[actionId]/file'
import { CARD_EXPIRED, expireWaitingCards, QUEUE_FULL } from './actions'
import { MAX_WAITING_MEETING_CARDS } from './caps'
import { runMeeting } from './engine'
import { failStalledMeetings, startMeeting } from './start'
import { readMeeting } from './store'
import { fakeRun, fiveActions, testOverview, testPackDeps, validScript } from './test-kit'
import { TRACK_GRACE_DAYS, trackTargets } from './tracking'

const url = process.env.DATABASE_URL
const DAY = 86_400_000

describe.skipIf(!url)('following the targets of meeting actions, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://meeting-track-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  /** A closed weekly diagnosis of `projectId` with five actions: up to three cards, the rest held. */
  async function closedMeeting(projectId: string) {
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
    return meeting.id
  }

  const actionsOf = (meetingId: string) =>
    db
      .select()
      .from(schema.meetingActions)
      .where(eq(schema.meetingActions.meetingId, meetingId))
      .orderBy(asc(schema.meetingActions.rank))
  const actionOf = async (id: string) =>
    (await db.select().from(schema.meetingActions).where(eq(schema.meetingActions.id, id)))[0]!
  const readingsOf = (actionId: string) =>
    db
      .select()
      .from(schema.meetingActionReadings)
      .where(eq(schema.meetingActionReadings.actionId, actionId))
  const cardsOf = (projectId: string) =>
    db
      .select()
      .from(schema.drafts)
      .where(
        and(eq(schema.drafts.projectId, projectId), eq(schema.drafts.channel, MEETING_CHANNEL)),
      )

  /** The first action of a new meeting, started with its deadline `deadlineInDays` after `now`. */
  async function startedAction(name: string, now: Date, deadlineInDays: number) {
    const projectId = await newProject(name)
    const meetingId = await closedMeeting(projectId)
    const [action] = await actionsOf(meetingId)
    await db
      .update(schema.meetingActions)
      .set({
        state: 'started',
        startedAt: new Date(now.getTime() - 14 * DAY),
        deadlineAt: new Date(now.getTime() + deadlineInDays * DAY),
      })
      .where(eq(schema.meetingActions.id, action!.id))
    return { projectId, meetingId, actionId: action!.id }
  }

  /** Pack sources whose last 7 days hold `7 × lastDaily` visits. */
  const visitsOf = (lastDaily: number) => () =>
    testPackDeps({ overview: async () => testOverview(lastDaily) })

  /** Follows only the given project's actions, so other tests' rows do not change the counts. */
  const track = (projectId: string, now: Date, deps: ReturnType<typeof visitsOf>) =>
    trackTargets(db, {
      now,
      deps: (id) =>
        id === projectId
          ? deps()
          : testPackDeps({
              overview: async () => {
                throw new MetricUnavailableError('another test project')
              },
            }),
    })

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

  describe('the daily read', () => {
    it('stores one reading per action per day, and a second run the same day changes nothing', async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, actionId } = await startedAction('daily read', now, 5)
      await track(projectId, now, visitsOf(8))
      await track(projectId, new Date(now.getTime() + 3_600_000), visitsOf(12))
      expect((await readingsOf(actionId)).map((r) => [r.day, r.value])).toEqual([
        ['2026-12-14', 56],
      ])
      const action = await actionOf(actionId)
      expect(action.currentValue).toBe(56)
      expect(action.outcome).toBeNull()
    })

    it('adds the next day as a second reading', async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, actionId } = await startedAction('two days', now, 5)
      await track(projectId, now, visitsOf(8))
      await track(projectId, new Date(now.getTime() + DAY), visitsOf(9))
      expect((await readingsOf(actionId)).map((r) => r.value).sort()).toEqual([56, 63])
    })
  })

  describe('after the deadline', () => {
    it('is a hit when visits are at or above the target', async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, actionId } = await startedAction('hit', now, -1)
      await track(projectId, now, visitsOf(9))
      expect(await actionOf(actionId)).toMatchObject({ outcome: 'hit', currentValue: 63 })
    })

    it('is a miss when visits are below the target', async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, actionId } = await startedAction('miss', now, -1)
      await track(projectId, now, visitsOf(8))
      expect(await actionOf(actionId)).toMatchObject({ outcome: 'miss', currentValue: 56 })
    })

    it(`is unknown with the reason when the source is still missing ${TRACK_GRACE_DAYS} days after`, async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, actionId } = await startedAction('unknown', now, -TRACK_GRACE_DAYS)
      const blind = () =>
        testPackDeps({
          overview: async () => {
            throw new MetricUnavailableError('Cloudflare Web Analytics is not configured.')
          },
        })
      await track(projectId, now, blind)
      const action = await actionOf(actionId)
      expect(action.outcome).toBe('unknown')
      expect(action.outcomeReason).toContain('Cloudflare Web Analytics is not configured.')
    })

    it('waits for a missing source during the grace days', async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, actionId } = await startedAction('grace', now, -1)
      const blind = () =>
        testPackDeps({
          overview: async () => {
            throw new MetricUnavailableError('Cloudflare Web Analytics is not configured.')
          },
        })
      await track(projectId, now, blind)
      expect((await actionOf(actionId)).outcome).toBeNull()
    })

    it('shows the tracked value, its readings and the outcome on the meeting page', async () => {
      const now = new Date('2026-12-14T07:00:00Z')
      const { projectId, meetingId, actionId } = await startedAction('page', now, -1)
      await track(projectId, now, visitsOf(9))
      const view = await readMeeting(db, projectId, meetingId)
      expect(view?.actions.find((a) => a.id === actionId)).toMatchObject({
        currentText: '63',
        readings: [{ day: '2026-12-14', value: 63 }],
        outcome: 'hit',
      })
    })
  })

  describe('the waiting cards', () => {
    it('skips a meeting card that waited 7 days, with why, and its action shows skipped', async () => {
      const projectId = await newProject('expiry')
      const meetingId = await closedMeeting(projectId)
      const [first, second] = await actionsOf(meetingId)
      await db
        .update(schema.drafts)
        .set({ createdAt: new Date(Date.now() - 8 * DAY) })
        .where(eq(schema.drafts.id, first!.draftId!))
      await expireWaitingCards(db, new Date())
      const cards = await cardsOf(projectId)
      expect(cards.find((c) => c.id === first!.draftId)).toMatchObject({
        status: 'skipped',
        skipReason: CARD_EXPIRED,
      })
      expect(cards.find((c) => c.id === second!.draftId)?.status).toBe('draft')
      expect(await actionOf(first!.id)).toMatchObject({
        state: 'skipped',
        stateReason: CARD_EXPIRED,
      })
    })

    it(`holds a new meeting's actions while ${MAX_WAITING_MEETING_CARDS} meeting cards wait`, async () => {
      const projectId = await newProject('queue full')
      for (let i = 0; i < MAX_WAITING_MEETING_CARDS; i++) {
        await addDraft(db, {
          projectId,
          agent: 'atlas',
          channel: MEETING_CHANNEL,
          title: `Waiting action ${i + 1}`,
          body: 'An action of an earlier meeting.',
        })
      }
      const meetingId = await closedMeeting(projectId)
      const actions = await actionsOf(meetingId)
      expect(actions.slice(0, 3).map((a) => [a.state, a.stateReason, a.draftId])).toEqual([
        ['held', QUEUE_FULL, null],
        ['held', QUEUE_FULL, null],
        ['held', QUEUE_FULL, null],
      ])
      expect(await cardsOf(projectId)).toHaveLength(MAX_WAITING_MEETING_CARDS)
    })

    it('files a held action from the page once, however many times it is asked', async () => {
      const projectId = await newProject('file held')
      const meetingId = await closedMeeting(projectId)
      const held = (await actionsOf(meetingId)).find((a) => a.state === 'held')!
      const input = {
        projectId,
        meetingId,
        actionId: held.id,
        origin: 'https://panel.test',
      }
      const first = await fileActionResponse(db, input)
      const second = await fileActionResponse(db, input)
      expect([first.status, second.status]).toEqual([201, 200])
      const { draftId } = await first.json()
      expect((await second.json()).draftId).toBe(draftId)
      const cards = (await cardsOf(projectId)).filter((c) => c.id === draftId)
      expect(cards).toHaveLength(1)
      expect(cards[0]).toMatchObject({ agent: held.ownerHandle, status: 'draft' })
      expect(cards[0]?.body).toContain(`/meetings?project=${projectId}&meeting=${meetingId}`)
      expect(await actionOf(held.id)).toMatchObject({ state: 'proposed', draftId })
    })

    it("answers 404 for an action asked under another project's id", async () => {
      const projectId = await newProject('file owner')
      const other = await newProject('file other')
      const meetingId = await closedMeeting(projectId)
      const held = (await actionsOf(meetingId)).find((a) => a.state === 'held')!
      const res = await fileActionResponse(db, {
        projectId: other,
        meetingId,
        actionId: held.id,
        origin: 'https://panel.test',
      })
      expect(res.status).toBe(404)
    })

    it('answers 409 for a held action of a meeting older than 7 days', async () => {
      const projectId = await newProject('file old')
      const meetingId = await closedMeeting(projectId)
      const held = (await actionsOf(meetingId)).find((a) => a.state === 'held')!
      const res = await fileActionResponse(db, {
        projectId,
        meetingId,
        actionId: held.id,
        origin: 'https://panel.test',
        now: new Date(Date.now() + 8 * DAY),
      })
      expect(res.status).toBe(409)
      expect((await res.json()).message).toContain('7 days old')
    })
  })

  it('fails a meeting stuck in running for 30 minutes with "stopped moving"', async () => {
    const projectId = await newProject('stalled')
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
    await db
      .update(schema.meetings)
      .set({ state: 'running', updatedAt: new Date(Date.now() - 31 * 60_000) })
      .where(eq(schema.meetings.id, meeting.id))
    await failStalledMeetings(db, new Date())
    const [row] = await db.select().from(schema.meetings).where(eq(schema.meetings.id, meeting.id))
    expect(row?.state).toBe('failed')
    expect(row?.error).toContain('stopped moving')
  })
})
