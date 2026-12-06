import { and, asc, eq, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { bots } from '../db/schema'
import { BOT_TOOLS, PRESET_BOTS } from './presets'

/** The project has no bot with that handle. */
export class BotNotFoundError extends Error {
  constructor(projectId: string, handle: string) {
    super(`Project ${projectId} has no bot "@${handle}"`)
    this.name = 'BotNotFoundError'
  }
}

/** A change to a bot the store refuses, with the reason the interface shows. */
export class BotError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BotError'
  }
}

export type Bot = typeof bots.$inferSelect

export type BotChange = {
  name?: string
  role?: string
  voice?: string
  instructions?: string
  tools?: string[]
  enabled?: boolean
}

/** Adds the preset bots a project does not have yet. A bot the owner edited is left as it is. */
async function ensurePresets(db: Database, projectId: string) {
  await db
    .insert(bots)
    .values(
      PRESET_BOTS.map((p) => ({
        projectId,
        handle: p.handle,
        name: p.name,
        stage: p.stage,
        role: p.role,
        voice: p.voice,
        instructions: p.instructions,
        tools: [...p.tools],
        tasks: [...p.tasks],
        preset: true,
      })),
    )
    .onConflictDoNothing({ target: [bots.projectId, bots.handle] })
}

/** The project's team, the preset bots first in stage order. */
export async function listBots(db: Database, projectId: string): Promise<Bot[]> {
  await ensurePresets(db, projectId)
  const rows = await db
    .select()
    .from(bots)
    .where(eq(bots.projectId, projectId))
    .orderBy(asc(bots.createdAt), asc(bots.handle))
  const order = new Map(PRESET_BOTS.map((p, i) => [p.handle, i]))
  return rows.sort(
    (x, y) => (order.get(x.handle) ?? order.size) - (order.get(y.handle) ?? order.size),
  )
}

function checkChange(change: BotChange) {
  for (const field of ['name', 'role', 'voice', 'instructions'] as const) {
    const value = change[field]
    if (value !== undefined && value.trim() === '')
      throw new BotError(`The ${field} cannot be blank`)
  }
  const unknown = (change.tools ?? []).filter((t) => !(BOT_TOOLS as readonly string[]).includes(t))
  if (unknown.length > 0) {
    throw new BotError(`There is no tool called ${unknown.map((t) => `"${t}"`).join(', ')}`)
  }
}

/** Changes one bot of the project, or returns null when the project has no bot with that handle. */
export async function updateBot(
  db: Database,
  projectId: string,
  handle: string,
  change: BotChange,
): Promise<Bot | null> {
  checkChange(change)
  const values = Object.fromEntries(
    Object.entries(change)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]),
  )
  const [row] = await db
    .update(bots)
    .set({ ...values, updatedAt: sql`now()` })
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
    .returning()
  return row ?? null
}
