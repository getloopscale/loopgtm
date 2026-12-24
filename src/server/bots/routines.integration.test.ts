import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { PooledDatabase } from '../db'
import * as schema from '../db/schema'
import { turnMessage } from './agent'
import { askBot, BotNotFoundError, listMessages, type BotRun } from './conversation'
import {
  createRoutine,
  deleteRoutine,
  dispatchDueRoutines,
  listRoutines,
  RoutineError,
  testRoutine,
  updateRoutine,
} from './routines'
import { runRoutine } from './routine-run'
import { updateBot } from './store'

const url = process.env.DATABASE_URL

describe.skipIf(!url)('bot routines in Postgres', () => {
  let pool: pg.Pool
  let db: PooledDatabase
  let projectId: string
  let otherId: string
  const daily = {
    instruction: 'Send me the three news stories that matter today.',
    schedule: '0 9 * * *',
    timezone: 'UTC',
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const rows = await db
      .insert(schema.projects)
      .values([
        { name: 'Routines', siteUrl: `https://routines-${Date.now()}.example/` },
        { name: 'Other', siteUrl: `https://routines-other-${Date.now()}.example/` },
      ])
      .returning()
    projectId = rows[0]!.id
    otherId = rows[1]!.id
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    if (otherId) await db.delete(schema.projects).where(eq(schema.projects.id, otherId))
    await pool?.end()
  })

  it('keeps a routine on the bot it was given to', async () => {
    const routine = await createRoutine(db, projectId, 'scout', daily)
    const listed = await listRoutines(db, projectId, 'scout')
    expect(listed.map((r) => [r.id, r.instruction, r.schedule, r.enabled])).toContainEqual([
      routine.id,
      daily.instruction,
      '0 9 * * *',
      true,
    ])
    expect(await listRoutines(db, projectId, 'quill')).toEqual([])
  })

  it('refuses a blank instruction and a schedule more often than once an hour', async () => {
    await expect(
      createRoutine(db, projectId, 'scout', { ...daily, instruction: '  ' }),
    ).rejects.toThrow(RoutineError)
    await expect(
      createRoutine(db, projectId, 'scout', { ...daily, schedule: '*/5 * * * *' }),
    ).rejects.toThrow(/at most once an hour/)
  })

  it('says there is no such bot for an unknown handle', async () => {
    await expect(createRoutine(db, projectId, 'ghost', daily)).rejects.toThrow(BotNotFoundError)
  })

  it('queues a routine once per fire time, starting after it was saved', async () => {
    const saved = new Date('2026-12-05T08:30:00Z')
    const routine = await createRoutine(
      db,
      otherId,
      'gauge',
      { ...daily, instruction: 'Weekly numbers' },
      saved,
    )
    const queued: string[] = []
    const enqueue = async (_client: unknown, runId: string) => {
      queued.push(runId)
    }
    const runsOf = async () => (await listRoutines(db, otherId, 'gauge'))[0]!.runs
    await dispatchDueRoutines(db, enqueue, new Date('2026-12-05T08:59:00Z'))
    expect(await runsOf()).toEqual([])
    await dispatchDueRoutines(db, enqueue, new Date('2026-12-05T09:00:30Z'))
    await dispatchDueRoutines(db, enqueue, new Date('2026-12-05T09:01:00Z'))
    const runs = await runsOf()
    expect(runs.map((r) => [r.trigger, r.state])).toEqual([['schedule', 'queued']])
    expect(queued.filter((id) => id === runs[0]!.id)).toHaveLength(1)
    expect((await listRoutines(db, otherId, 'gauge'))[0]!.id).toBe(routine.id)
  })

  it('leaves no run waiting when its job cannot be stored, and fires it on the next tick', async () => {
    await createRoutine(db, otherId, 'quill', daily, new Date('2026-12-05T08:30:00Z'))
    const runsOf = async () => (await listRoutines(db, otherId, 'quill'))[0]!.runs
    const queued: string[] = []

    await expect(
      dispatchDueRoutines(
        db,
        () => Promise.reject(new Error('job table is locked')),
        new Date('2026-12-05T09:00:30Z'),
      ),
    ).rejects.toThrow(/job table is locked/)
    const afterFailure = await runsOf()
    await dispatchDueRoutines(
      db,
      async (_client, runId) => void queued.push(runId),
      new Date('2026-12-05T09:01:00Z'),
    )

    expect(afterFailure).toEqual([])
    const runs = await runsOf()
    expect(runs.map((r) => r.state)).toEqual(['queued'])
    expect(queued).toEqual([runs[0]!.id])
  })

  it('leaves the routine free to test again when the job of a test cannot be stored', async () => {
    const routine = await createRoutine(db, otherId, 'scout', daily)

    await expect(
      testRoutine(db, otherId, 'scout', routine.id, () =>
        Promise.reject(new Error('job table is locked')),
      ),
    ).rejects.toThrow(/job table is locked/)

    expect((await listRoutines(db, otherId, 'scout'))[0]!.runs).toEqual([])
    await expect(testRoutine(db, otherId, 'scout', routine.id, async () => {})).resolves.toEqual(
      expect.any(String),
    )
  })

  it('does not queue the routine of a bot that is turned off, or a paused routine', async () => {
    await createRoutine(db, otherId, 'pixel', daily, new Date('2026-12-05T08:00:00Z'))
    const paused = await createRoutine(
      db,
      otherId,
      'relay',
      daily,
      new Date('2026-12-05T08:00:00Z'),
    )
    await updateRoutine(db, otherId, 'relay', paused.id, { enabled: false })
    await updateBot(db, otherId, 'pixel', { enabled: false })
    await dispatchDueRoutines(db, async () => {}, new Date('2026-12-05T09:00:30Z'))
    const routines = [
      ...(await listRoutines(db, otherId, 'pixel')),
      ...(await listRoutines(db, otherId, 'relay')),
    ]
    expect(routines.flatMap((r) => r.runs)).toEqual([])
  })

  it('runs the instruction as a message to the bot and keeps the answer', async () => {
    const routine = await createRoutine(db, projectId, 'scout', {
      ...daily,
      instruction: 'What happened in agent hosting today?',
    })
    const run: BotRun = vi.fn(
      async ({ message, channel }) => `Answer to "${message}" on ${channel}`,
    )
    const runId = await testRoutine(db, projectId, 'scout', routine.id, async () => {})
    await runRoutine(db, runId, { run })
    const [listed] = (await listRoutines(db, projectId, 'scout')).filter((r) => r.id === routine.id)
    expect(listed?.runs[0]).toMatchObject({ trigger: 'test', state: 'done' })
    expect(listed?.runs[0]?.result).toBe(
      'Answer to "What happened in agent hosting today?" on routine',
    )
    const messages = await listMessages(db, projectId, 'scout')
    expect(messages.slice(-2).map((m) => [m.role, m.channel])).toEqual([
      ['owner', 'routine'],
      ['bot', 'routine'],
    ])
  })

  it("reads its own earlier runs and none of the owner's conversation", async () => {
    const routine = await createRoutine(db, projectId, 'scout', {
      ...daily,
      instruction: 'List the new stories on agent hosting.',
    })
    await askBot(db, projectId, 'scout', 'Owner note: my favourite colour is teal.', {
      channel: 'app',
      run: async () => 'Noted.',
    })
    const seen: string[][] = []
    const run: BotRun = async ({ history }) => {
      seen.push(history.map((m) => m.text))
      return `Run ${seen.length} of the routine`
    }
    for (let i = 0; i < 2; i++) {
      const runId = await testRoutine(db, projectId, 'scout', routine.id, async () => {})
      await runRoutine(db, runId, { run })
    }
    expect(seen[1]).toContain('Run 1 of the routine')
    expect(seen.flat().join('\n')).not.toContain('favourite colour')
  })

  it("reads what the bot's other routines answered this week, such as the Monday plan", async () => {
    const plan = await createRoutine(db, projectId, 'relay', {
      ...daily,
      instruction: 'Plan the week of articles.',
    })
    const write = await createRoutine(db, projectId, 'relay', {
      ...daily,
      instruction: "Write today's article from the plan.",
    })
    const planRun = await testRoutine(db, projectId, 'relay', plan.id, async () => {})
    await runRoutine(db, planRun, { run: async () => 'Monday: deploy times. Tuesday: billing.' })
    const seen: string[] = []
    const run: BotRun = async ({ history }) => {
      seen.push(...history.map((m) => m.text))
      return 'Writing the deploy times article.'
    }

    const writeRun = await testRoutine(db, projectId, 'relay', write.id, async () => {})
    await runRoutine(db, writeRun, { run })

    expect(seen).toContain('Plan the week of articles.')
    expect(seen).toContain('Monday: deploy times. Tuesday: billing.')
    const [listed] = (await listRoutines(db, projectId, 'relay')).filter((r) => r.id === write.id)
    expect(listed?.runs[0]?.result).toBe('Writing the deploy times article.')
  })

  it('reads a long plan to its last day', async () => {
    const plan = await createRoutine(db, projectId, 'relay', {
      ...daily,
      instruction: 'Plan the week in detail.',
    })
    const write = await createRoutine(db, projectId, 'relay', {
      ...daily,
      instruction: "Write today's article from the detailed plan.",
    })
    const planRun = await testRoutine(db, projectId, 'relay', plan.id, async () => {})
    const longPlan = `${'Monday: deploy times. '.repeat(200)}Thursday: what an agent may do alone.`
    await runRoutine(db, planRun, { run: async () => longPlan })
    let read = ''

    const writeRun = await testRoutine(db, projectId, 'relay', write.id, async () => {})
    await runRoutine(db, writeRun, {
      run: async ({ history, message }) => {
        read = turnMessage(history, message)
        return 'Writing it.'
      },
    })

    expect(read).toContain('Thursday: what an agent may do alone.')
  })

  it("leaves a routine's messages out of what the bot reads when the owner talks", async () => {
    const routine = await createRoutine(db, projectId, 'compass', daily)
    const runId = await testRoutine(db, projectId, 'compass', routine.id, async () => {})
    await runRoutine(db, runId, { run: async () => 'Three stories from the routine.' })
    let history: readonly { channel: string }[] = []
    await askBot(db, projectId, 'compass', 'What did we decide yesterday?', {
      channel: 'app',
      run: async (input) => {
        history = input.history
        return 'We decided nothing.'
      },
    })
    expect(history.map((m) => m.channel)).not.toContain('routine')
    const shown = await listMessages(db, projectId, 'compass')
    expect(shown.map((m) => m.text)).toContain('Three stories from the routine.')
  })

  it('sends the answer to each destination of the routine through the outbox, once', async () => {
    const routine = await createRoutine(db, projectId, 'gauge', {
      ...daily,
      destinations: [
        { platform: 'slack', teamId: 'T1', channelId: 'C1' },
        { platform: 'telegram', chatId: -1001, topicId: 6 },
      ],
    })
    const sent: { platform: string; text: string; key: string }[] = []
    const outbox = {
      send: async (req: { platform: string; text: string }, opts: { key: string }) => {
        sent.push({ platform: req.platform, text: req.text, key: opts.key })
        return { jobId: opts.key }
      },
    }
    const runId = await testRoutine(db, projectId, 'gauge', routine.id, async () => {})
    await runRoutine(db, runId, { run: async () => 'Visits grew this week.', outbox })
    expect(sent.map((s) => s.platform)).toEqual(['slack', 'telegram'])
    expect(sent.every((s) => s.text.includes('Visits grew this week.'))).toBe(true)
    expect(new Set(sent.map((s) => s.key)).size).toBe(2)
    expect(sent.every((s) => s.key.includes(runId))).toBe(true)
  })

  it('sends nothing when the bot says there is nothing new, and still records the run', async () => {
    const routine = await createRoutine(db, projectId, 'scout', {
      ...daily,
      destinations: [{ platform: 'telegram', chatId: -1001 }],
    })
    const sent: unknown[] = []
    const outbox = {
      send: async (req: unknown) => {
        sent.push(req)
        return { jobId: 'x' }
      },
    }
    const runId = await testRoutine(db, projectId, 'scout', routine.id, async () => {})
    await runRoutine(db, runId, { run: async () => 'NOTHING_NEW', outbox })
    expect(sent).toEqual([])
    const [listed] = (await listRoutines(db, projectId, 'scout')).filter((r) => r.id === routine.id)
    expect(listed?.runs[0]).toMatchObject({ state: 'done' })
  })

  describe('a run that did not do its job', () => {
    /** Runs one routine of a bot with a fixed answer and returns the run as the panel lists it. */
    async function ranWith(handle: string, run: BotRun) {
      const routine = await createRoutine(db, projectId, handle, daily)
      const runId = await testRoutine(db, projectId, handle, routine.id, async () => {})
      await runRoutine(db, runId, { run })
      const [listed] = (await listRoutines(db, projectId, handle)).filter(
        (r) => r.id === routine.id,
      )
      await deleteRoutine(db, projectId, handle, routine.id)
      return listed?.runs[0]
    }
    const card = (agent: string, status: 'draft' | 'skipped') => ({
      projectId,
      agent,
      channel: 'x',
      body: `A ${status} post`,
      status,
      skipReason: status === 'skipped' ? 'Story review: the proof is not in the sources.' : null,
    })

    it('fails when the answer is empty', async () => {
      const ran = await ranWith('scout', async () => '  ')
      expect(ran).toMatchObject({ state: 'failed', error: 'The bot gave an empty answer' })
    })

    it('fails with the reason when the bot says it could not do it, and keeps the answer', async () => {
      const ran = await ranWith(
        'relay',
        async () => "NOT_DONE: I couldn't read Monday's plan.\n\nNothing was queued.",
      )
      expect(ran).toMatchObject({
        state: 'failed',
        error: "I couldn't read Monday's plan.",
        result: "I couldn't read Monday's plan.\n\nNothing was queued.",
      })
    })

    it('fails when the reviewer refused every card, whatever the bot answers', async () => {
      const ran = await ranWith('quill', async () => {
        await db.insert(schema.drafts).values(card('quill', 'skipped'))
        return 'All set for today.'
      })
      expect(ran).toMatchObject({
        state: 'failed',
        error: 'No card was queued. Story review: the proof is not in the sources.',
      })
    })

    it('is done when one card reached the queue, though another was refused', async () => {
      const ran = await ranWith('atlas', async () => {
        await db.insert(schema.drafts).values([card('atlas', 'skipped'), card('atlas', 'draft')])
        return 'Queued one post.'
      })
      expect(ran).toMatchObject({ state: 'done', error: null })
    })
  })

  it('keeps a routine with no destination in the panel only', async () => {
    const routine = await createRoutine(db, projectId, 'pixel', daily)
    expect(routine.destinations).toEqual([])
    const sent: unknown[] = []
    const outbox = {
      send: async (req: unknown) => {
        sent.push(req)
        return { jobId: 'x' }
      },
    }
    const runId = await testRoutine(db, projectId, 'pixel', routine.id, async () => {})
    await runRoutine(db, runId, { run: async () => 'Done.', outbox })
    expect(sent).toEqual([])
  })

  it('changes where a routine sends its answer', async () => {
    const routine = await createRoutine(db, projectId, 'relay', daily)
    const changed = await updateRoutine(db, projectId, 'relay', routine.id, {
      destinations: [{ platform: 'slack', teamId: 'T1', channelId: 'C9' }],
    })
    expect(changed?.destinations).toEqual([{ platform: 'slack', teamId: 'T1', channelId: 'C9' }])
  })

  it('records a failed run instead of throwing', async () => {
    const routine = await createRoutine(db, projectId, 'atlas', daily)
    const runId = await testRoutine(db, projectId, 'atlas', routine.id, async () => {})
    await runRoutine(db, runId, {
      run: async () => {
        throw new Error('model quota reached')
      },
    })
    const [listed] = await listRoutines(db, projectId, 'atlas')
    expect(listed?.runs[0]).toMatchObject({ state: 'failed', error: 'model quota reached' })
  })

  it('refuses a test while a run of the same routine waits or runs', async () => {
    const routine = await createRoutine(db, projectId, 'compass', daily)
    await testRoutine(db, projectId, 'compass', routine.id, async () => {})
    await expect(testRoutine(db, projectId, 'compass', routine.id, async () => {})).rejects.toThrow(
      /already/,
    )
  })

  it('changes and deletes only a routine of the bot and project named', async () => {
    const routine = await createRoutine(db, projectId, 'quill', daily)
    expect(await updateRoutine(db, otherId, 'quill', routine.id, { enabled: false })).toBeNull()
    expect(await updateRoutine(db, projectId, 'scout', routine.id, { enabled: false })).toBeNull()
    const changed = await updateRoutine(db, projectId, 'quill', routine.id, {
      schedule: '30 8 * * 1-5',
    })
    expect(changed?.schedule).toBe('30 8 * * 1-5')
    expect(await deleteRoutine(db, otherId, 'quill', routine.id)).toBe(false)
    expect(await deleteRoutine(db, projectId, 'quill', routine.id)).toBe(true)
    expect(await listRoutines(db, projectId, 'quill')).toEqual([])
  })
})
