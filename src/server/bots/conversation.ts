import { and, desc, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { botMessages, bots, projects } from '../db/schema'
import { runBotTurn, type BotProject } from './agent'
import { BotError, BotNotFoundError, listBots, type Bot } from './store'

export { BotNotFoundError }

/** Messages shown when a conversation is opened. */
const MESSAGES_SHOWN = 100

/** Earlier messages a bot reads before each turn: enough to follow a thread, small enough to stay cheap. */
export const HISTORY_READ = 20

/** One earlier message of a bot's conversation, as the bot reads it before a turn. */
export type HistoryMessage = {
  role: 'owner' | 'bot'
  channel: string
  fromHandle: string | null
  text: string
}

/** Where a message came from: the app, Telegram, a routine on its schedule, or a teammate. */
export type BotChannel = 'app' | 'telegram' | 'routine' | 'handoff'

export type BotRun = (input: {
  bot: Bot
  project: BotProject
  teammates: readonly string[]
  message: string
  /** The conversation so far, oldest first, from every channel, without `message`. */
  history: readonly HistoryMessage[]
  channel: BotChannel
  /** Hand-offs already made in this chain: 0 when the owner or a routine asked. */
  depth: number
}) => Promise<string>

/**
 * Asks one bot something and returns its answer. The bot reads its conversation so far from the
 * database, so it keeps the thread across restarts and channels. The question is kept before the
 * bot runs, so a failure leaves it in the conversation; the failure itself goes up to the caller.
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
    /**
     * A greeting: the bot runs on `message` without keeping it, so the conversation shows only the
     * answer, and only while the conversation is still empty.
     */
    welcome?: boolean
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

  const earlier = await db
    .select({
      role: botMessages.role,
      channel: botMessages.channel,
      fromHandle: botMessages.fromHandle,
      text: botMessages.text,
    })
    .from(botMessages)
    .where(eq(botMessages.botId, bot.id))
    .orderBy(desc(botMessages.createdAt), desc(botMessages.id))
    .limit(HISTORY_READ)
  const history = earlier.reverse().map((m) => ({
    ...m,
    role: m.role === 'bot' ? ('bot' as const) : ('owner' as const),
  }))

  if (opts.welcome && earlier.length > 0) {
    throw new BotError(`@${handle} has greeted the owner already`)
  }
  if (!opts.welcome) {
    await db.insert(botMessages).values({
      botId: bot.id,
      role: 'owner',
      channel: opts.channel,
      fromHandle: opts.fromHandle ?? null,
      text: message,
    })
  }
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
    history,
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

/** What a new bot is told when the owner opens it for the first time; the owner never sees it. */
export const WELCOME_PROMPT =
  'The owner just created you and opened this conversation. Greet them, say in one sentence what you can do, then ask your first question to learn your job, with choices.'

/**
 * Lets a new bot open its conversation: it greets the owner and starts learning its job. It runs
 * once, on an empty conversation; after that the owner talks first.
 */
export function welcomeBot(
  db: Database,
  projectId: string,
  handle: string,
  opts: { run?: BotRun; signal?: AbortSignal } = {},
): Promise<string> {
  return askBot(db, projectId, handle, WELCOME_PROMPT, { ...opts, channel: 'app', welcome: true })
}
