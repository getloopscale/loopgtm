import { and, asc, eq, gte, isNotNull, isNull, lte, ne, notInArray, sql } from 'drizzle-orm'
import { z } from 'zod'

import { BRAND_CHANNEL } from '../../shared/brand'
import { blogArticleUrls } from '../../shared/brave'
import { cardVideo } from '../../shared/card-media'
import { AGENDA_NAMES, cardAgenda, NOT_PUBLISHED_CHANNELS } from '../../shared/meetings'
import type { Database } from '../db'
import { articles, bots, drafts, projects, slackWorkspaces } from '../db/schema'
import { AUTOPILOT_CHANNELS } from '../queue/rules'
import type { SlackMessageRef } from './owner'

/** A social card as the owner reads it in Slack. */
export type SlackCard = {
  id: string
  /** The handle of the bot that wrote it. */
  agent: string
  channel: string
  title: string | null
  body: string
  rationale: string | null
  projectName: string
  /** The blog article the post points to, when it sums one up. */
  article: string | null
  /** What the channel's publisher reads; a meeting card names its agenda here. */
  payload?: Record<string, unknown> | null
  /** The images and videos that go out with the post. */
  media?: readonly { url: string; alt: string }[]
}

/** What became of a card, as its Slack message tells it once it no longer waits. */
export type CardOutcome = {
  status: string
  externalUrl: string | null
  skipReason: string | null
  scheduledFor: Date | null
  error: string | null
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

/** The cards that stay in the owner's direct messages: they change the project, nothing goes out. */
const PRIVATE_CHANNELS: ReadonlySet<string> = new Set(NOT_PUBLISHED_CHANNELS)

/** One line per file that goes out with the post, with a link to see it before deciding. */
function mediaBlocks(card: SlackCard, queueUrl: string): CardBlock[] {
  return (card.media ?? []).map((file) => {
    const video = cardVideo(file.url)
    const kind = video ? `Video (${video.ratio})` : 'Image'
    const name = file.alt.replace(/[<>|&]/g, ' ')
    return {
      type: 'context',
      elements: [
        {
          type: 'mrkdwn',
          text: `${kind} that goes out with it: <${new URL(file.url, queueUrl).toString()}|${name || 'open'}>`,
        },
      ],
    }
  })
}

/**
 * The message for one card: who sends it, what it is, the text as it will go out, why it was
 * written, and the buttons. Publish and Skip decide the card; Adjust opens the queue, where the
 * text can be edited.
 */
export function slackCardMessage(
  card: SlackCard,
  opts: {
    sender: string
    queueUrl: string
    reminder?: boolean
    mention?: string
    /** The account the post goes out from, see `social/accounts.ts`. */
    account?: string | null
  },
): { text: string; blocks: CardBlock[] } {
  const brand = card.channel === BRAND_CHANNEL
  const agenda = cardAgenda(card)
  // A reply or a repost is no post of its own; the owner reads where it goes as plain words.
  const where = onX(card.channel) ? 'X' : card.channel
  const what = card.title
    ? `*${card.title}*`
    : brand
      ? 'A brand kit change'
      : `A ${card.channel} post`
  // A channel stays silent for most people unless the message names them.
  const mention = opts.mention ? `<@${opts.mention}> ` : ''
  const words = agenda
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
  const head = `${mention}${words}`
  const blocks: CardBlock[] = [{ type: 'section', text: { type: 'mrkdwn', text: head } }]
  if (opts.account) {
    blocks.push({
      type: 'context',
      elements: [{ type: 'mrkdwn', text: `Goes out from: *${opts.account}*` }],
    })
  }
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
  blocks.push(...mediaBlocks(card, opts.queueUrl))
  const target = cardTargetLine(card)
  if (target) blocks.push({ type: 'context', elements: [{ type: 'mrkdwn', text: target }] })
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

/** Channels a bot's browser acts on someone's post on X with. */
const onX = (channel: string) => channel === 'x-reply' || channel === 'x-repost'

/** The post a reply or a repost acts on, or the card it waits for; null on other channels. */
export function cardTargetLine(card: {
  channel: string
  payload?: Record<string, unknown> | null
}) {
  if (!onX(card.channel)) return null
  const verb = card.channel === 'x-reply' ? 'Replies to' : 'Reposts'
  const url = card.payload?.[card.channel === 'x-reply' ? 'replyTo' : 'repostOf']
  if (typeof url === 'string') return `${verb}: ${url}`
  const after = card.payload?.afterCard
  return typeof after === 'string'
    ? `${verb} the X post of card ${after}, once that card goes out`
    : null
}

/** The time in the reader's own time zone, with UTC for a client that cannot show it. */
const slackTime = (at: Date) =>
  `<!date^${Math.floor(at.getTime() / 1000)}^{time}|${at.toISOString().slice(11, 16)} UTC>`

function outcomeText(card: SlackCard, outcome: CardOutcome, queueUrl: string): string {
  const where = onX(card.channel) ? 'X' : card.channel
  switch (outcome.status) {
    case 'published':
      return PRIVATE_CHANNELS.has(card.channel)
        ? '*Approved.*'
        : `*Published* on ${where}${outcome.externalUrl ? `: ${outcome.externalUrl}` : '.'}`
    case 'skipped':
      return `*Skipped.* It will not go out.${outcome.skipReason ? ` Reason: ${outcome.skipReason}` : ''}`
    case 'scheduled':
      return `*Approved.* It goes out${outcome.scheduledFor ? ` at ${slackTime(outcome.scheduledFor)}` : ' later'}.`
    case 'failed':
      return `*Not published.* ${outcome.error ?? 'The channel refused it.'} See it in the queue: ${queueUrl}`
    case 'needs_check':
      return `*Check the channel.* The post may or may not be there. Say which in the queue: ${queueUrl}`
    default:
      return '*Approved.* It goes out now.'
  }
}

/** The message of a card that was decided: what happened, then the text, with no buttons left. */
export function slackDecidedMessage(
  card: SlackCard,
  outcome: CardOutcome,
  opts: { queueUrl: string },
): { text: string; blocks: CardBlock[] } {
  const text = fit(outcomeText(card, outcome, opts.queueUrl), SECTION_MAX)
  return {
    text,
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text } },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: fit(quote(card.body), SECTION_MAX) },
      },
      ...mediaBlocks(card, opts.queueUrl),
    ],
  }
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
 * What a card's Slack message shows: the same value means the message is up to date. A waiting card
 * also names its account, so a change of the bot's account or of the LinkedIn page counts too.
 */
const shown = sql<string>`${drafts.status} || ':' || ${drafts.version} || case when ${drafts.status} = 'draft' then coalesce((
  select ':' || md5(concat_ws('|', b.browser_profile, b.posts_with_x_connection, p.linkedin_page))
  from bots b join projects p on p.id = b.project_id
  where b.project_id = "drafts"."project_id" and b.handle = "drafts"."agent"), '') else '' end`

async function cardRow(db: Database, cardId: string) {
  const [row] = await db
    .select({
      id: drafts.id,
      agent: drafts.agent,
      channel: drafts.channel,
      title: drafts.title,
      body: drafts.body,
      rationale: drafts.rationale,
      payload: drafts.payload,
      media: drafts.media,
      status: drafts.status,
      externalUrl: drafts.externalUrl,
      skipReason: drafts.skipReason,
      scheduledFor: drafts.scheduledFor,
      error: drafts.error,
      projectId: drafts.projectId,
      projectName: projects.name,
      sentAt: drafts.slackSentAt,
      remindedAt: drafts.slackRemindedAt,
      slackChannelId: drafts.slackChannelId,
      slackTs: drafts.slackTs,
      slackShown: drafts.slackShown,
      shown,
      teamId: slackWorkspaces.teamId,
      publishChannelId: slackWorkspaces.publishChannelId,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .innerJoin(slackWorkspaces, eq(slackWorkspaces.projectId, drafts.projectId))
    .where(eq(drafts.id, cardId))
    .orderBy(asc(slackWorkspaces.installedAt))
    .limit(1)
  return row
}

type CardRow = NonNullable<Awaited<ReturnType<typeof cardRow>>>

function cardOf(row: CardRow): SlackCard {
  const article = row.payload?.article
  return {
    id: row.id,
    agent: row.agent,
    channel: row.channel,
    title: row.title,
    body: row.body,
    rationale: row.rationale,
    projectName: row.projectName,
    article: typeof article === 'string' ? article : null,
    payload: row.payload,
    media: row.media,
  }
}

const messageOf = (row: CardRow): SlackMessageRef | null =>
  row.slackChannelId && row.slackTs ? { channelId: row.slackChannelId, ts: row.slackTs } : null

/** Where a card goes: the publishing channel, or null for the owner's direct messages. */
export type CardTarget = {
  teamId: string
  projectId: string
  channelId: string | null
  /** For a reminder, the card's own message, which the reminder goes under. */
  under: SlackMessageRef | null
}

/**
 * Sends one card to the owner, if it still waits, and marks it sent or reminded once Slack took
 * it. What goes out to the public is sent to the workspace's publishing channel when it has one.
 * A failed send rises with the card unmarked, so the job tries again.
 */
export async function deliverSlackCard(
  db: Database,
  input: { cardId: string; reminder: boolean },
  send: (target: CardTarget, card: SlackCard, sender: string) => Promise<SlackMessageRef>,
): Promise<'sent' | 'not_waiting'> {
  const row = await cardRow(db, input.cardId)
  if (!row || row.status !== 'draft' || (input.reminder ? row.remindedAt : row.sentAt)) {
    return 'not_waiting'
  }
  const under = input.reminder ? messageOf(row) : null
  const sent = await send(
    {
      teamId: row.teamId,
      projectId: row.projectId,
      channelId: PRIVATE_CHANNELS.has(row.channel) ? null : row.publishChannelId,
      under,
    },
    cardOf(row),
    await leadBotName(db, row.projectId),
  )
  // A reminder under the card is only a nudge; the card's own message stays the one to update.
  const message = under
    ? {}
    : { slackChannelId: sent.channelId, slackTs: sent.ts, slackShown: row.shown }
  await db
    .update(drafts)
    .set({
      ...message,
      ...(input.reminder ? { slackRemindedAt: sql`now()` } : { slackSentAt: sql`now()` }),
    })
    .where(eq(drafts.id, row.id))
  return 'sent'
}

/** The cards whose Slack message no longer says where they are: decided, published or edited since. */
export async function cardsToRefresh(db: Database): Promise<{ id: string; shown: string }[]> {
  return db
    .select({ id: drafts.id, shown })
    .from(drafts)
    .where(
      and(
        isNotNull(drafts.slackTs),
        // On its way out for a few seconds; what it becomes is what the message should say.
        ne(drafts.status, 'publishing'),
        sql`${drafts.slackShown} is distinct from ${shown}`,
      ),
    )
}

/** Updates a card's Slack message to where the card is now, so the channel keeps the history. */
export async function refreshSlackCard(
  db: Database,
  cardId: string,
  opts: {
    queueUrl: string
    account: (card: { projectId: string; agent: string; channel: string }) => Promise<string | null>
  },
  update: (
    teamId: string,
    ref: SlackMessageRef,
    message: ReturnType<typeof slackCardMessage>,
  ) => Promise<void>,
): Promise<'updated' | 'up_to_date'> {
  const row = await cardRow(db, cardId)
  const ref = row ? messageOf(row) : null
  if (!row || !ref || row.status === 'publishing' || row.slackShown === row.shown) {
    return 'up_to_date'
  }
  const card = cardOf(row)
  await update(
    row.teamId,
    ref,
    row.status === 'draft'
      ? slackCardMessage(card, {
          queueUrl: opts.queueUrl,
          sender: await leadBotName(db, row.projectId),
          account: await opts.account(row),
        })
      : slackDecidedMessage(card, row, opts),
  )
  await db.update(drafts).set({ slackShown: row.shown }).where(eq(drafts.id, row.id))
  return 'updated'
}

/** How long after its publish an article may still be announced; an older one is no news. */
const ANNOUNCE_WITHIN_MS = 24 * 3_600_000

/** An article that went online, and the publishing channel that should hear of it. */
export type LiveArticle = {
  draftId: string
  teamId: string
  channelId: string
  projectId: string
  projectName: string
  title: string
  urls: string[]
}

/**
 * The blog articles that went online in the last day and were not announced yet, in projects on
 * autopilot with a publishing channel. They publish with no approval, so this is where the owner
 * sees them.
 */
export async function articlesToAnnounce(
  db: Database,
  isLive: (url: string) => Promise<boolean>,
  now = new Date(),
): Promise<LiveArticle[]> {
  const rows = await db
    .select({
      draftId: drafts.id,
      teamId: slackWorkspaces.teamId,
      channelId: slackWorkspaces.publishChannelId,
      projectId: projects.id,
      projectName: projects.name,
      siteUrl: projects.siteUrl,
      title: drafts.title,
      slug: articles.slug,
      versions: articles.versions,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .innerJoin(slackWorkspaces, eq(slackWorkspaces.projectId, projects.id))
    .innerJoin(articles, eq(articles.draftId, drafts.id))
    .where(
      and(
        eq(projects.autopilot, true),
        isNotNull(slackWorkspaces.publishChannelId),
        eq(drafts.channel, 'blog'),
        eq(drafts.status, 'published'),
        isNull(drafts.slackSentAt),
        gte(drafts.publishedAt, new Date(now.getTime() - ANNOUNCE_WITHIN_MS)),
      ),
    )
  const live: LiveArticle[] = []
  for (const row of rows) {
    if (!row.slug || !row.channelId) continue
    const [en, pt] = blogArticleUrls(row.siteUrl, row.slug)
    const urls = [en!, ...(row.versions?.['pt-br'] ? [pt!] : [])]
    if (!(await isLive(en!))) continue
    live.push({
      draftId: row.draftId,
      teamId: row.teamId,
      channelId: row.channelId,
      projectId: row.projectId,
      projectName: row.projectName,
      title: row.title ?? row.slug,
      urls,
    })
  }
  return live
}

/** Announces one article in the publishing channel, once. */
export async function announceArticle(
  db: Database,
  article: LiveArticle,
  post: (teamId: string, channelId: string, message: { text: string }) => Promise<unknown>,
): Promise<void> {
  const sender = await leadBotName(db, article.projectId)
  await post(article.teamId, article.channelId, {
    text: `*${sender}*: a new article is online for ${article.projectName}: *${article.title}*\n${article.urls.join('\n')}`,
  })
  await db
    .update(drafts)
    .set({ slackSentAt: sql`now()` })
    .where(eq(drafts.id, article.draftId))
}
