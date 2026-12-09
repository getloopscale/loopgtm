import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import type { DreamingMemory, DreamingModel } from 'loopzero-agents/dreaming'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { askBot } from '../bots/conversation'
import { listBots } from '../bots/store'
import type { PooledDatabase } from '../db'
import * as schema from '../db/schema'
import { botDreaming, ownerTraces } from './dreams'

const url = process.env.DATABASE_URL

/** A memory kept in a list, as the dream reads and rewrites it. */
function listMemory(start: { id: string; text: string }[]): DreamingMemory & {
  notes: { id: string; text: string }[]
} {
  const notes = [...start]
  let next = 0
  return {
    notes,
    list: async () => [...notes],
    add: async (text) => {
      const id = `new-${next++}`
      notes.push({ id, text })
      return id
    },
    remove: async (id) => {
      const at = notes.findIndex((n) => n.id === id)
      if (at < 0) return false
      notes.splice(at, 1)
      return true
    },
  }
}

/** A model that keeps the owner's newest launch date, replacing the saved one it contradicts. */
const correctingModel: DreamingModel = async (prompt) => {
  const json = prompt.slice(prompt.indexOf('```json') + 7, prompt.lastIndexOf('```'))
  const material = JSON.parse(json) as {
    excerpts: { id: string; text: string }[]
    savedMemories: { id: string; text: string }[]
  }
  const correction = material.excerpts.find((e) => e.text.includes('February 3'))!
  const old = material.savedMemories.find((m) => m.text.includes('January 20'))!
  return {
    text: JSON.stringify({
      memories: [
        {
          text: 'The launch moved to February 3.',
          evidence: [correction.id],
          importance: 9,
          replaces: [old.id],
        },
      ],
      diary: 'The owner moved the launch.',
    }),
  }
}

describe.skipIf(!url)("a bot's nightly dream", () => {
  let pool: pg.Pool
  let db: PooledDatabase
  let projectId: string
  let dir: string

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url })
    db = drizzle(pool, { schema })
    await migrate(db, { migrationsFolder: 'drizzle' })
    const [project] = await db
      .insert(schema.projects)
      .values({ name: 'Dreams', siteUrl: `https://dreams-${Date.now()}.example/` })
      .returning()
    projectId = project!.id
    dir = mkdtempSync(join(tmpdir(), 'dreams-'))
  })

  afterAll(async () => {
    if (projectId) await db.delete(schema.projects).where(eq(schema.projects.id, projectId))
    await pool?.end()
    rmSync(dir, { recursive: true, force: true })
  })

  it("reads the owner's own messages as trusted, a group's as untrusted, and no routine", async () => {
    const run = async () => 'Ok.'
    await askBot(db, projectId, 'scout', 'Our launch is in January.', { channel: 'app', run })
    await askBot(db, projectId, 'scout', 'Someone in the group.', {
      channel: 'group',
      chat: { key: 'telegram:-1001', author: 'Ana' },
      run,
    })
    const scout = (await listBots(db, projectId)).find((b) => b.handle === 'scout')!
    const traces = await ownerTraces(db, scout.id, new Date(Date.now() - 86_400_000))
    expect(traces.map((t) => [t.text, t.trusted])).toEqual([
      ['Our launch is in January.', true],
      ['Someone in the group.', false],
    ])
    expect(traces.map((t) => t.text)).not.toContain('Ok.')
  })

  it('keeps a correction the owner gave yesterday as the current note, and drops the older one', async () => {
    const run = async () => 'Noted.'
    await askBot(db, projectId, 'atlas', 'The launch date is January 20.', { channel: 'app', run })
    await askBot(db, projectId, 'atlas', 'Correction: the launch moved to February 3.', {
      channel: 'telegram',
      run,
    })
    const atlas = (await listBots(db, projectId)).find((b) => b.handle === 'atlas')!
    const memory = listMemory([{ id: 'old', text: "LoopScale's launch date is January 20." }])
    const dreaming = botDreaming(db, atlas.id, {
      dir: join(dir, atlas.id),
      memory,
      model: correctingModel,
    })
    const report = await dreaming.run({ trigger: 'schedule' })
    expect(report.status).toBe('ok')
    expect(memory.notes.map((n) => n.text)).toEqual(['The launch moved to February 3.'])
    expect(report.promoted[0]?.replaced?.map((r) => r.text)).toEqual([
      "LoopScale's launch date is January 20.",
    ])
  })
})
