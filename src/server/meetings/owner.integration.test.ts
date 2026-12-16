import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { endMeetingResponse } from '../routes/projects/[id]/meetings/[meetingId]/end'
import { dismissIdeaResponse } from '../routes/projects/[id]/meetings/[meetingId]/ideas/[ideaId]/dismiss'
import { ownerMessageResponse } from '../routes/projects/[id]/meetings/[meetingId]/messages'
import { answerQuestion, runMeeting, type EngineDeps } from './engine'
import { dismissIdea, endMeeting, postOwnerMessage } from './owner'
import { startMeeting } from './start'
import { readMeeting } from './store'
import { fakeRun, testAction, testPackDeps, validScript, type FakeCall } from './test-kit'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('the owner in a running meeting, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://owner-${Date.now()}-${created.length}.example/` })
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

  function deps(run: EngineDeps['run']): EngineDeps {
    return {
      run,
      pack: testPackDeps(),
      signal: new AbortController().signal,
      finalAttempt: true,
      retryDelaysMs: [],
      busyDelaysMs: [0, 0],
    }
  }

  const meetingOf = async (id: string) =>
    (await db.select().from(schema.meetings).where(eq(schema.meetings.id, id)))[0]!
  const turnsOf = (id: string) =>
    db.select().from(schema.meetingTurns).where(eq(schema.meetingTurns.meetingId, id))
  const say = (projectId: string, meetingId: string, text: string) =>
    postOwnerMessage(db, { projectId, meetingId, text })
  /** The text of one section of a prompt, from its heading to the next. */
  const section = (prompt: string, heading: string) =>
    prompt.split('\n## ').find((part) => part.startsWith(heading)) ?? ''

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

  describe('a message', () => {
    it('is refused with 409 once the meeting is closed', async () => {
      const projectId = await newProject('closed message')
      const id = await called(projectId)
      await runMeeting(db, id, deps(fakeRun(validScript()).run))
      const response = await ownerMessageResponse(
        db,
        { projectId, meetingId: id, text: 'Thanks, team.' },
        () => {},
      )
      expect(response.status).toBe(409)
      expect(((await response.json()) as { message: string }).message).toContain('closed')
    })

    it('refuses a fourth question with 429, and hands only the three to the answer', async () => {
      const projectId = await newProject('four questions')
      const id = await called(projectId)
      const asked: string[] = []
      const ask = (text: string) =>
        ownerMessageResponse(db, { projectId, meetingId: id, text }, (m) => asked.push(m))
      for (const text of ['@atlas why?', '@relay when?', '@gauge how?']) {
        expect((await ask(text)).status).toBe(201)
      }
      const fourth = await ask('@atlas and now?')
      expect(fourth.status).toBe(429)
      expect(((await fourth.json()) as { message: string }).message).toContain('3 questions')
      expect(asked).toHaveLength(3)
      // A message that asks no one still reaches the table.
      expect((await ask('No more questions, carry on.')).status).toBe(201)
    })

    it('makes exactly one answer turn and one call when the answer runs twice', async () => {
      const projectId = await newProject('one answer')
      const id = await called(projectId)
      const valid = validScript()
      let messageId = ''
      const fake = fakeRun(async (call) => {
        if (call.round === 1 && call.handle === 'gauge') {
          messageId = (await say(projectId, id, '@atlas which pages get the visits?')).message.id
          const twice = await Promise.all([
            answerQuestion(db, messageId, deps(fake.run)),
            answerQuestion(db, messageId, deps(fake.run)),
          ])
          expect(twice.sort()).toEqual(['already', 'answered'])
        }
        return valid(call)
      })
      await runMeeting(db, id, deps(fake.run))
      expect(await answerQuestion(db, messageId, deps(fake.run))).toBe('already')
      const answers = (await turnsOf(id)).filter((t) => t.messageId === messageId)
      expect(answers.map((t) => [t.handle, t.state, t.round])).toEqual([['atlas', 'done', 0]])
      expect(fake.calls.filter((c) => c.round === 0)).toHaveLength(1)
      const [message] = await db
        .select()
        .from(schema.meetingMessages)
        .where(eq(schema.meetingMessages.id, messageId))
      expect(message?.answerTurn).toBe(answers[0]!.id)
      // The answer is paid from the owner's questions: the rounds' budget counts 10 calls.
      expect((await meetingOf(id)).callsUsed).toBe(10)
    })

    it("puts the owner's number in every later prompt as context, and lets a bot repeat it", async () => {
      const projectId = await newProject('owner number')
      const id = await called(projectId)
      const valid = validScript()
      const fake = fakeRun(async (call) => {
        if (call.round === 1 && call.handle === 'gauge') {
          await say(projectId, id, 'The peak of 777 visits was the LinkedIn launch.')
        }
        if (call.round === 2 && call.handle === 'atlas') {
          const [ideas] = valid(call) as [Record<string, unknown>]
          return [{ ...ideas, message: 'Without the 777 visits of the launch, my proposal:' }]
        }
        return valid(call)
      })
      await runMeeting(db, id, deps(fake.run))
      const later = fake.calls.filter((c: FakeCall) => c.round >= 2)
      expect(later.length).toBeGreaterThan(0)
      for (const call of later) {
        expect(section(call.message, 'What the owner wrote')).toContain(
          'The peak of 777 visits was the LinkedIn launch.',
        )
      }
      expect(section(later[0]!.message, 'What the owner wrote')).toContain('not citable')
      const atlas = (await turnsOf(id)).find((t) => t.round === 2 && t.handle === 'atlas')
      expect(atlas?.state).toBe('done')
    })

    it("refuses the owner's number as a baseline, naming the fact's own value", async () => {
      const projectId = await newProject('owner baseline')
      const id = await called(projectId)
      const valid = validScript()
      const fake = fakeRun(async (call) => {
        if (call.round === 1 && call.handle === 'gauge') {
          await say(projectId, id, 'We had 777 visits at the launch.')
        }
        if (call.round === 2 && call.handle === 'atlas') {
          return [
            {
              message: 'Mine:',
              ideas: [
                {
                  title: 'Back to the launch peak',
                  pitch: 'Visits at [[q1.last.visits]] can climb back.',
                  baseline: { fact: 'q1.last.visits', value: 777 },
                  target: 900,
                },
              ],
            },
          ]
        }
        return valid(call)
      })
      await runMeeting(db, id, deps(fake.run))
      const atlas = (await turnsOf(id)).find((t) => t.round === 2 && t.handle === 'atlas')
      expect(atlas?.state).toBe('refused')
      expect(atlas?.error).toContain('baseline q1.last.visits is 49, not 777')
    })
  })

  describe('dismissing an idea', () => {
    it('keeps it out of the synthesis candidates and refuses an action built only from it', async () => {
      const projectId = await newProject('dismiss')
      const id = await called(projectId)
      const valid = validScript()
      let syntheses = 0
      const fake = fakeRun(async (call) => {
        if (call.round === 3 && call.handle === 'gauge') {
          await dismissIdea(db, { projectId, meetingId: id, ideaId: 'atlas-1' })
        }
        if (call.round === 4) {
          syntheses += 1
          return [
            {
              message: 'Visits are at [[q1.last.visits]]; we close with one action.',
              actions: [testAction({ from_ideas: ['atlas-1'] })],
            },
            {
              message: 'Visits are at [[q1.last.visits]]; we close with one action.',
              actions: [testAction({ from_ideas: ['gauge-1'] })],
            },
          ]
        }
        return valid(call)
      })
      await runMeeting(db, id, deps(fake.run))
      expect(syntheses).toBe(1)
      const synthesis = fake.calls.find((c) => c.round === 4)!
      const candidates = section(synthesis.message, 'Ideas on the table')
      expect(candidates).toContain('gauge-1 by @gauge')
      expect(candidates).not.toContain('atlas-1')
      expect(section(synthesis.message, 'Ideas the owner dismissed')).toContain('atlas-1 by @atlas')
      expect((await meetingOf(id)).state).toBe('closed')
      const actions = await db
        .select()
        .from(schema.meetingActions)
        .where(eq(schema.meetingActions.meetingId, id))
      expect(actions).toHaveLength(1)
      const view = await readMeeting(db, projectId, id)
      expect(view?.participants.find((p) => p.handle === 'atlas')?.face).toMatchObject({
        handle: 'atlas',
        preset: true,
      })
      const card = view?.thread
        .flatMap((item) => (item.kind === 'bot' ? item.ideas : []))
        .find((idea) => idea.id === 'atlas-1')
      expect(card?.dismissed).toBe(true)
    })

    it('answers 404 for an idea the meeting does not have', async () => {
      const projectId = await newProject('dismiss unknown')
      const id = await called(projectId)
      const response = await dismissIdeaResponse(db, {
        projectId,
        meetingId: id,
        ideaId: 'atlas-9',
      })
      expect(response.status).toBe(404)
    })
  })

  describe('ending the meeting', () => {
    it('skips round 3 when ended during round 2, and still closes with an action', async () => {
      const projectId = await newProject('end early')
      const id = await called(projectId)
      const valid = validScript()
      const fake = fakeRun(async (call) => {
        if (call.round === 2 && call.handle === 'gauge')
          await endMeeting(db, { projectId, meetingId: id })
        return valid(call)
      })
      await runMeeting(db, id, deps(fake.run))
      expect(fake.calls.map((c) => c.round)).toEqual([1, 1, 1, 2, 2, 2, 4])
      const meeting = await meetingOf(id)
      expect(meeting.state).toBe('closed')
      const actions = await db
        .select()
        .from(schema.meetingActions)
        .where(eq(schema.meetingActions.meetingId, id))
      expect(actions.length).toBeGreaterThanOrEqual(1)
      const view = await readMeeting(db, projectId, id)
      expect(view?.live.stages).toEqual({
        reading: 'done',
        ideas: 'done',
        debate: 'skipped',
        closing: 'done',
      })
      expect(view?.thread.some((item) => item.kind === 'ended')).toBe(true)
    })

    it('answers 409 on a closed meeting', async () => {
      const projectId = await newProject('end closed')
      const id = await called(projectId)
      await runMeeting(db, id, deps(fakeRun(validScript()).run))
      const response = await endMeetingResponse(db, { projectId, meetingId: id })
      expect(response.status).toBe(409)
      const ended = await db
        .select()
        .from(schema.meetings)
        .where(and(eq(schema.meetings.id, id), isNotNull(schema.meetings.endRequestedAt)))
      expect(ended).toEqual([])
    })
  })
})
