import { asc, eq } from 'drizzle-orm'
import type { DeliveryRequest } from 'loopzero-gateway'
import {
  createPostgresApprovalStore,
  settleApproval,
  settleExpiredApprovals,
  type ApprovalStore,
  type PostgresApprovalStore,
} from 'loopzero/server/agent'

import { z } from 'zod'

import { getPool, type Database } from '../db'
import { botApprovals } from '../db/schema'
import type { BotChannel } from './conversation'
import { destinationOfPlace } from './reminders'
import { deliveryChannel, type RoutineOutbox } from './routine-delivery'
import { routineOutbox } from './routine-outbox'
import type { DeferredCall, ToolDecision } from './runtime-turn'

/** The agent name the bots' approvals are kept under in LoopZero's approval store. */
export const BOT_APPROVAL_AGENT = 'bot'

/** The job that applies the owner's tap and resumes the bot's turn. */
export const APPROVAL_JOB = 'bot-approval'

/** How long a request waits for the owner before it is answered as denied. */
export const APPROVAL_TIMEOUT_MS = 24 * 60 * 60 * 1000

/** The tools that wait for the owner's tap where a chat has buttons, and what each asks. */
export const GATED_TOOLS = {
  start_task: {
    question: 'Start this task?',
    timeout: APPROVAL_TIMEOUT_MS,
    onTimeout: 'abort' as const,
  },
}

/** The channels whose conversations have buttons: Telegram, and the groups of Telegram and Slack. */
export function hasApprovalButtons(channel: BotChannel): boolean {
  return channel === 'telegram' || channel === 'group'
}

const DATA_PREFIX = 'task'

/** The Approve and Deny buttons of one request. */
export function approvalButtons(approvalId: string): NonNullable<DeliveryRequest['buttons']> {
  return [
    [
      { label: 'Approve', action: { kind: 'callback', data: `${DATA_PREFIX}:yes:${approvalId}` } },
      { label: 'Deny', action: { kind: 'callback', data: `${DATA_PREFIX}:no:${approvalId}` } },
    ],
  ]
}

/** The request a button's data answers, or null for any other button. */
export function readApprovalData(data: string): { approvalId: string; approved: boolean } | null {
  const [prefix, answer, approvalId] = data.split(':')
  if (prefix !== DATA_PREFIX || !approvalId || (answer !== 'yes' && answer !== 'no')) return null
  return { approvalId, approved: answer === 'yes' }
}

/** The owner's answer to one request, as the `bot-approval` job takes it. */
export const approvalTapSchema = z.object({
  approvalId: z.string().min(1),
  approved: z.boolean(),
  /** Who tapped, such as `telegram:7528967933` or `slack:U123`. */
  by: z.string().min(1),
})

export type ApprovalTap = z.infer<typeof approvalTapSchema>

export type ApprovalTapJob = {
  name: typeof APPROVAL_JOB
  input: ApprovalTap
  idempotencyKey: string
}

/** The job of a tap, keyed by the request: the first tap answers it, a second one is the same job. */
export function approvalTapJob(tap: ApprovalTap): ApprovalTapJob {
  return { name: APPROVAL_JOB, input: tap, idempotencyKey: `approval-tap:${tap.approvalId}` }
}

/** What the owner reads above the buttons: who asks, the tool, and what the model asked it. */
export function approvalRequestText(
  botName: string,
  call: Pick<DeferredCall, 'toolName' | 'input'>,
) {
  const task = typeof call.input.task === 'string' ? call.input.task : null
  const asked = task ? `start the *${task}* task` : `run \`${call.toolName}\``
  const kinds = Array.isArray(call.input.kinds) ? ` (${call.input.kinds.join(', ')})` : ''
  return `*${botName}* asks to ${asked}${kinds}. It starts only once you approve.`
}

/** Raised when a request cannot be asked or answered where it was made. */
export class ApprovalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ApprovalError'
  }
}

/** Where the turn that asked was: the bot and its conversation. */
export type ApprovalPlace = {
  botId: string
  botName: string
  channel: BotChannel
  chatKey: string | null
}

/** A request kept in `bot_approvals`, as the resume reads it. */
export type PendingApproval = typeof botApprovals.$inferSelect

/**
 * Keeps a call the run stopped at and asks the owner, with buttons, in the conversation the bot
 * was asked in (the owner's own Telegram chat for a private message). The record goes to the
 * approval store, where the tap or the expiry sweep finds it, and the place to `bot_approvals`, so
 * the resumed answer goes back to the same conversation.
 */
export async function askForApproval(
  db: Database,
  place: ApprovalPlace,
  call: DeferredCall & { sessionId: string },
  deps: ApprovalDeps & { now?: Date },
): Promise<void> {
  const destination = destinationOfPlace(
    { channel: place.channel === 'telegram' ? 'telegram' : 'group', chatKey: place.chatKey },
    deps.ownerChatId,
  )
  if (!destination) {
    throw new ApprovalError(
      `@${place.botName} asked for approval where no button reaches the owner`,
    )
  }
  await db.insert(botApprovals).values({
    approvalId: call.approvalId,
    botId: place.botId,
    sessionId: call.sessionId,
    toolName: call.toolName,
    input: call.input,
    channel: place.channel,
    chatKey: place.chatKey,
  })
  const options = GATED_TOOLS[call.toolName as keyof typeof GATED_TOOLS]
  await deps.store.put({
    schemaVersion: 1,
    approvalId: call.approvalId,
    agentName: BOT_APPROVAL_AGENT,
    sessionId: call.sessionId,
    toolUseId: call.toolUseId,
    toolName: call.toolName,
    question: call.question,
    expiresAt: (deps.now ?? new Date()).getTime() + (options?.timeout ?? APPROVAL_TIMEOUT_MS),
    onTimeout: options?.onTimeout ?? 'abort',
  })
  await deps.outbox.send(
    {
      platform: destination.platform,
      channel: deliveryChannel(destination),
      text: approvalRequestText(place.botName, call),
      format: 'markdown',
      buttons: approvalButtons(call.approvalId),
    },
    { key: `approval:${call.approvalId}` },
  )
}

/** Resumes the turn that asked, with the owner's answers, and delivers what the bot says then. */
export type ResumeApproval = (
  pending: PendingApproval,
  decisions: readonly ToolDecision[],
) => Promise<unknown>

/**
 * Applies the owner's answer to a request: the record is taken from the store first, so two taps
 * resume the turn once, and put back when the resume fails, so the owner can tap again. A request
 * already answered, expired and swept, or unknown is `not_pending`.
 */
export async function answerApproval(
  db: Database,
  approvalId: string,
  approved: boolean,
  deps: { store: ApprovalStore; resume: ResumeApproval },
): Promise<'settled' | 'not_pending'> {
  const outcome = await settleApproval(
    deps.store,
    approvalId,
    approved ? { approved: true } : { approved: false, reason: 'The owner denied it.' },
    (record, decision) => resumeKept(db, record.approvalId, decision, deps.resume),
    { agentName: BOT_APPROVAL_AGENT },
  )
  return outcome.status
}

/** Resumes every request nobody answered in time with its timeout's answer, a denial. */
export async function settleExpiredRequests(
  db: Database,
  deps: { store: ApprovalStore; resume: ResumeApproval; now?: number },
): Promise<number> {
  return settleExpiredApprovals(
    deps.store,
    (record, decision) => resumeKept(db, record.approvalId, decision, deps.resume),
    deps.now !== undefined ? { now: deps.now } : {},
  )
}

/**
 * Keeps one answer and resumes the turn once every request it made has one. A model can ask for two
 * tasks in one step, and the runtime resumes only with a decision for each; the answer that
 * completes the set is the one that resumes. The rows are locked while the answer is written, so two
 * taps at the same moment cannot both see the other one missing.
 */
async function resumeKept(
  db: Database,
  approvalId: string,
  decision: ToolDecision,
  resume: ResumeApproval,
) {
  const [pending] = await db
    .select()
    .from(botApprovals)
    .where(eq(botApprovals.approvalId, approvalId))
  if (!pending) throw new ApprovalError(`No conversation is kept for request ${approvalId}`)
  const sameTurn = eq(botApprovals.sessionId, pending.sessionId)
  const decisions = await db.transaction(async (tx) => {
    const asked = await tx
      .select({ approvalId: botApprovals.approvalId, decision: botApprovals.decision })
      .from(botApprovals)
      .where(sameTurn)
      .orderBy(asc(botApprovals.approvalId))
      .for('update')
    await tx.update(botApprovals).set({ decision }).where(eq(botApprovals.approvalId, approvalId))
    return asked.map((a) => (a.approvalId === approvalId ? decision : a.decision))
  })
  const answered = decisions.filter((d) => d !== null)
  if (answered.length < decisions.length) return
  await resume(pending, answered)
  await db.delete(botApprovals).where(sameTurn)
}

/** What asking the owner needs: the approval store, the outbox and the owner's Telegram chat. */
export type ApprovalDeps = {
  store: ApprovalStore
  outbox: RoutineOutbox
  ownerChatId: number | null
}

/** The production wiring: the store in Postgres, the gateway's outbox, `TELEGRAM_OWNER_ID`. */
export async function defaultApprovalDeps(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ApprovalDeps> {
  const owner = Number(env.TELEGRAM_OWNER_ID)
  return {
    store: await approvalStore(),
    outbox: routineOutbox(),
    ownerChatId: env.TELEGRAM_OWNER_ID && Number.isSafeInteger(owner) ? owner : null,
  }
}

let shared: Promise<PostgresApprovalStore> | undefined

/** LoopZero's approval store in the app's Postgres, its table created on first use. */
export function approvalStore(): Promise<PostgresApprovalStore> {
  shared ??= (async () => {
    const store = createPostgresApprovalStore({ pool: getPool() })
    await store.migrate()
    return store
  })().catch((error: unknown) => {
    shared = undefined
    throw error
  })
  return shared
}
