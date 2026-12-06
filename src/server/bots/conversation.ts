import { and, desc, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { botMessages, bots, projects } from '../db/schema'
import { runBotTurn, type BotProject } from './agent'
import { BotError, BotNotFoundError, listBots, type Bot } from './store'

export { BotNotFoundError }

/** Messages shown when a conversation is opened. */
const MESSAGES_SHOWN = 100

/** Where a message came from: the app, Telegram, a routine on its schedule, or a teammate. */
export type BotChannel = 'app' | 'telegram' | 'routine' | 'handoff'

export type BotRun = (input: {
  bot: Bot
  project: BotProject
  teammates: readonly string[]
  message: string
  sessionId: string
  channel: BotChannel
  /** Hand-offs already made in this chain: 0 when the owner or a routine asked. */
  depth: number
}) => Promise<string>

/**
 * Asks one bot something and returns its answer. The question is kept before the bot runs, so a
 * failure leaves it in the conversation; the failure itself goes up to the caller.
 */
export async function askBot(
  db: Database,
  projectId: string,
  handle: string,
  message: string,
  opts: {
    channel: BotChannel
    run?: BotRun
    signal?: AbortSignal
    /** The teammate that handed the task, on a hand-off. */
    fromHandle?: string
    depth?: number
  },
): Promise<string> {
  const team = await listBots(db, projectId)
  const bot = team.find((b) => b.handle === handle)
  if (!bot) throw new BotNotFoundError(projectId, handle)
  if (!bot.enabled) throw new BotError(`@${handle} is turned off`)
  const [project] = await db
    .select({ id: projects.id, name: projects.name, language: projects.language })
    .from(projects)
    .where(eq(projects.id, projectId))
  if (!project) throw new BotNotFoundError(projectId, handle)

  await db.insert(botMessages).values({
    botId: bot.id,
    role: 'owner',
    channel: opts.channel,
    fromHandle: opts.fromHandle ?? null,
    text: message,
  })
  const run: BotRun =
    opts.run ??
    ((input) =>
      runBotTurn({
        ...input,
        ledger: { agent: `bot:${bot.handle}`, projectId },
        signal: opts.signal,
      }))
  const reply = await run({
    bot,
    project,
    teammates: team.filter((b) => b.enabled).map((b) => b.handle),
    message,
    sessionId: `bot:${projectId}:${handle}:${opts.channel}`,
    channel: opts.channel,
    depth: opts.depth ?? 0,
  })
  await db
    .insert(botMessages)
    .values({ botId: bot.id, role: 'bot', channel: opts.channel, text: reply })
  return reply
}

/** The latest messages of a bot's conversation, oldest first. */
export async function listMessages(db: Database, projectId: string, handle: string) {
  const rows = await db
    .select({
      id: botMessages.id,
      role: botMessages.role,
      channel: botMessages.channel,
      fromHandle: botMessages.fromHandle,
      text: botMessages.text,
      createdAt: botMessages.createdAt,
    })
    .from(botMessages)
    .innerJoin(bots, eq(bots.id, botMessages.botId))
    .where(and(eq(bots.projectId, projectId), eq(bots.handle, handle)))
    .orderBy(desc(botMessages.createdAt), desc(botMessages.id))
    .limit(MESSAGES_SHOWN)
  return rows.reverse()
}
