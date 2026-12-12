import { and, eq, isNull, sql } from 'drizzle-orm'
import type { OutboundButtonRows } from 'loopzero-gateway'

import { BRAND_CHANNEL } from '../../shared/brand'
import { AGENDA_NAMES, cardAgenda } from '../../shared/meetings'
import type { Database } from '../db'
import { drafts, projects } from '../db/schema'
import { DecisionError, DoesNotFitError } from '../queue/store'
import { MAX_MESSAGE_CHARS } from './bot'
import type { ButtonPress } from './updates'

export type { ButtonPress }

/** A waiting card as the owner sees it on Telegram. */
export type CardToSend = {
  id: string
  agent: string
  channel: string
  title: string | null
  body: string
  rationale: string | null
  projectName: string
  /** What the channel's publisher reads; a meeting card names its agenda here. */
  payload?: Record<string, unknown> | null
}

/** Telegram shows at most this much of a toast after a button press. */
const MAX_TOAST_CHARS = 200

const CUT = '\n[cut here: the full text is in the queue]'

/**
 * The message for one card: what it is, the text, why the agent wrote it, and its two buttons. A
 * brand kit change says so, and points to the queue, where its before and after previews are.
 */
export function cardMessage(
  card: CardToSend,
  opts: { queueUrl?: string } = {},
): { text: string; buttons: OutboundButtonRows } {
  const brand = card.channel === BRAND_CHANNEL
  const agenda = cardAgenda(card)
  const head = [
    brand
      ? `Brand kit change · ${card.projectName}`
      : agenda
        ? `Action from the ${AGENDA_NAMES[agenda]} meeting · ${card.projectName}`
        : `New card for ${card.channel} · ${card.projectName}`,
    card.title ?? '',
  ]
    .filter(Boolean)
    .join('\n')
  const previews = brand && opts.queueUrl ? `\n\nPreviews: ${opts.queueUrl}` : ''
  const why = `${card.rationale ? `\n\nWhy: ${card.rationale}` : ''}${previews}`
  const room = MAX_MESSAGE_CHARS - head.length - why.length - 2
  const body = card.body.length <= room ? card.body : card.body.slice(0, room - CUT.length) + CUT
  return {
    text: `${head}\n\n${body}${why}`,
    buttons: [
      [
        { label: 'Approve', action: { kind: 'callback', data: `approve:${card.id}` } },
        { label: 'Skip', action: { kind: 'callback', data: `skip:${card.id}` } },
      ],
    ],
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The decision a button stands for, or null for data no card button carries. */
export function parseButton(data: string): { action: 'approve' | 'skip'; cardId: string } | null {
  const [action, cardId] = data.split(':')
  if ((action !== 'approve' && action !== 'skip') || !cardId || !UUID.test(cardId)) return null
  return { action, cardId }
}

/** The reason a card skipped from the phone carries. */
export const SKIPPED_ON_TELEGRAM = 'Skipped on Telegram'

/**
 * Applies the owner's press on a card's button. Anyone else's press decides nothing. A card already
 * decided in the app gets the reason as a toast; either way the buttons come off the message.
 */
export async function pressButton(
  press: ButtonPress,
  deps: {
    ownerId: number | null
    decide: (cardId: string, action: 'approve' | 'skip') => Promise<unknown>
    answer: (callbackId: string, text: string) => Promise<void>
    clearButtons: (chatId: number, messageId: number) => Promise<void>
  },
): Promise<'approve' | 'skip' | 'refused' | 'conflict' | 'unknown'> {
  const toast = (text: string) => deps.answer(press.callbackId, text.slice(0, MAX_TOAST_CHARS))
  if (deps.ownerId === null || press.fromId !== deps.ownerId) {
    await toast('Only the owner can approve or skip cards')
    return 'refused'
  }
  const button = parseButton(press.data)
  if (!button) {
    await toast('This button no longer works')
    return 'unknown'
  }
  let decided: unknown
  try {
    decided = await deps.decide(button.cardId, button.action)
  } catch (error) {
    if (error instanceof DecisionError || error instanceof DoesNotFitError) {
      await toast(error.message)
      await deps.clearButtons(press.chatId, press.messageId)
      return 'conflict'
    }
    const reason = error instanceof Error ? error.message : String(error)
    await toast(`Could not decide the card: ${reason}`)
    throw error
  }
  if (decided === undefined) {
    await toast('This card is no longer in the queue')
    await deps.clearButtons(press.chatId, press.messageId)
    return 'conflict'
  }
  await toast(button.action === 'approve' ? 'Approved' : 'Skipped')
  await deps.clearButtons(press.chatId, press.messageId)
  return button.action
}

/** The job that sends one card to the owner on Telegram, retried until Telegram takes it. */
export const CARD_DELIVERY_JOB = 'telegram-card'

/** How long a card's key stays taken after its job ended: a card is sent once per version. */
const CARD_KEY_SECONDS = 7 * 86_400

/** The part of the job queue the cards use. */
export type CardQueue = (job: {
  name: string
  input: { cardId: string }
  idempotencyKey: string
  keepKeyForSeconds: number
}) => Promise<unknown>

/**
 * Queues a send for every card waiting for the owner that Telegram has not taken yet. Nothing is
 * marked here: the job marks the card once Telegram took it, so a process that stops in between
 * leaves the card for the next run, and the key of the card's version keeps it from being queued twice.
 */
export async function queueNewCards(db: Database, enqueue: CardQueue) {
  const waiting = await db
    .select({ id: drafts.id, version: drafts.version })
    .from(drafts)
    .where(and(eq(drafts.status, 'draft'), isNull(drafts.telegramSentAt)))
    .orderBy(drafts.createdAt)
  for (const card of waiting) {
    await enqueue({
      name: CARD_DELIVERY_JOB,
      input: { cardId: card.id },
      idempotencyKey: `telegram-card:${card.id}:${card.version}`,
      keepKeyForSeconds: CARD_KEY_SECONDS,
    })
  }
}

/**
 * Sends one card, if it still waits for the owner and Telegram has not taken it, and marks it
 * once Telegram did. A failed send rises with the card unmarked, so the queue tries it again.
 */
export async function deliverCard(
  db: Database,
  cardId: string,
  send: (card: CardToSend) => Promise<void>,
) {
  const [card] = await db
    .select({
      id: drafts.id,
      agent: drafts.agent,
      channel: drafts.channel,
      title: drafts.title,
      body: drafts.body,
      rationale: drafts.rationale,
      payload: drafts.payload,
      projectName: projects.name,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(and(eq(drafts.id, cardId), eq(drafts.status, 'draft'), isNull(drafts.telegramSentAt)))
  if (!card) return
  await send(card)
  await db
    .update(drafts)
    .set({ telegramSentAt: sql`now()` })
    .where(eq(drafts.id, card.id))
}
