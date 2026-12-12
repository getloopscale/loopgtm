import { and, asc, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { MEETING_AGENDAS, type MeetingAgenda } from '../../shared/meetings'
import { listBots } from '../bots/store'
import type { Database } from '../db'
import * as schema from '../db/schema'
import { runMeeting } from './engine'
import { AgendaPreconditionError, startMeeting, type StartMeetingInput } from './start'
import { evalWorld } from '../analysis/eval/fixture'
import { MetricUnavailableError } from '../analysis/catalog'
import { competitorsResult } from './pack/competitors'
import { projectCompetitors, projectNews } from './pack/sources'
import { fakeRun, packScript, testPackDeps } from './test-kit'

const url = process.env.DATABASE_URL

const LAUNCH_CONTEXT =
  'We launch the invoice reminders feature on our site and on Product Hunt next week.'

describe.skipIf(!url)('the agendas of a meeting, in Postgres', () => {
  let pool: pg.Pool
  let db: Database
  const created: string[] = []
  const DAY = 86_400_000

  async function newProject(name: string) {
    const [project] = await db
      .insert(schema.projects)
      .values({ name, siteUrl: `https://agenda-${Date.now()}-${created.length}.example/` })
      .returning()
    created.push(project!.id)
    await listBots(db, project!.id)
    return project!.id
  }

  /** Makes a project ready for every agenda: something published, the competitors known. */
  async function readyProject(name: string) {
    const projectId = await newProject(name)
    await db.insert(schema.drafts).values({
      projectId,
      agent: 'quill',
      channel: 'x',
      body: 'Late invoices cost you a week of cash.',
      status: 'published',
      publishedAt: new Date(Date.now() - 3 * DAY),
    })
    await db.insert(schema.documents).values({
      projectId,
      kind: 'competitors',
      state: 'ready',
      content: '- **Paydue**: invoice reminders by email.',
    })
    await db.insert(schema.geoProfiles).values({
      projectId,
      brandTerms: ['Acme'],
      competitors: [{ name: 'Paydue', domain: 'paydue.example' }],
    })
    return projectId
  }

  function call(projectId: string, agenda: MeetingAgenda, over: Partial<StartMeetingInput> = {}) {
    return startMeeting(
      db,
      {
        projectId,
        agenda,
        trigger: 'owner',
        requestedBy: 'owner',
        origin: { channel: 'panel', chatKey: null },
        ...over,
      },
      async () => {},
    )
  }

  const seatsOf = async (meetingId: string) =>
    (
      await db
        .select()
        .from(schema.meetingParticipants)
        .where(eq(schema.meetingParticipants.meetingId, meetingId))
        .orderBy(asc(schema.meetingParticipants.position))
    ).map((s) => s.handle)

  const turnOff = (projectId: string, handle: string) =>
    db
      .update(schema.bots)
      .set({ enabled: false })
      .where(and(eq(schema.bots.projectId, projectId), eq(schema.bots.handle, handle)))

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
  })

  afterAll(async () => {
    for (const id of created) await db.delete(schema.projects).where(eq(schema.projects.id, id))
    await pool.end()
  })

  describe('seating', () => {
    const SEATS: Record<MeetingAgenda, string[]> = {
      'weekly-diagnosis': ['gauge', 'atlas', 'relay'],
      'search-and-ai': ['atlas', 'compass', 'quill'],
      'content-brainstorm': ['compass', 'scout', 'quill', 'pixel'],
      'published-review': ['gauge', 'quill', 'compass'],
      launch: ['compass', 'quill', 'pixel', 'relay'],
      competition: ['compass', 'scout', 'atlas'],
    }

    for (const agenda of MEETING_AGENDAS) {
      it(`seats the default stages of ${agenda}`, async () => {
        const projectId = await readyProject(`seats ${agenda}`)
        const meeting = await call(projectId, agenda, {
          ...(agenda === 'launch' ? { context: LAUNCH_CONTEXT } : {}),
        })
        expect(await seatsOf(meeting.id)).toEqual(SEATS[agenda])
      })
    }

    it('goes on with one stage turned off when 2 invitees remain', async () => {
      const projectId = await readyProject('brainstorm without pixel')
      await turnOff(projectId, 'pixel')
      const meeting = await call(projectId, 'content-brainstorm')
      expect(await seatsOf(meeting.id)).toEqual(['compass', 'scout', 'quill'])
    })

    it('refuses when fewer than 2 invitees remain, naming who is off', async () => {
      const projectId = await readyProject('review without quill')
      await turnOff(projectId, 'quill')
      await expect(call(projectId, 'published-review')).rejects.toThrow(/@quill is turned off/)
    })
  })

  describe('the published review', () => {
    it('is refused before any model call when nothing was published in 28 days', async () => {
      const projectId = await newProject('nothing published')
      await db.insert(schema.drafts).values({
        projectId,
        agent: 'quill',
        channel: 'x',
        body: 'An old post.',
        status: 'published',
        publishedAt: new Date(Date.now() - 40 * DAY),
      })
      await expect(call(projectId, 'published-review')).rejects.toThrow(
        'Nothing was published in the last 28 days, so there is nothing to review.',
      )
      const stored = await db
        .select()
        .from(schema.meetings)
        .where(eq(schema.meetings.projectId, projectId))
      expect(stored).toEqual([])
    })
  })

  describe('the launch', () => {
    it('is refused without context of at least 40 characters', async () => {
      const projectId = await readyProject('launch without context')
      const refused = call(projectId, 'launch', { context: 'We launch soon.' })
      await expect(refused).rejects.toThrow(AgendaPreconditionError)
      await expect(call(projectId, 'launch')).rejects.toThrow(/at least 40 characters/)
    })

    it('is refused with a launch date in the past', async () => {
      const projectId = await readyProject('launch in the past')
      await expect(
        call(projectId, 'launch', { context: LAUNCH_CONTEXT, launchDate: '2020-01-01' }),
      ).rejects.toThrow(/2020-01-01 has passed/)
    })

    it('refuses a launch date on another agenda', async () => {
      const projectId = await readyProject('date on a diagnosis')
      await expect(
        call(projectId, 'weekly-diagnosis', { launchDate: '2099-01-01' }),
      ).rejects.toThrow(/only for the launch agenda/)
    })

    it('keeps the launch date on the meeting', async () => {
      const projectId = await readyProject('launch with a date')
      const day = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10)
      const meeting = await call(projectId, 'launch', { context: LAUNCH_CONTEXT, launchDate: day })
      const [row] = await db
        .select()
        .from(schema.meetings)
        .where(eq(schema.meetings.id, meeting.id))
      expect(row?.launchDate).toBe(day)
    })
  })

  describe('the competition', () => {
    it('is refused while the competitors document is not ready, naming the task that writes it', async () => {
      const projectId = await newProject('no competitors document')
      await db.insert(schema.geoProfiles).values({
        projectId,
        brandTerms: ['Acme'],
        competitors: [{ name: 'Paydue', domain: 'paydue.example' }],
      })
      await expect(call(projectId, 'competition')).rejects.toThrow(
        /start_task write-documents competitors/,
      )
    })

    it('is refused while the project has no competitors to follow', async () => {
      const projectId = await newProject('no competitors')
      await db.insert(schema.documents).values({
        projectId,
        kind: 'competitors',
        state: 'ready',
        content: 'No competitor found.',
      })
      await expect(call(projectId, 'competition')).rejects.toThrow(/no competitors/)
    })
  })

  describe('the competitors read from the GEO answers', () => {
    it('counts the latest answer of each prompt and assistant per competitor', async () => {
      const projectId = await readyProject('competitors from geo')
      const [prompt] = await db
        .insert(schema.geoPrompts)
        .values({ projectId, prompt: 'best invoice reminder tool' })
        .returning()
      await db.insert(schema.geoAnswers).values([
        {
          promptId: prompt!.id,
          engine: 'chatgpt',
          askedAt: new Date(Date.now() - 2 * DAY),
          domainCited: false,
          brandMentioned: false,
          competitorsCited: [],
        },
        {
          promptId: prompt!.id,
          engine: 'chatgpt',
          askedAt: new Date(Date.now() - DAY),
          domainCited: true,
          brandMentioned: true,
          competitorsCited: ['Paydue'],
        },
      ])
      const result = competitorsResult(await projectCompetitors(db, projectId))
      expect(result.rows).toEqual([
        { name: expect.stringContaining('(this site)'), cited: 1, mentioned: 1 },
        { name: 'Paydue', cited: 1, mentioned: 0 },
      ])
    })
  })

  describe('a content brainstorm', () => {
    it('leaves the news out with why while the content strategy is not written', async () => {
      const projectId = await newProject('no strategy for the news')
      await expect(projectNews(db, projectId)).rejects.toThrow(MetricUnavailableError)
      await expect(projectNews(db, projectId)).rejects.toThrow(/content strategy/)
    })

    it('reads the content strategy as context in every prompt, and stores it with the meeting', async () => {
      const projectId = await readyProject('brainstorm with a plan')
      const meeting = await call(projectId, 'content-brainstorm')
      const { run, calls } = fakeRun(
        packScript({ critiqued: 'compass', fallback: 'scout', owner: 'quill' }),
      )
      await runMeeting(db, meeting.id, {
        run,
        pack: testPackDeps({
          metrics: evalWorld(new Date()).sources,
          document: async (kind) =>
            kind === 'content-strategy'
              ? { state: 'ready', content: 'Plan: one guide a week on late payments.', error: null }
              : null,
        }),
        signal: new AbortController().signal,
        finalAttempt: true,
        retryDelaysMs: [],
        busyDelaysMs: [0, 0],
      })
      const [row] = await db
        .select()
        .from(schema.meetings)
        .where(eq(schema.meetings.id, meeting.id))
      expect(row?.state).toBe('closed')
      expect(row?.documents.map((d) => d.kind)).toEqual(['content-strategy'])
      expect(calls.length).toBeGreaterThan(0)
      for (const c of calls) expect(c.message).toContain('Plan: one guide a week on late payments.')
    })
  })
})
