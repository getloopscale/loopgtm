import { and, asc, eq, inArray } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MetricUnavailableError } from '../analysis/catalog'
import { listBots } from '../bots/store'
import { NoResultError } from '../models/settle'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { MEETING_CHANNEL } from '../../shared/meetings'
import { runMeeting, type EngineDeps } from './engine'
import { MeetingActiveError, startMeeting } from './start'
import { listMeetings } from './store'
import {
  FAKE_INPUT_TOKENS,
  FAKE_OUTPUT_TOKENS,
  fakeRun,
  fiveActions,
  testAction,
  testPackDeps,
  validScript,
} from './test-kit'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('a meeting of bots, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://meeting-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  async function called(projectId: string) {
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
    return meeting.id
  }

  function deps(run: EngineDeps['run'], over: Partial<EngineDeps> = {}): EngineDeps {
    return {
      run,
      pack: testPackDeps(),
      signal: new AbortController().signal,
      finalAttempt: true,
      retryDelaysMs: [],
      busyDelaysMs: [0, 0],
      ...over,
    }
  }

  const meetingOf = async (id: string) =>
    (await db.select().from(schema.meetings).where(eq(schema.meetings.id, id)))[0]!
  const turnsOf = (id: string) =>
    db
      .select()
      .from(schema.meetingTurns)
      .where(eq(schema.meetingTurns.meetingId, id))
      .orderBy(asc(schema.meetingTurns.round), asc(schema.meetingTurns.handle))
  const actionsOf = (id: string) =>
    db
      .select()
      .from(schema.meetingActions)
      .where(eq(schema.meetingActions.meetingId, id))
      .orderBy(asc(schema.meetingActions.rank))
  const cardsOf = (projectId: string) =>
    db
      .select()
      .from(schema.drafts)
      .where(
        and(eq(schema.drafts.projectId, projectId), eq(schema.drafts.channel, MEETING_CHANNEL)),
      )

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

  it('adds up the tokens the provider reported for every call of the meeting', async () => {
    const projectId = await newProject('tokens')
    const id = await called(projectId)
    await runMeeting(db, id, deps(fakeRun(validScript(fiveActions())).run))
    const meeting = await meetingOf(id)
    expect(meeting.callsUsed).toBe(10)
    expect([meeting.inputTokens, meeting.outputTokens]).toEqual([
      10 * FAKE_INPUT_TOKENS,
      10 * FAKE_OUTPUT_TOKENS,
    ])
  })

  it('makes 3 + 3 + 3 + 1 calls with three bots, stores 10 turns and closes with ranked actions', async () => {
    const projectId = await newProject('three bots')
    const id = await called(projectId)
    const fake = fakeRun(validScript(fiveActions()))
    await runMeeting(db, id, deps(fake.run))
    expect(fake.calls.map((c) => c.round)).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3, 4])
    expect(fake.calls.at(-1)?.handle).toBe('gauge')
    expect(await turnsOf(id)).toHaveLength(10)
    const meeting = await meetingOf(id)
    expect(meeting.state).toBe('closed')
    expect(meeting.callsUsed).toBe(10)
    expect((await actionsOf(id)).map((a) => [a.rank, a.title, a.ice])).toEqual([
      [1, 'First by ICE', 9],
      [2, 'Second by ICE', 8],
      [3, 'Third by ICE', 7],
      [4, 'Fourth by ICE', 5],
      [5, 'Fifth by ICE', 3],
    ])
  })

  it('asks the synthesis for one action per direction that survived the critique', async () => {
    // The first real meeting: Atlas proposed fixing titles, Gauge and Relay both an X post, and
    // the synthesis merged it all into one action. Only the prompt can be checked here; whether a
    // model follows it is not something a fake run can show.
    const projectId = await newProject('two directions')
    const id = await called(projectId)
    const valid = validScript()
    const idea = (title: string) => ({
      message: 'Mine:',
      ideas: [
        {
          title,
          pitch: 'Visits at [[q1.last.visits]] can grow with this change this month.',
          baseline: { fact: 'q1.last.visits', value: 49 },
          target: 60,
        },
      ],
    })
    const critique = (target: string, verdict: 'support' | 'challenge') => ({
      critiques: [{ idea: target, verdict, message: 'Visits at [[q1.last.visits]] back this.' }],
    })
    const fake = fakeRun((call) => {
      if (call.round === 2) {
        return [
          idea(
            call.handle === 'atlas'
              ? 'Fix the titles of pages that already get Google impressions'
              : 'Post on X about the pricing page',
          ),
        ]
      }
      if (call.round === 3) {
        return [
          call.handle === 'atlas'
            ? critique('gauge-1', 'support')
            : call.handle === 'gauge'
              ? critique('atlas-1', 'support')
              : critique('gauge-1', 'challenge'),
        ]
      }
      return valid(call)
    })
    await runMeeting(db, id, deps(fake.run))
    const synthesis = fake.calls.find((c) => c.round === 4)!
    expect(synthesis.system).toContain('one action per direction that survived')
    expect(synthesis.system).toContain('Never merge two directions into one action')
    expect(synthesis.system).toContain('One action is right when only one direction survived')
    expect(synthesis.message).toContain(
      '- atlas-1 by @atlas: Fix the titles of pages that already get Google impressions (supported by @gauge)',
    )
    expect(synthesis.message).toContain(
      '- gauge-1 by @gauge: Post on X about the pricing page (supported by @atlas; challenged by @relay)',
    )
    expect(synthesis.message).toContain(
      '- relay-1 by @relay: Post on X about the pricing page (no critique)',
    )
  })

  it('lists a closed meeting with the number of actions it closed with', async () => {
    const projectId = await newProject('list count')
    const id = await called(projectId)
    await runMeeting(db, id, deps(fakeRun(validScript(fiveActions())).run))
    expect((await listMeetings(db, projectId)).map((m) => [m.id, m.actions])).toEqual([[id, 5]])
  })

  it('stores the pack with the source that was missing and why', async () => {
    const projectId = await newProject('pack missing')
    const id = await called(projectId)
    await runMeeting(db, id, deps(fakeRun(validScript()).run))
    const meeting = await meetingOf(id)
    expect(meeting.packMissing.map((m) => m.source)).toContain('traffic')
    const facts = await db
      .select()
      .from(schema.meetingFacts)
      .where(eq(schema.meetingFacts.meetingId, id))
    expect(facts.find((f) => f.id === 'q1.last.visits')).toMatchObject({
      value: 49,
      trackable: true,
    })
  })

  it('retries a synthesis with no action once, quoting the refusal, then fails loud with no card', async () => {
    const projectId = await newProject('no action')
    const id = await called(projectId)
    const valid = validScript()
    const fake = fakeRun((call) =>
      call.round === 4
        ? [{ message: 'Visits fell to [[q1.last.visits]]; nothing to do this week.', actions: [] }]
        : valid(call),
    )
    await expect(runMeeting(db, id, deps(fake.run))).rejects.toThrow(/actions/)
    const synthesis = fake.calls.filter((c) => c.round === 4)
    expect(synthesis).toHaveLength(2)
    expect(synthesis[1]!.message).toContain('Your submission was refused')
    expect(synthesis[1]!.message).toContain('actions')
    const meeting = await meetingOf(id)
    expect(meeting.state).toBe('failed')
    expect(meeting.error).toContain('actions')
    expect(await cardsOf(projectId)).toEqual([])
  })

  it('closes when the retried synthesis gives an action', async () => {
    const projectId = await newProject('second try')
    const id = await called(projectId)
    const valid = validScript()
    let synthesis = 0
    const fake = fakeRun((call) => {
      if (call.round !== 4) return valid(call)
      synthesis += 1
      return synthesis === 1
        ? [{ message: 'Visits fell to [[q1.last.visits]]; nothing to do.', actions: [] }]
        : valid(call)
    })
    await runMeeting(db, id, deps(fake.run))
    expect((await meetingOf(id)).state).toBe('closed')
    expect(await actionsOf(id)).toHaveLength(1)
  })

  it('keeps a bot refused on every try as a refused turn with its last issue, and closes', async () => {
    const projectId = await newProject('refused bot')
    const id = await called(projectId)
    const valid = validScript()
    const uncited = { message: 'Traffic looks fine this week and nothing needs to change.' }
    const fake = fakeRun((call) =>
      call.round === 1 && call.handle === 'atlas' ? [uncited, uncited] : valid(call),
    )
    await runMeeting(db, id, deps(fake.run))
    const atlas = (await turnsOf(id)).find((t) => t.round === 1 && t.handle === 'atlas')
    expect(atlas).toMatchObject({ state: 'refused' })
    expect(atlas?.error).toContain('cites no fact')
    expect((await meetingOf(id)).state).toBe('closed')
  })

  it('stores the critique turns as budget spent when the budget is gone, and still runs the synthesis', async () => {
    const projectId = await newProject('budget')
    const id = await called(projectId)
    await db.update(schema.meetings).set({ callBudget: 8 }).where(eq(schema.meetings.id, id))
    const fake = fakeRun(validScript())
    await runMeeting(db, id, deps(fake.run))
    expect(fake.calls.map((c) => c.round)).toEqual([1, 1, 1, 2, 2, 2, 4])
    const critiques = (await turnsOf(id)).filter((t) => t.round === 3)
    expect(critiques.map((t) => [t.state, t.error])).toEqual([
      ['refused', 'call budget spent'],
      ['refused', 'call budget spent'],
      ['refused', 'call budget spent'],
    ])
    const meeting = await meetingOf(id)
    expect(meeting.state).toBe('closed')
    expect(meeting.callsUsed).toBe(7)
  })

  it('runs a turn again when the provider was too busy for it, and closes', async () => {
    const projectId = await newProject('overloaded')
    const id = await called(projectId)
    const valid = validScript()
    let busy = true
    const fake = fakeRun((call) => {
      if (call.round === 2 && call.handle === 'relay' && busy) {
        busy = false
        // The ChatGPT provider's answer under load, as a real meeting met it.
        return [
          new Error(
            'Delegation to agent "meeting-r2-relay" failed: Our servers are currently overloaded. Please try again later. (server_is_overloaded)',
          ),
        ]
      }
      return valid(call)
    })
    await runMeeting(db, id, deps(fake.run))
    const relayIdeas = fake.calls.filter((c) => c.round === 2 && c.handle === 'relay')
    expect(relayIdeas).toHaveLength(2)
    const meeting = await meetingOf(id)
    expect(meeting.state).toBe('closed')
    expect(meeting.callsUsed).toBe(11)
    const relay = (await turnsOf(id)).find((t) => t.round === 2 && t.handle === 'relay')
    expect(relay?.state).toBe('done')
  })

  it("never lets a retried turn take the call of a teammate's planned turn", async () => {
    const projectId = await newProject('retry keeps planned turns')
    const id = await called(projectId)
    const valid = validScript()
    let busy = true
    // The first real meeting: one retry in round 2 left Relay's critique with no call.
    const fake = fakeRun((call) => {
      if (call.round === 2 && call.handle === 'gauge' && busy) {
        busy = false
        return [new Error('Our servers are currently overloaded. (server_is_overloaded)')]
      }
      return valid(call)
    })
    await runMeeting(db, id, deps(fake.run))
    const planned = (await turnsOf(id)).filter((t) => t.round <= 3)
    expect(planned.map((t) => [t.round, t.handle, t.state, t.error])).toEqual(
      [1, 2, 3].flatMap((round) =>
        ['atlas', 'gauge', 'relay'].map((handle) => [round, handle, 'done', null]),
      ),
    )
    expect((await meetingOf(id)).state).toBe('closed')
  })

  it('runs a turn again after an empty answer and still gives every planned turn its call', async () => {
    const projectId = await newProject('empty answer retry')
    const id = await called(projectId)
    const valid = validScript()
    let empty = true
    const fake = fakeRun((call) => {
      if (call.round === 1 && call.handle === 'atlas' && empty) {
        empty = false
        return [new NoResultError({ cost: 0, tokens: 0, finishReason: 'stop' })]
      }
      return valid(call)
    })
    await runMeeting(db, id, deps(fake.run, { retryDelaysMs: [0] }))
    const turns = await turnsOf(id)
    expect(turns.filter((t) => t.state !== 'done')).toEqual([])
    expect(turns).toHaveLength(10)
    expect((await meetingOf(id)).callsUsed).toBe(11)
  })

  it('refuses a retry once the spare calls are gone, and only the turn that needed it', async () => {
    const projectId = await newProject('spare calls gone')
    const id = await called(projectId)
    const valid = validScript()
    const tries = new Map<string, number>()
    const overloaded = new Error('Our servers are currently overloaded. (server_is_overloaded)')
    const fake = fakeRun((call) => {
      const key = `${call.round}:${call.handle}`
      const n = (tries.get(key) ?? 0) + 1
      tries.set(key, n)
      // Two retries in round 1 spend the spare calls; the third retry has none left.
      const busy = ['1:atlas', '1:relay', '2:relay'].includes(key) && n === 1
      return busy ? [overloaded] : valid(call)
    })
    await runMeeting(db, id, deps(fake.run))
    const notDone = (await turnsOf(id)).filter((t) => t.state !== 'done')
    expect(notDone.map((t) => [t.round, t.handle, t.state])).toEqual([[2, 'relay', 'refused']])
    expect(notDone[0]?.error).toContain('call budget spent')
    expect(notDone[0]?.error).toContain('server_is_overloaded')
    const meeting = await meetingOf(id)
    expect(meeting.state).toBe('closed')
    expect(meeting.callsUsed).toBe(12)
  })

  it('gives up on a provider that stays too busy and leaves the meeting to the next attempt', async () => {
    const projectId = await newProject('overloaded-twice')
    const id = await called(projectId)
    const valid = validScript()
    const fake = fakeRun((call) =>
      call.round === 2 && call.handle === 'relay'
        ? [new Error('Our servers are currently overloaded. (server_is_overloaded)')]
        : valid(call),
    )
    await expect(runMeeting(db, id, deps(fake.run, { finalAttempt: false }))).rejects.toThrow(
      'server_is_overloaded',
    )
    expect(fake.calls.filter((c) => c.round === 2 && c.handle === 'relay')).toHaveLength(3)
    expect((await meetingOf(id)).state).toBe('running')
  })

  it('does not run stored turns again when a killed job runs again, nor count their calls twice', async () => {
    const projectId = await newProject('resume')
    const id = await called(projectId)
    const valid = validScript()
    const first = fakeRun((call) =>
      call.round === 3 && call.handle === 'relay' ? [new Error('worker killed')] : valid(call),
    )
    await expect(runMeeting(db, id, deps(first.run, { finalAttempt: false }))).rejects.toThrow(
      'worker killed',
    )
    expect((await meetingOf(id)).state).toBe('running')
    expect((await meetingOf(id)).callsUsed).toBe(9)

    const second = fakeRun(valid)
    await runMeeting(db, id, deps(second.run))
    // Relay's critique died with its call spent; the spare calls give it one more.
    expect(second.calls.map((c) => [c.round, c.handle])).toEqual([
      [3, 'relay'],
      [4, 'gauge'],
    ])
    const meeting = await meetingOf(id)
    expect(meeting.callsUsed).toBe(11)
    expect(meeting.state).toBe('closed')
    expect(await turnsOf(id)).toHaveLength(10)
  })

  it('fails at preparing with the reasons and no model call when the pack has no trackable fact', async () => {
    const projectId = await newProject('blind')
    const id = await called(projectId)
    const fake = fakeRun(validScript())
    const blind = testPackDeps({
      overview: async () => {
        throw new MetricUnavailableError('Cloudflare Web Analytics is not configured.')
      },
      queue: async () => {
        throw new MetricUnavailableError('The queue is empty.')
      },
    })
    await expect(runMeeting(db, id, deps(fake.run, { pack: blind }))).rejects.toThrow(
      /no number it can follow/,
    )
    expect(fake.calls).toEqual([])
    const meeting = await meetingOf(id)
    expect(meeting.state).toBe('failed')
    expect(meeting.round).toBe(0)
    expect(meeting.error).toContain('Cloudflare Web Analytics is not configured.')
  })

  it('files at most 3 cards in the meeting channel, each for its owner, and holds the rest', async () => {
    const projectId = await newProject('cards')
    const id = await called(projectId)
    await runMeeting(db, id, deps(fakeRun(validScript(fiveActions())).run))
    const actions = await actionsOf(id)
    const cards = await cardsOf(projectId)
    expect(cards).toHaveLength(3)
    for (const action of actions.slice(0, 3)) {
      const card = cards.find((c) => c.id === action.draftId)
      expect(card).toMatchObject({ agent: action.ownerHandle, status: 'draft' })
      expect(card?.payload).toMatchObject({ meetingId: id, meetingActionId: action.id })
      expect(action.state).toBe('proposed')
    }
    expect(actions.slice(3).map((a) => [a.state, a.stateReason, a.draftId])).toEqual([
      ['held', 'below the top 3 by ICE', null],
      ['held', 'below the top 3 by ICE', null],
    ])
  })

  it('copies the baseline value from the fact, not from the model', async () => {
    const projectId = await newProject('baseline copy')
    const id = await called(projectId)
    const action = testAction({ baseline: { fact: 'q1.last.visits', value: 49.1 } })
    await runMeeting(db, id, deps(fakeRun(validScript([action])).run))
    expect((await actionsOf(id))[0]).toMatchObject({
      baselineValue: 49,
      metricLabel: 'latest visits',
    })
  })

  describe('starting one', () => {
    it('refuses a second start while one is active, naming the active meeting', async () => {
      const projectId = await newProject('active')
      const id = await called(projectId)
      const error = await called(projectId).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(MeetingActiveError)
      expect(String(error)).toContain(id)
    })

    it('fails a meeting that has not moved for 30 minutes when the next one starts', async () => {
      const projectId = await newProject('stale')
      const id = await called(projectId)
      await db
        .update(schema.meetings)
        .set({ updatedAt: new Date(Date.now() - 31 * 60_000) })
        .where(eq(schema.meetings.id, id))
      const next = await called(projectId)
      expect(next).not.toBe(id)
      const stale = await meetingOf(id)
      expect(stale.state).toBe('failed')
      expect(stale.error).toContain('stopped moving')
    })

    it('fails the meeting it could not queue, and says why', async () => {
      const projectId = await newProject('no queue')
      await expect(
        startMeeting(
          db,
          {
            projectId,
            agenda: 'weekly-diagnosis',
            trigger: 'owner',
            requestedBy: 'owner',
            origin: { channel: 'panel', chatKey: null },
          },
          async () => {
            throw new Error('queue down')
          },
        ),
      ).rejects.toThrow('queue down')
      const [meeting] = await db
        .select()
        .from(schema.meetings)
        .where(eq(schema.meetings.projectId, projectId))
      expect(meeting).toMatchObject({ state: 'failed' })
      expect(meeting?.error).toContain('queue down')
    })

    it('seats the convener and the invitees by stage, with a turned off one left out', async () => {
      const projectId = await newProject('seats')
      const id = await called(projectId)
      const seats = await db
        .select()
        .from(schema.meetingParticipants)
        .where(eq(schema.meetingParticipants.meetingId, id))
        .orderBy(asc(schema.meetingParticipants.position))
      expect(seats.map((s) => [s.handle, s.role])).toEqual([
        ['gauge', 'convener'],
        ['atlas', 'guest'],
        ['relay', 'guest'],
      ])
    })

    it('refuses an agenda left with fewer than 2 invitees, naming who is off', async () => {
      const projectId = await newProject('off')
      await db
        .update(schema.bots)
        .set({ enabled: false })
        .where(and(eq(schema.bots.projectId, projectId), eq(schema.bots.handle, 'relay')))
      await expect(called(projectId)).rejects.toThrow(/@relay is turned off/)
    })
  })
})
