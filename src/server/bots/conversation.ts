import { and, asc, desc, eq, isNull, like, or } from 'drizzle-orm'
import { z } from 'zod'

import type { BotAnswer } from '../analysis/turn'
import type { Database } from '../db'
import { NOTHING_REMEMBERED, type BotMemory, type RememberedNotes } from '../memory/bot-memory'
import { botMemory } from '../memory/default'
import { analysisCharts, analysisResults, botMessages, bots, projects } from '../db/schema'
import { answerUrl } from '../analysis/delivery'
import type { ModelChoice } from '../models/fallback'
import { publicOrigin } from '../oauth-state'
import { runBotTurn, type BotProject } from './agent'
import {
  askForApproval,
  defaultApprovalDeps,
  hasApprovalButtons,
  type ApprovalDeps,
  type PendingApproval,
} from './approvals'
import { destinationOfPlace } from './reminders'
import { deliveryRequests } from './routine-delivery'
import type { ToolDecision } from './runtime-turn'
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
  /** Who wrote it in a group; null for the owner. */
  author?: string | null
  text: string
  /** The bot works from this text, such as the week's plan, so it is never cut. */
  whole?: boolean
}

/**
 * Where a message came from: the app, the owner's private Telegram chat, a Telegram group, a
 * routine on its schedule, or a teammate.
 */
export type BotChannel = 'app' | 'telegram' | 'group' | 'routine' | 'handoff'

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
  /** Who asked, in a Telegram group. */
  author?: string
  /** The bot's standing instructions and the notes that match the message. */
  memory: RememberedNotes
  /** The group thread of this turn, or null for the owner's own conversation. */
  chatKey: string | null
  /** The owner wrote the message: in their own chat always, in a group when the platform says so. */
  ownerAsked: boolean
}) => Promise<string | BotAnswer>

/** Options of one question to a bot. */
export type AskOptions = {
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
  /**
   * A Telegram group the question was asked in: the bot reads and adds to that group's thread
   * only, and keeps who asked. Without it, the owner's own conversation.
   */
  chat?: {
    key: string
    author: string
    /** The owner wrote it: what it says goes to the bot's memory, as in the owner's own chat. */
    fromOwner?: boolean
  }
  /** Earlier exchanges from other threads the bot reads before its own, oldest first. */
  background?: readonly HistoryMessage[]
  /** Where the bot remembers what the owner told it; LoopMem when it is set up. */
  memory?: BotMemory
  /** The models the turn runs on, the main one first; the configured ones unless given. */
  choices?: readonly ModelChoice[]
  /** Where the model's usage is booked; the usage ledger unless given. */
  record?: RecordRun
  /**
   * Where a gated tool asks the owner, in Telegram and the groups; the approval store, the outbox
   * and the owner's chat unless given.
   */
  approvals?: ApprovalDeps
  /**
   * A thread of its own with no author, such as a routine's: the bot reads and adds to that thread
   * only, so the owner's conversation keeps its room for what the owner said.
   */
  thread?: string
}

/** The thread a routine's runs share, apart from the owner's conversation. */
export function routineThread(routineId: string): string {
  return `${ROUTINE_THREAD_PREFIX}${routineId}`
}

const ROUTINE_THREAD_PREFIX = 'routine:'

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
  opts: AskOptions,
): Promise<string> {
  return (await askBotForReply(db, projectId, handle, message, opts)).reply
}

/**
 * The project a bot works in, with every project of the install, oldest first, as the ones its
 * team serves. Undefined when the project is gone.
 */
export async function loadBotProject(
  db: Database,
  projectId: string,
): Promise<BotProject | undefined> {
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      siteUrl: projects.siteUrl,
      language: projects.language,
      linkedinLanguage: projects.linkedinLanguage,
      teamRules: projects.teamRules,
    })
    .from(projects)
    .orderBy(asc(projects.createdAt))
  const own = rows.find((r) => r.id === projectId)
  if (!own) return undefined
  return {
    id: own.id,
    name: own.name,
    language: own.language,
    linkedinLanguage: own.linkedinLanguage,
    teamRules: own.teamRules,
    served: rows.map(({ id, name, siteUrl }) => ({ id, name, siteUrl })),
  }
}

/** {@link askBot}, also returning the stored answer's id, which a Telegram message id is tied to. */
export async function askBotForReply(
  db: Database,
  projectId: string,
  handle: string,
  message: string,
  opts: AskOptions,
): Promise<{ reply: string; replyId: string; bot: Bot; answer: BotAnswer }> {
  const team = await listBots(db, projectId)
  const bot = team.find((b) => b.handle === handle)
  if (!bot) throw new BotNotFoundError(projectId, handle)
  if (!bot.enabled) throw new BotError(`@${handle} is turned off`)
  const project = await loadBotProject(db, projectId)
  if (!project) throw new BotNotFoundError(projectId, handle)

  const chatKey = opts.chat?.key ?? opts.thread ?? null
  const earlier = await db
    .select({
      role: botMessages.role,
      channel: botMessages.channel,
      fromHandle: botMessages.fromHandle,
      author: botMessages.author,
      text: botMessages.text,
    })
    .from(botMessages)
    .where(
      and(
        eq(botMessages.botId, bot.id),
        chatKey === null ? isNull(botMessages.chatKey) : eq(botMessages.chatKey, chatKey),
      ),
    )
    .orderBy(desc(botMessages.createdAt), desc(botMessages.id))
    .limit(HISTORY_READ)
  const history = [
    ...(opts.background ?? []),
    ...earlier.reverse().map((m) => ({
      ...m,
      role: m.role === 'bot' ? ('bot' as const) : ('owner' as const),
    })),
  ]

  if (opts.welcome && earlier.length > 0) {
    throw new BotError(`@${handle} has greeted the owner already`)
  }
  const memory = opts.memory ?? botMemory()
  const remembered = opts.welcome ? NOTHING_REMEMBERED : await memory.read(bot.id, message)
  if (!opts.welcome) {
    const [asked] = await db
      .insert(botMessages)
      .values({
        botId: bot.id,
        role: 'owner',
        channel: opts.channel,
        fromHandle: opts.fromHandle ?? null,
        chatKey,
        author: opts.chat?.author ?? null,
        text: message,
      })
      .returning({ id: botMessages.id })
    if (ownerWrote(opts)) {
      await memory.noteOwnerMessage({ botId: bot.id, messageId: asked!.id, text: message })
    }
  }
  const place = { botId: bot.id, botName: bot.name, channel: opts.channel, chatKey }
  const run: BotRun =
    opts.run ??
    ((input) =>
      runBotTurn({
        ...input,
        ledger: { agent: `bot:${bot.handle}`, projectId },
        signal: opts.signal,
        ...(opts.choices ? { choices: opts.choices } : {}),
        ...(opts.record ? { record: opts.record } : {}),
        // Where the chat has buttons, a task waits for the owner's tap before it starts.
        ...(hasApprovalButtons(opts.channel)
          ? {
              approvals: {
                onDefer: async (call) =>
                  askForApproval(db, place, call, opts.approvals ?? (await defaultApprovalDeps())),
              },
            }
          : {}),
      }))
  const ran = await run({
    bot,
    project,
    teammates: team.filter((b) => b.enabled).map((b) => b.handle),
    message,
    history,
    channel: opts.channel,
    depth: opts.depth ?? 0,
    ...(opts.chat ? { author: opts.chat.author } : {}),
    memory: remembered,
    chatKey,
    ownerAsked: ownerWrote(opts),
  })
  const answer: BotAnswer = typeof ran === 'string' ? { text: ran, analysis: null } : ran
  const replyId = await storeAnswer(db, {
    projectId,
    botId: bot.id,
    channel: opts.channel,
    chatKey,
    answer,
  })
  return { reply: answer.text, replyId, bot, answer }
}

/**
 * Resumes a turn that stopped for the owner's approval, with the owner's answers: the bot runs each
 * call or not, says what came of it, and the answer is kept and sent to the conversation the bot
 * was asked in.
 */
export async function resumeBotTurn(
  db: Database,
  pending: PendingApproval,
  decisions: readonly ToolDecision[],
  opts: {
    approvals?: ApprovalDeps
    choices?: readonly ModelChoice[]
    record?: RecordRun
    memory?: BotMemory
    signal?: AbortSignal
  } = {},
): Promise<{ reply: string; replyId: string }> {
  const [row] = await db
    .select({ projectId: bots.projectId })
    .from(bots)
    .where(eq(bots.id, pending.botId))
  if (!row) throw new BotError(`The bot of request ${pending.approvalId} no longer exists`)
  const team = await listBots(db, row.projectId)
  const bot = team.find((b) => b.id === pending.botId)!
  const project = await loadBotProject(db, row.projectId)
  if (!project) throw new BotError(`The project of request ${pending.approvalId} no longer exists`)
  const channel = botChannelSchema.parse(pending.channel)
  const answer = await runBotTurn({
    bot,
    project,
    teammates: team.filter((b) => b.enabled).map((b) => b.handle),
    message: '',
    history: [],
    channel,
    depth: 0,
    memory: await (opts.memory ?? botMemory()).read(bot.id, ''),
    chatKey: pending.chatKey,
    ledger: { agent: `bot:${bot.handle}`, projectId: row.projectId },
    ...(opts.signal ? { signal: opts.signal } : {}),
    ...(opts.choices ? { choices: opts.choices } : {}),
    ...(opts.record ? { record: opts.record } : {}),
    resume: { sessionId: pending.sessionId, decisions },
  })
  const replyId = await storeAnswer(db, {
    projectId: row.projectId,
    botId: bot.id,
    channel,
    chatKey: pending.chatKey,
    answer,
  })
  const deps = opts.approvals ?? (await defaultApprovalDeps())
  const destination = destinationOfPlace(
    { channel: channel === 'telegram' ? 'telegram' : 'group', chatKey: pending.chatKey },
    deps.ownerChatId,
  )
  if (destination) {
    const requests = await deliveryRequests({
      destination,
      botName: bot.name,
      text: answer.text,
      link: answerUrl(publicOrigin(process.env), row.projectId, replyId),
      pieces: [],
      png: async () => Buffer.alloc(0),
    })
    for (const [part, request] of requests.entries()) {
      await deps.outbox.send(request, { key: `approval:${pending.approvalId}:answer:${part}` })
    }
  }
  return { reply: answer.text, replyId }
}

/** Books a turn's model usage, as `runBotTurn` takes it. */
type RecordRun = NonNullable<Parameters<typeof runBotTurn>[0]['record']>

const botChannelSchema = z.enum(['app', 'telegram', 'group', 'routine', 'handoff'])

/**
 * Whether the owner wrote this message: always in the owner's own chat (the app, the private
 * Telegram chat), in a group only when the platform said so. A routine or a teammate is not the owner.
 */
function ownerWrote(opts: AskOptions): boolean {
  if (opts.channel === 'app' || opts.channel === 'telegram') return true
  return opts.channel === 'group' && opts.chat?.fromOwner === true
}

/**
 * Keeps a bot's answer, and for an analyst's answer the results and charts it cites, together: a
 * number in the conversation always has its result next to it.
 */
async function storeAnswer(
  db: Database,
  input: {
    projectId: string
    botId: string
    channel: string
    chatKey: string | null
    answer: BotAnswer
  },
): Promise<string> {
  const { analysis } = input.answer
  return db.transaction(async (tx) => {
    const [stored] = await tx
      .insert(botMessages)
      .values({
        botId: input.botId,
        role: 'bot',
        channel: input.channel,
        chatKey: input.chatKey,
        text: input.answer.text,
        analysis: analysis
          ? { template: analysis.template, unverified: analysis.unverified }
          : null,
      })
      .returning({ id: botMessages.id })
    const id = stored!.id
    if (analysis && analysis.results.length > 0) {
      await tx.insert(analysisResults).values(
        analysis.results.map((r) => ({
          projectId: input.projectId,
          botMessageId: id,
          ref: r.ref,
          query: r.query,
          result: r.result,
          readAt: r.readAt,
        })),
      )
    }
    if (analysis && analysis.charts.length > 0) {
      await tx.insert(analysisCharts).values(
        analysis.charts.map((c) => ({
          projectId: input.projectId,
          botMessageId: id,
          ref: c.ref,
          spec: c.spec,
        })),
      )
    }
    return id
  })
}

/** Ties a bot's stored answer to the chat message that carried it into a group. */
export async function notePlatformMessage(db: Database, replyId: string, messageId: string) {
  await db
    .update(botMessages)
    .set({ platformMessageId: messageId })
    .where(eq(botMessages.id, replyId))
}

/** The bot whose answer a group message replies to, or null when it replies to something else. */
export async function botOfMessage(
  db: Database,
  projectId: string,
  chatKey: string,
  messageId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ handle: bots.handle })
    .from(botMessages)
    .innerJoin(bots, eq(bots.id, botMessages.botId))
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(botMessages.chatKey, chatKey),
        eq(botMessages.platformMessageId, messageId),
      ),
    )
    .limit(1)
  return row?.handle ?? null
}

/** The teammate that last answered in a chat's conversation, or null when none did. */
export async function lastBotInChat(
  db: Database,
  projectId: string,
  chatKey: string,
): Promise<string | null> {
  const [row] = await db
    .select({ handle: bots.handle })
    .from(botMessages)
    .innerJoin(bots, eq(bots.id, botMessages.botId))
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(botMessages.chatKey, chatKey),
        eq(botMessages.role, 'bot'),
      ),
    )
    .orderBy(desc(botMessages.createdAt))
    .limit(1)
  return row?.handle ?? null
}

/**
 * The latest messages of a bot's conversation, oldest first, with what its routines asked and
 * answered: the owner reads a routine's result here, while the bot keeps it out of the owner's thread.
 */
export async function listMessages(db: Database, projectId: string, handle: string) {
  const rows = await db
    .select({
      id: botMessages.id,
      role: botMessages.role,
      channel: botMessages.channel,
      fromHandle: botMessages.fromHandle,
      text: botMessages.text,
      createdAt: botMessages.createdAt,
      analysis: botMessages.analysis,
    })
    .from(botMessages)
    .innerJoin(bots, eq(bots.id, botMessages.botId))
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(bots.handle, handle),
        or(isNull(botMessages.chatKey), like(botMessages.chatKey, `${ROUTINE_THREAD_PREFIX}%`)),
      ),
    )
    .orderBy(desc(botMessages.createdAt), desc(botMessages.id))
    .limit(MESSAGES_SHOWN)
  return rows.reverse().map(({ analysis, ...m }) => ({ ...m, analyzed: analysis !== null }))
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
