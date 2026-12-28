import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { createPostgresApprovalStore } from 'loopzero/server/agent'
import { startScriptedModelServer, type ScriptedStep } from 'loopzero-sdk/testing'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { PooledDatabase } from '../db'
import * as schema from '../db/schema'
import { WAITING_FOR_APPROVAL } from './agent'
import { answerApproval, readApprovalData, type ApprovalDeps } from './approvals'
import { askBot, resumeBotTurn } from './conversation'
import type { RoutineDeliveryRequest } from './routine-delivery'

/** The jobs the tools queued: `start_task` queues its task here instead of the app's backend. */
const queued = vi.hoisted(() => [] as { name: string; input: unknown }[])
vi.mock('../db/job-backend', () => ({
  jobBackend: () => ({
    enqueue: async (job: { name: string; input: unknown }) => {
      queued.push(job)
      return { jobId: `job-${queued.length}` }
    },
  }),
}))

const url = process.env.DATABASE_URL
const OWNER_CHAT = 7001
const choices = [{ model: 'lmstudio/fake-model', apiKey: 'local' }]
const record = async () => {}

/** Runs `use` with the scripted model answering, the provider reading its address from the env. */
async function scripted<T>(steps: ScriptedStep[], use: () => Promise<T>): Promise<T> {
  const server = await startScriptedModelServer({ steps })
  const host = process.env.LMSTUDIO_HOST
  process.env.LMSTUDIO_HOST = server.url
  try {
    const result = await use()
    server.assertConsumed()
    return result
  } finally {
    if (host === undefined) delete process.env.LMSTUDIO_HOST
    else process.env.LMSTUDIO_HOST = host
    await server.close()
  }
}

describe.skipIf(!url)('a task a bot starts from a chat', () => {
  let pool: pg.Pool
  let db: PooledDatabase
  let projectId: string
  let deps: ApprovalDeps
  let sent: { request: RoutineDeliveryRequest; key: string }[]

  const crawlJobs = async () => queued.filter((j) => j.name === 'crawl-site').length

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Approvals', siteUrl: `https://approvals-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    const store = createPostgresApprovalStore({ pool, tableName: 'loopzero_approvals_test' })
    await store.migrate()
    sent = []
    deps = {
      store,
      outbox: { send: async (request, opts) => void sent.push({ request, key: opts.key }) },
      ownerChatId: OWNER_CHAT,
    }
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  const crawlStep = (): ScriptedStep => ({
    toolCalls: [{ name: 'start_task', input: { projectId, task: 'crawl' } }],
  })

  it('asks the owner with buttons in Telegram and starts nothing before the tap', async () => {
    sent = []
    const reply = await scripted([crawlStep()], () =>
      askBot(db, projectId, 'atlas', 'Crawl the site again.', {
        channel: 'telegram',
        choices,
        record,
        approvals: deps,
      }),
    )
    expect(reply).toBe(WAITING_FOR_APPROVAL)
    expect(await crawlJobs()).toBe(0)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.request).toMatchObject({
      platform: 'telegram',
      channel: { id: String(OWNER_CHAT) },
    })
    expect(sent[0]!.request.text).toContain('*crawl*')
    const [approve, deny] = sent[0]!.request.buttons![0]!
    expect(approve!.label).toBe('Approve')
    expect(deny!.label).toBe('Deny')
  })

  it('starts the task once the owner approves, says so in the same chat, and only once', async () => {
    sent = []
    await scripted([crawlStep()], () =>
      askBot(db, projectId, 'atlas', 'Crawl it now, please.', {
        channel: 'telegram',
        choices,
        record,
        approvals: deps,
      }),
    )
    const press = sent[0]!.request.buttons![0]![0]!.action
    const { approvalId, approved } = readApprovalData(press.kind === 'callback' ? press.data : '')!
    expect(approved).toBe(true)
    const before = await crawlJobs()
    sent = []
    const outcome = await scripted([{ text: 'The crawl is running.' }], () =>
      answerApproval(db, approvalId, approved, {
        store: deps.store,
        resume: (pending, decisions) =>
          resumeBotTurn(db, pending, decisions, { approvals: deps, choices, record }),
      }),
    )
    expect(outcome).toBe('settled')
    expect(await crawlJobs()).toBe(before + 1)
    expect(sent.map((s) => s.request.channel.id)).toEqual([String(OWNER_CHAT)])
    expect(sent[0]!.request.text).toContain('The crawl is running.')
    const again = await answerApproval(db, approvalId, true, {
      store: deps.store,
      resume: async () => {
        throw new Error('resumed twice')
      },
    })
    expect(again).toBe('not_pending')
    expect(
      await db
        .select()
        .from(schema.botApprovals)
        .where(and(eq(schema.botApprovals.approvalId, approvalId))),
    ).toEqual([])
  })

  it('starts nothing when the owner denies, and the bot says so', async () => {
    sent = []
    await scripted([crawlStep()], () =>
      askBot(db, projectId, 'atlas', 'Crawl once more.', {
        channel: 'group',
        chat: { key: '-1009:32'.replace(/^/, 'telegram:'), author: 'Paulo', fromOwner: true },
        choices,
        record,
        approvals: deps,
      }),
    )
    expect(sent[0]!.request.channel).toEqual({ id: '-1009', type: 'thread', topicId: '32' })
    const press = sent[0]!.request.buttons![0]![1]!.action
    const { approvalId, approved } = readApprovalData(press.kind === 'callback' ? press.data : '')!
    expect(approved).toBe(false)
    const before = await crawlJobs()
    sent = []
    await scripted([{ text: 'Understood, I did not start the crawl.' }], () =>
      answerApproval(db, approvalId, approved, {
        store: deps.store,
        resume: (pending, decisions) =>
          resumeBotTurn(db, pending, decisions, { approvals: deps, choices, record }),
      }),
    )
    expect(await crawlJobs()).toBe(before)
    expect(sent[0]!.request.text).toContain('Understood, I did not start the crawl.')
  })

  it('waits for every answer when a turn asks for two tasks, then starts what was approved', async () => {
    sent = []
    const task = (name: string) => ({ name: 'start_task', input: { projectId, task: name } })
    await scripted([{ toolCalls: [task('crawl'), task('geo')] }], () =>
      askBot(db, projectId, 'atlas', 'Crawl the site and check the AI answers.', {
        channel: 'telegram',
        choices,
        record,
        approvals: deps,
      }),
    )
    const idOf = (name: string) => {
      const action = sent.find((s) => s.request.text.includes(`*${name}*`))!.request
        .buttons![0]![0]!.action
      return readApprovalData(action.kind === 'callback' ? action.data : '')!.approvalId
    }
    const [crawl, geo] = [idOf('crawl'), idOf('geo')]
    const answer = (id: string, approved: boolean) =>
      answerApproval(db, id, approved, {
        store: deps.store,
        resume: (pending, decisions) =>
          resumeBotTurn(db, pending, decisions, { approvals: deps, choices, record }),
      })
    const before = await crawlJobs()
    sent = []

    expect(await scripted([], () => answer(crawl, true))).toBe('settled')
    expect(await crawlJobs()).toBe(before)
    expect(sent).toEqual([])

    expect(
      await scripted([{ text: 'The crawl is running; I left the GEO check.' }], () =>
        answer(geo, false),
      ),
    ).toBe('settled')
    expect(await crawlJobs()).toBe(before + 1)
    expect(queued.some((j) => j.name === 'geo-run')).toBe(false)
    expect(sent[0]!.request.text).toContain('The crawl is running; I left the GEO check.')
    expect(
      (await db.select().from(schema.botApprovals)).filter((r) =>
        [crawl, geo].includes(r.approvalId),
      ),
    ).toEqual([])
  })

  it('resumes a turn half answered before the upgrade with the answer kept then', async () => {
    sent = []
    const task = (name: string) => ({ name: 'start_task', input: { projectId, task: name } })
    await scripted([{ toolCalls: [task('crawl'), task('geo')] }], () =>
      askBot(db, projectId, 'atlas', 'Crawl and check the AI answers again.', {
        channel: 'telegram',
        choices,
        record,
        approvals: deps,
      }),
    )
    const geoRequest = sent.find((s) => s.request.text.includes('*geo*'))!
    const geoPress = geoRequest.request.buttons![0]![1]!.action
    const geo = readApprovalData(geoPress.kind === 'callback' ? geoPress.data : '')!
    const { sessionId } = (await deps.store.get(geo.approvalId))!
    const crawl = (await deps.store.list()).find(
      (r) => r.sessionId === sessionId && r.approvalId !== geo.approvalId,
    )!
    // What 0.85.0 left after the first tap: the answer in the row, and no record in the store.
    await deps.store.delete(crawl.approvalId)
    await db
      .update(schema.botApprovals)
      .set({ decision: { toolUseId: crawl.toolUseId, behavior: 'allow' } })
      .where(eq(schema.botApprovals.approvalId, crawl.approvalId))
    const before = await crawlJobs()
    sent = []

    const outcome = await scripted([{ text: 'The crawl is running.' }], () =>
      answerApproval(db, geo.approvalId, false, {
        store: deps.store,
        resume: (pending, decisions) =>
          resumeBotTurn(db, pending, decisions, { approvals: deps, choices, record }),
      }),
    )

    expect(outcome).toBe('settled')
    expect(await crawlJobs()).toBe(before + 1)
    expect(sent[0]!.request.text).toContain('The crawl is running.')
  })

  it('lets a task start at once in the app, where there is no button', async () => {
    sent = []
    const before = await crawlJobs()
    await scripted([crawlStep(), { text: 'Started.' }], () =>
      askBot(db, projectId, 'atlas', 'Crawl from the app.', {
        channel: 'app',
        choices,
        record,
        approvals: deps,
      }),
    )
    expect(await crawlJobs()).toBe(before + 1)
    expect(sent).toEqual([])
  })
})
