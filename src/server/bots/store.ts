import { and, asc, eq, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { bots } from '../db/schema'
import { START_TASKS } from '../../shared/tasks'
import type { BotLook } from '../../shared/bot-look'
import { BOT_HANDLE, BOT_STAGES, BOT_TOOLS, PRESET_BOTS } from './presets'
import { findTemplate } from './templates'

/** Bots one project may have, preset ones included: each one can run a model on a schedule. */
export const MAX_BOTS = 20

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
  /** The tasks it may start; start_task comes and goes with them. */
  tasks?: string[]
  enabled?: boolean
  /** The face the owner picked; null goes back to the one its handle and stage give it. */
  look?: BotLook | null
  /** The shared browser profile to sign in with; null goes back to the bot's own. */
  browserProfile?: string | null
  /** True posts on X with the connection of Setup; false, as the account of its browser profile. */
  postsWithXConnection?: boolean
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
  const unknownTasks = (change.tasks ?? []).filter(
    (t) => !(START_TASKS as readonly string[]).includes(t),
  )
  if (unknownTasks.length > 0) {
    throw new BotError(`There is no task called ${unknownTasks.map((t) => `"${t}"`).join(', ')}`)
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
  if (change.tasks !== undefined) {
    const [current] = await db
      .select({ tools: bots.tools })
      .from(bots)
      .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
    if (!current) return null
    const others = (change.tools ?? current.tools).filter((t) => t !== 'start_task')
    values.tools = change.tasks.length > 0 ? [...others, 'start_task'] : others
    values.tasks = [...new Set(change.tasks)]
  }
  const [row] = await db
    .update(bots)
    .set({ ...values, updatedAt: sql`now()` })
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
    .returning()
  return row ?? null
}

/** A bot the owner adds to the team. */
export type NewBot = {
  handle: string
  name: string
  stage: string
  role: string
  voice: string
  instructions: string
  tools: string[]
  tasks: string[]
  look?: BotLook | null
}

/**
 * Adds a bot the owner designed to the team. Its tools and tasks must be ones the team has, and it
 * gets start_task exactly when it has tasks to start.
 */
export async function createBot(db: Database, projectId: string, input: NewBot): Promise<Bot> {
  const handle = input.handle.trim().toLowerCase()
  if (!BOT_HANDLE.test(handle)) {
    throw new BotError(
      `The handle "${input.handle}" must start with a letter and use 2 to 24 lowercase letters, digits or dashes`,
    )
  }
  if (!(BOT_STAGES as readonly string[]).includes(input.stage)) {
    throw new BotError(
      `There is no stage called "${input.stage}". Use one of: ${BOT_STAGES.join(', ')}`,
    )
  }
  const unknownTasks = input.tasks.filter((t) => !(START_TASKS as readonly string[]).includes(t))
  if (unknownTasks.length > 0) {
    throw new BotError(`There is no task called ${unknownTasks.map((t) => `"${t}"`).join(', ')}`)
  }
  checkChange(input)
  for (const field of ['name', 'role', 'voice', 'instructions'] as const) {
    if (input[field].trim() === '') throw new BotError(`The ${field} cannot be blank`)
  }
  const team = await listBots(db, projectId)
  if (team.some((b) => b.handle === handle)) throw new BotError(`The team already has @${handle}`)
  if (team.length >= MAX_BOTS) throw new BotError(`A team has at most ${MAX_BOTS} bots`)
  // A new bot has its browser, like the preset team; the owner turns it off on its Computer tab.
  const others = [...new Set([...input.tools, 'browser'])].filter((t) => t !== 'start_task')
  const [row] = await db
    .insert(bots)
    .values({
      projectId,
      handle,
      name: input.name.trim(),
      stage: input.stage,
      role: input.role.trim(),
      voice: input.voice.trim(),
      instructions: input.instructions.trim(),
      tools: input.tasks.length > 0 ? [...others, 'start_task'] : others,
      tasks: [...new Set(input.tasks)],
      look: input.look ?? null,
      preset: false,
    })
    .onConflictDoNothing({ target: [bots.projectId, bots.handle] })
    .returning()
  if (!row) throw new BotError(`The team already has @${handle}`)
  return row
}

/**
 * The handle a bot named `name` gets: the name in lowercase with dashes, made free in the team by a
 * number at the end when another bot has it.
 */
export function handleFor(name: string, taken: readonly string[]): string {
  const base =
    name
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^[^a-z]+/, '')
      .replace(/-+$/, '')
      .slice(0, 20)
      .replace(/-+$/, '') || 'bot'
  const start = base.length >= 2 ? base : `${base}-bot`
  const used = new Set(taken)
  if (!used.has(start)) return start
  for (let i = 2; ; i++) {
    const next = `${start}-${i}`
    if (!used.has(next)) return next
  }
}

/**
 * Adds one of the teammates the New bot window suggests, with its job written already, under the
 * name and face the owner picked or the suggested ones.
 */
export async function createFromTemplate(
  db: Database,
  projectId: string,
  templateId: string,
  pick: { name?: string; look?: BotLook },
): Promise<Bot> {
  const template = findTemplate(templateId)
  if (!template) throw new BotError(`There is no suggested teammate called "${templateId}"`)
  const name = pick.name?.trim() || template.name
  const team = await listBots(db, projectId)
  return createBot(db, projectId, {
    handle: handleFor(
      name,
      team.map((b) => b.handle),
    ),
    name,
    stage: template.stage,
    role: template.role,
    voice: template.voice,
    instructions: template.instructions,
    tools: [...template.tools],
    tasks: [...template.tasks],
    look: pick.look ?? template.look,
  })
}

/**
 * Deletes a bot the owner created, with its conversation and routines. A preset bot is part of every
 * team and is turned off instead. False when the project has no bot with that handle.
 */
export async function deleteBot(db: Database, projectId: string, handle: string) {
  const [bot] = await db
    .select()
    .from(bots)
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
  if (!bot) return false
  if (bot.preset) throw new BotError(`@${handle} comes with every team; turn it off instead`)
  await db.delete(bots).where(eq(bots.id, bot.id))
  return true
}
