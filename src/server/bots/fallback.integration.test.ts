import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { Database } from '../db'
import * as schema from '../db/schema'
import { runBotTurn } from './agent'
import { listBots } from './store'

const url = process.env.DATABASE_URL

// The usage ledger books through `getDb()`; the test points it at its own pool.
const testDb = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('../db', () => ({ getDb: () => testDb.current }))

/**
 * A fake OpenAI-compatible provider: the model `fake-main` is always over its rate limit, and any
 * other model answers with one line of text.
 */
function fakeProvider(models: string[]): Server {
  return createServer((req, res) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as { model?: string; stream?: boolean }
      models.push(body.model ?? '?')
      if (body.model === 'fake-main') {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' })
        res.end(
          JSON.stringify({ error: { message: 'Rate limit reached', code: 'rate_limit_exceeded' } }),
        )
        return
      }
      const text = `Answered by ${body.model}`
      if (body.stream) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const chunk = (delta: object, finish: string | null) =>
          `data: ${JSON.stringify({
            id: 'c1',
            object: 'chat.completion.chunk',
            created: 0,
            model: body.model,
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`
        res.write(chunk({ role: 'assistant', content: text }, null))
        res.write(chunk({}, 'stop'))
        res.write(
          `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: body.model, choices: [], usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 } })}\n\n`,
        )
        res.end('data: [DONE]\n\n')
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id: 'c1',
          object: 'chat.completion',
          created: 0,
          model: body.model,
          choices: [
            { index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
      )
    })
  })
}

describe.skipIf(!url)('a bot on its reserve model', () => {
  let pool: pg.Pool
  let db: Database
  let projectId: string
  let server: Server
  const models: string[] = []
  const baseUrl = process.env.OPENAI_API_BASE_URL

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    testDb.current = db
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Fallback', siteUrl: `https://fallback-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    server = fakeProvider(models)
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    process.env.OPENAI_API_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`
  })

  afterAll(async () => {
    if (baseUrl === undefined) delete process.env.OPENAI_API_BASE_URL
    else process.env.OPENAI_API_BASE_URL = baseUrl
    await new Promise((resolve) => server?.close(resolve))
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
  })

  it('answers on the reserve when the main model is over its limit, and books the reserve', async () => {
    const [scout] = await listBots(db, projectId)
    const answer = await runBotTurn({
      bot: scout!,
      project: { id: projectId, name: 'Fallback', language: 'en' },
      teammates: [],
      message: 'Say hello.',
      sessionId: `fallback-test-${Date.now()}`,
      channel: 'app',
      depth: 0,
      ledger: { agent: 'bot:fallback-test', projectId },
      choices: [
        { model: 'openai/fake-main', apiKey: 'sk-test-key-fake-provider' },
        { model: 'openai/fake-reserve', apiKey: 'sk-test-key-fake-provider' },
      ],
    })
    expect(answer).toBe('Answered by fake-reserve')
    expect(models).toContain('fake-main')
    expect(models.at(-1)).toBe('fake-reserve')
    const booked = await db
      .select({ provider: schema.usageEvents.provider, model: schema.usageEvents.model })
      .from(schema.usageEvents)
      .where(
        and(
          eq(schema.usageEvents.projectId, projectId),
          eq(schema.usageEvents.agent, 'bot:fallback-test'),
        ),
      )
    expect(booked).toEqual([{ provider: 'openai', model: 'fake-reserve' }])
  }, 60_000)
})
