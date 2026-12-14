import { and, asc, eq, isNotNull, isNull, lte, notInArray, sql } from 'drizzle-orm'
import { z } from 'zod'

import { BRAND_CHANNEL } from '../../shared/brand'
import { AGENDA_NAMES, cardAgenda } from '../../shared/meetings'
import type { Database } from '../db'
import { bots, drafts, projects, slackWorkspaces } from '../db/schema'
import { AUTOPILOT_CHANNELS } from '../queue/rules'

/** A social card as the owner reads it in Slack. */
export type SlackCard = {
  id: string
  channel: string
  title: string | null
  body: string
  rationale: string | null
  projectName: string
  /** The blog article the post points to, when it sums one up. */
  article: string | null
  /** What the channel's publisher reads; a meeting card names its agenda here. */
  payload?: Record<string, unknown> | null
}

type TextObject = { type: 'mrkdwn'; text: string }
export type CardBlock =
  | { type: 'section'; text: TextObject }
  | { type: 'context'; elements: TextObject[] }
  | {
      type: 'actions'
      elements: (
        | {
            type: 'button'
            text: { type: 'plain_text'; text: string }
            value: string
            style?: 'primary'
          }
        | { type: 'button'; text: { type: 'plain_text'; text: string }; url: string; value: string }
      )[]
    }

/** Slack shows at most this many characters in one section. */
const SECTION_MAX = 3000
const CUT = '\n[cut here: the full text is in the queue]'

/** How long a card waits in Slack before its one reminder. */
export const REMIND_AFTER_MS = 8 * 3_600_000

const quote = (text: string) =>
  text
    .split('\n')
    .map((line) => `> ${line}`)
    .join('\n')

function fit(text: string, room: number) {
  return text.length <= room ? text : text.slice(0, room - CUT.length) + CUT
}

/**
 * The message for one card: who sends it, what it is, the text as it will go out, why it was
 * written, and the buttons. Publish and Skip decide the card; Adjust opens the queue, where the
 * text can be edited.
 */
export function slackCardMessage(
  card: SlackCard,
  opts: { sender: string; queueUrl: string; reminder?: boolean },
): { text: string; blocks: CardBlock[] } {
  const brand = card.channel === BRAND_CHANNEL
  const agenda = cardAgenda(card)
  // A reply is no post of its own; the owner reads where it goes as plain words.
  const where = card.channel === 'x-reply' ? 'X' : card.channel
  const what = card.title
    ? `*${card.title}*`
    : brand
      ? 'A brand kit change'
      : `A ${card.channel} post`
  const head = agenda
    ? opts.reminder
      ? `*${opts.sender}*: still waiting for you, an action from the ${AGENDA_NAMES[agenda]} meeting for ${card.projectName}.`
      : `*${opts.sender}*: Action from the ${AGENDA_NAMES[agenda]} meeting for ${card.projectName}: ${what}. It starts only when you tap Publish.`
    : brand
      ? opts.reminder
        ? `*${opts.sender}*: still waiting for you, a brand kit change for ${card.projectName}.`
        : `*${opts.sender}*: ${what} for ${card.projectName}. The kit changes only when you tap Publish; the previews are in the queue.`
      : opts.reminder
        ? `*${opts.sender}*: still waiting for you, ${what.charAt(0).toLowerCase()}${what.slice(1)} for ${card.projectName} on ${where}.`
        : `*${opts.sender}*: ${what} for ${card.projectName} is ready to go out on ${where}. It goes out only when you tap Publish.`
  const blocks: CardBlock[] = [{ type: 'section', text: { type: 'mrkdwn', text: head } }]
  if (card.article) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `The article is live: ${card.article}` }],
    })
  }
  blocks.push({
    type: 'section',
    text: { type: 'mrkdwn', text: fit(quote(card.body), SECTION_MAX) },
  })
  const replyTo = card.channel === 'x-reply' ? card.payload?.replyTo : undefined
  if (typeof replyTo === 'string') {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Replies to: ${replyTo}` }],
    })
  }
  const comment = card.channel === 'linkedin' ? card.payload?.comment : undefined
  if (typeof comment === 'string') {
    blocks.push({
      type: 'context',
      elements: [
        { type: 'mrkdwn', text: `First comment, posted right after the post: ${comment}` },
      ],
    })
  }
  if (card.rationale) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: fit(`Why: ${card.rationale}`, SECTION_MAX) }],
    })
  }
  blocks.push({
    type: 'actions',
    elements: [
      {
        type: 'button',
        text: { type: 'plain_text', text: 'Publish' },
        value: `card:publish:${card.id}`,
        style: 'primary',
      },
      { type: 'button', text: { type: 'plain_text', text: 'Skip' }, value: `card:skip:${card.id}` },
      {
        type: 'button',
        // A brand change or a meeting action cannot be edited; the queue shows what it is.
        text: {
          type: 'plain_text',
          text: brand ? 'See previews' : agenda ? 'Open the queue' : 'Adjust',
        },
        url: opts.queueUrl,
        value: `card:adjust:${card.id}`,
      },
    ],
  })
  return { text: head, blocks }
}

const UUID = z.uuid()

/** The decision a card button stands for, or null for any other button (Adjust only opens a page). */
export function readCardPress(data: string): { action: 'publish' | 'skip'; cardId: string } | null {
  const [prefix, action, cardId] = data.split(':')
  if (prefix !== 'card' || (action !== 'publish' && action !== 'skip')) return null
  return UUID.safeParse(cardId).success ? { action, cardId: cardId! } : null
}

/**
 * The name the owner's messages go out under: the project's lead, the first strategy bot that
 * watches the queue (Luis on LoopScale), or LoopGTM when the project has none.
 */
export async function leadBotName(db: Database, projectId: string): Promise<string> {
  const [lead] = await db
    .select({ name: bots.name })
    .from(bots)
    .where(
      and(
        eq(bots.projectId, projectId),
        eq(bots.enabled, true),
        eq(bots.stage, 'strategy'),
        sql`${bots.tools} @> '["pending_cards"]'::jsonb`,
      ),
    )
    .orderBy(asc(bots.createdAt))
    .limit(1)
  return lead?.name ?? 'LoopGTM'
}

/** The projects on autopilot that are linked to a Slack workspace, where their cards go. */
const onAutopilotWithSlack = and(
  eq(projects.autopilot, true),
  sql`exists (select 1 from ${slackWorkspaces} where ${slackWorkspaces.projectId} = ${projects.id})`,
)

/**
 * The social cards that should go to the owner in Slack now: waiting, not sent yet, in a project
 * on autopilot. A card that sums up an article waits until the article answers on the site, so a
 * tap on Publish never links a missing page.
 */
export async function cardsToSend(
  db: Database,
  isLive: (url: string) => Promise<boolean>,
): Promise<{ id: string; version: number }[]> {
  const rows = await db
    .select({ id: drafts.id, version: drafts.version, payload: drafts.payload })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(
      and(
        onAutopilotWithSlack,
        eq(drafts.status, 'draft'),
        isNull(drafts.slackSentAt),
        notInArray(drafts.channel, [...AUTOPILOT_CHANNELS]),
      ),
    )
    .orderBy(asc(drafts.createdAt))
  const ready: { id: string; version: number }[] = []
  for (const row of rows) {
    const article = row.payload?.article
    if (typeof article === 'string' && !(await isLive(article))) continue
    ready.push({ id: row.id, version: row.version })
  }
  return ready
}

/** The cards sent to Slack at least {@link REMIND_AFTER_MS} ago that still wait and were never reminded. */
export async function cardsToRemind(db: Database, now = new Date()): Promise<{ id: string }[]> {
  return db
    .select({ id: drafts.id })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(
      and(
        onAutopilotWithSlack,
        eq(drafts.status, 'draft'),
        isNotNull(drafts.slackSentAt),
        lte(drafts.slackSentAt, new Date(now.getTime() - REMIND_AFTER_MS)),
        isNull(drafts.slackRemindedAt),
      ),
    )
}

/** Where the owner reads a project's cards in Slack: the workspace and the owner's direct messages. */
export type OwnerSlack = { teamId: string; ownerUserId: string }

/**
 * Sends one card to the owner, if it still waits, and marks it sent or reminded once Slack took
 * it. A failed send rises with the card unmarked, so the job tries again.
 */
export async function deliverSlackCard(
  db: Database,
  input: { cardId: string; reminder: boolean },
  send: (
    target: { teamId: string; projectId: string },
    card: SlackCard,
    sender: string,
  ) => Promise<void>,
): Promise<'sent' | 'not_waiting'> {
  const [row] = await db
    .select({
      id: drafts.id,
      channel: drafts.channel,
      title: drafts.title,
      body: drafts.body,
      rationale: drafts.rationale,
      payload: drafts.payload,
      projectId: drafts.projectId,
      projectName: projects.name,
      sentAt: drafts.slackSentAt,
      remindedAt: drafts.slackRemindedAt,
      teamId: slackWorkspaces.teamId,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .innerJoin(slackWorkspaces, eq(slackWorkspaces.projectId, drafts.projectId))
    .where(and(eq(drafts.id, input.cardId), eq(drafts.status, 'draft')))
    .orderBy(asc(slackWorkspaces.installedAt))
    .limit(1)
  if (!row || (input.reminder ? row.remindedAt : row.sentAt)) return 'not_waiting'
  const article = row.payload?.article
  await send(
    { teamId: row.teamId, projectId: row.projectId },
    {
      id: row.id,
      channel: row.channel,
      title: row.title,
      body: row.body,
      rationale: row.rationale,
      projectName: row.projectName,
      article: typeof article === 'string' ? article : null,
      payload: row.payload,
    },
    await leadBotName(db, row.projectId),
  )
  await db
    .update(drafts)
    .set(input.reminder ? { slackRemindedAt: sql`now()` } : { slackSentAt: sql`now()` })
    .where(eq(drafts.id, row.id))
  return 'sent'
}
