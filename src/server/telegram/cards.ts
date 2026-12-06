import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { OutboundButtonRows } from 'loopzero-gateway'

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
}

/** Telegram shows at most this much of a toast after a button press. */
const MAX_TOAST_CHARS = 200

const CUT = '\n[cut here: the full text is in the queue]'

/** The message for one card: what it is, the text, why the agent wrote it, and its two buttons. */
export function cardMessage(card: CardToSend): { text: string; buttons: OutboundButtonRows } {
  const head = [`New card for ${card.channel} · ${card.projectName}`, card.title ?? '']
    .filter(Boolean)
    .join('\n')
  const why = card.rationale ? `\n\nWhy: ${card.rationale}` : ''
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

/**
 * Sends every card waiting for the owner that Telegram has not seen yet, once each. A card is
 * marked before it is sent, so two runs never send it twice; a failed send unmarks it for the next
 * run, and the failures rise after the other cards went out.
 */
export async function sendNewCards(db: Database, send: (card: CardToSend) => Promise<void>) {
  const claimed = await db
    .update(drafts)
    .set({ telegramSentAt: sql`now()` })
    .where(and(eq(drafts.status, 'draft'), isNull(drafts.telegramSentAt)))
    .returning({ id: drafts.id })
  if (claimed.length === 0) return
  const cards = await db
    .select({
      id: drafts.id,
      agent: drafts.agent,
      channel: drafts.channel,
      title: drafts.title,
      body: drafts.body,
      rationale: drafts.rationale,
      projectName: projects.name,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(
      inArray(
        drafts.id,
        claimed.map((c) => c.id),
      ),
    )
    .orderBy(drafts.createdAt)
  const failures: string[] = []
  for (const card of cards) {
    try {
      await send(card)
    } catch (error) {
      await db.update(drafts).set({ telegramSentAt: null }).where(eq(drafts.id, card.id))
      failures.push(`card ${card.id}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  if (failures.length > 0) {
    throw new Error(`Could not send ${failures.length} card(s) to Telegram: ${failures.join('; ')}`)
  }
}
