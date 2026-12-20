import { and, asc, desc, eq, gte, inArray, lt, lte, ne, notInArray, or, sql } from 'drizzle-orm'

import type { Database } from '../db'
import { articles, brandVersions, drafts, meetingActions, projects } from '../db/schema'
import { BRAND_CHANNEL } from '../../shared/brand'
import { MEETING_CHANNEL, NOT_PUBLISHED_CHANNELS } from '../../shared/meetings'
import { postIssues } from '../../shared/limits'
import { classifyPublishError, PublishLaterError } from './publish'
import { tagLinks } from './utm'
import {
  AUTOPILOT_CHANNELS,
  autopilotApproval,
  decide,
  DecisionError,
  DoesNotFitError,
  markPosted,
  ownPostState,
  POST_GAP_MS,
  publishGate,
  reschedule,
  type Decision,
  type DraftState,
} from './rules'

/** The author of a post the owner makes by hand, so the calendar and the bots tell it from an agent's. */
export const OWN_POST_AGENT = 'owner'

/** How a card's publish job is queued; the caller passes `ctx.queue.enqueue` or the job backend. */
export type EnqueuePublish = (
  draftId: string,
  version: number,
  publishAt: Date,
) => Promise<void> | void

/** One idempotency key per card version: approving again after an edit is a new publish. */
export const publishKey = (draftId: string, version: number) =>
  `publish-draft:${draftId}:v${version}`

/** Seconds until `at`, never negative. */
export const delayUntil = (at: Date, now = new Date()) =>
  Math.max(0, Math.ceil((at.getTime() - now.getTime()) / 1000))

const asState = (row: typeof drafts.$inferSelect): DraftState => ({
  status: row.status as DraftState['status'],
  agent: row.agent,
  channel: row.channel,
  scheduledFor: row.scheduledFor,
  approvedBy: row.approvedBy,
  version: row.version,
})

/** Puts an agent's draft in the queue, where it waits for the owner to approve, edit or skip it. */
export async function addDraft(
  db: Pick<Database, 'insert'>,
  input: {
    projectId: string
    agent: string
    channel: string
    title?: string | null
    body: string
    media?: { url: string; alt: string }[]
    rationale?: string | null
    scheduledFor?: Date | null
    payload?: Record<string, unknown>
  },
) {
  const [row] = await db
    .insert(drafts)
    .values({ ...input, media: input.media ?? [], status: 'draft' })
    .returning()
  if (!row) throw new Error('Could not add the draft to the queue')
  return row
}

/**
 * Keeps a text the story reviewer refused twice, as a card already skipped with the reason: the
 * owner is never asked about it, and what was refused and why stays on record.
 */
export async function recordRefused(
  db: Pick<Database, 'insert'>,
  input: {
    projectId: string
    agent: string
    channel: string
    body: string
    rationale: string
    payload: Record<string, unknown>
    problems: readonly string[]
  },
  now = new Date(),
) {
  const { problems, ...card } = input
  await db.insert(drafts).values({
    ...card,
    status: 'skipped',
    skipReason: `Story review: ${problems.join(' ')}`,
    decidedAt: now,
  })
}

/** Channels whose cards are not posts in a feed: no slot gap, no tagged links, no calendar. */
const NOT_A_FEED: readonly string[] = ['blog', BRAND_CHANNEL, MEETING_CHANNEL]

/**
 * When the other posts of the card's channel go out or went out, within a gap of `now`. The blog,
 * brand changes and meeting actions are left out: an article opens a pull request on the site, a
 * brand change switches the project's kit and an action starts a bot's work, none is a post in a feed. A transaction
 * lock on the project and channel makes two approvals at once take turns, so they cannot both
 * take the same free time.
 */
async function takenTimes(
  tx: Database,
  card: { id: string; projectId: string; channel: string },
  now: Date,
): Promise<Date[]> {
  if (NOT_A_FEED.includes(card.channel)) return []
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`publish-slot:${card.projectId}:${card.channel}`}))`,
  )
  const at = sql`coalesce(${drafts.publishedAt}, ${drafts.scheduledFor}, ${drafts.decidedAt})`
  const rows = await tx
    .select({ at: at.mapWith((v: string | Date) => new Date(v)) })
    .from(drafts)
    .where(
      and(
        eq(drafts.projectId, card.projectId),
        eq(drafts.channel, card.channel),
        ne(drafts.id, card.id),
        inArray(drafts.status, ['approved', 'scheduled', 'publishing', 'published']),
        gte(at, new Date(now.getTime() - POST_GAP_MS)),
      ),
    )
  return rows.map((r) => r.at)
}

/** Applies the owner's decision to one card, under a row lock, and queues its publish when approved. */
export async function decideDraft(
  db: Database,
  enqueue: EnqueuePublish,
  draftId: string,
  decision: Decision,
  now = new Date(),
) {
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(drafts).where(eq(drafts.id, draftId)).for('update')
    if (!row) return undefined
    const taken =
      decision.action === 'approve' ? await takenTimes(tx as unknown as Database, row, now) : []
    const result = decide(asState(row), decision, now, taken)
    const set =
      result.status === 'draft'
        ? { body: result.body, version: result.version }
        : result.status === 'skipped'
          ? { status: 'skipped', skipReason: result.skipReason, decidedAt: now }
          : result.status === 'published'
            ? {
                status: 'published',
                externalUrl: result.externalUrl,
                publishedAt: result.publishedAt,
                error: null,
                decidedAt: now,
              }
            : 'version' in result
              ? {
                  status: result.status,
                  approvedBy: result.approvedBy,
                  version: result.version,
                  error: null,
                  decidedAt: now,
                }
              : {
                  status: result.status,
                  approvedBy: result.approvedBy,
                  decidedAt: now,
                  ...(result.status === 'scheduled' ? { scheduledFor: result.publishAt } : {}),
                }
    const [next] = await tx.update(drafts).set(set).where(eq(drafts.id, draftId)).returning()
    if (row.channel === BRAND_CHANNEL && result.status === 'skipped') {
      // A skipped proposal is rejected, so it shows as such in the kit's history.
      await tx
        .update(brandVersions)
        .set({ state: 'rejected' })
        .where(and(eq(brandVersions.draftId, draftId), eq(brandVersions.state, 'proposed')))
    }
    if (row.channel === MEETING_CHANNEL && result.status === 'skipped') {
      // A skipped action card drops the action, with the owner's reason.
      await tx
        .update(meetingActions)
        .set({ state: 'skipped', stateReason: result.skipReason })
        .where(and(eq(meetingActions.draftId, draftId), eq(meetingActions.state, 'proposed')))
    }
    return { row: next!, publishAt: 'publishAt' in result ? result.publishAt : undefined }
  })
  if (!updated) return undefined
  if (updated.publishAt) await enqueue(updated.row.id, updated.row.version, updated.publishAt)
  return updated.row
}

export { DecisionError, DoesNotFitError }

/**
 * Approves, for the autopilot, every waiting card of a channel it may approve (the blog) in the
 * projects that turned it on, and queues each publish. Each card is taken under a row lock, so an
 * owner deciding the same card at once wins or loses cleanly. Returns the cards approved.
 */
export async function approveForAutopilot(db: Database, enqueue: EnqueuePublish, now = new Date()) {
  const waiting = await db
    .select({ id: drafts.id })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(
      and(
        eq(projects.autopilot, true),
        eq(drafts.status, 'draft'),
        inArray(drafts.channel, [...AUTOPILOT_CHANNELS]),
      ),
    )
  const approved: string[] = []
  for (const { id } of waiting) {
    const row = await db.transaction(async (tx) => {
      const [card] = await tx.select().from(drafts).where(eq(drafts.id, id)).for('update')
      if (!card || card.status !== 'draft') return undefined
      const result = autopilotApproval(asState(card), now)
      const [next] = await tx
        .update(drafts)
        .set({ status: result.status, approvedBy: result.approvedBy, decidedAt: now })
        .where(eq(drafts.id, id))
        .returning()
      return next
    })
    if (!row) continue
    await enqueue(row.id, row.version, now)
    approved.push(row.id)
  }
  return approved
}

/** The queue: every card waiting for the owner, and the cards decided or published since `since`. */
export async function listQueue(db: Database, since: Date) {
  return db
    .select({
      draft: drafts,
      projectName: projects.name,
      siteUrl: projects.siteUrl,
      articleSlug: articles.slug,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .leftJoin(articles, eq(articles.draftId, drafts.id))
    .where(
      or(
        eq(drafts.status, 'draft'),
        inArray(drafts.status, ['needs_check', 'failed']),
        gte(drafts.decidedAt, since),
      ),
    )
    .orderBy(desc(drafts.createdAt))
}

export type PublishOutcome =
  | { state: 'published'; externalUrl: string }
  | { state: 'refused' | 'failed' | 'needs_check' | 'skipped'; reason: string }
  | { state: 'retry' }
  | { state: 'later'; at: Date }

/**
 * Publishes one card. The gate runs first, under a row lock, so a card skipped while its job waited
 * is never published. A card already published or publishing is left alone.
 */
export async function publishDraft(
  db: Database,
  draftId: string,
  version: number,
  publish: (card: typeof drafts.$inferSelect) => Promise<{ externalUrl: string }>,
): Promise<PublishOutcome> {
  const claimed = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(drafts).where(eq(drafts.id, draftId)).for('update')
    if (!row) return { done: { state: 'skipped', reason: 'the card no longer exists' } as const }
    if (row.version !== version) {
      return {
        done: { state: 'skipped', reason: `the card changed to version ${row.version}` } as const,
      }
    }
    const gate = publishGate(asState(row))
    if (!gate.allowed) return { done: { state: 'refused', reason: gate.reason } as const }
    // A social post carries links to the site tagged with its channel; the card keeps the text
    // as written. The blog is the site itself and a brand change is no post, so they go untouched.
    const [project] = await tx
      .select({ siteUrl: projects.siteUrl })
      .from(projects)
      .where(eq(projects.id, row.projectId))
    const body =
      NOT_A_FEED.includes(row.channel) || !project
        ? row.body
        : tagLinks(row.body, { site: project.siteUrl, channel: row.channel, cardId: row.id })
    // Checked again here, on the text the platform gets: text that does not fit never reaches it.
    const issues = postIssues(row.channel, body)
    if (issues.length) {
      const reason = `The text does not fit ${row.channel}: ${issues.join('; ')}`
      await tx.update(drafts).set({ status: 'failed', error: reason }).where(eq(drafts.id, draftId))
      return { done: { state: 'failed', reason } as const }
    }
    const [next] = await tx
      .update(drafts)
      .set({
        status: 'publishing',
        approvedBy: gate.by,
        publishAttempts: sql`${drafts.publishAttempts} + 1`,
      })
      .where(eq(drafts.id, draftId))
      .returning()
    return { row: { ...next!, body } }
  })
  if (claimed.done) return claimed.done
  const row = claimed.row!
  try {
    const { externalUrl } = await publish(row)
    await db
      .update(drafts)
      .set({ status: 'published', externalUrl, error: null, publishedAt: new Date() })
      .where(eq(drafts.id, draftId))
    return { state: 'published', externalUrl }
  } catch (error) {
    if (error instanceof PublishLaterError) {
      await db
        .update(drafts)
        .set({
          status: 'scheduled',
          scheduledFor: error.at,
          error: error.message,
          publishAttempts: sql`${drafts.publishAttempts} - 1`,
        })
        .where(eq(drafts.id, draftId))
      return { state: 'later', at: error.at }
    }
    const verdict = classifyPublishError(error, row.publishAttempts)
    const message = error instanceof Error ? error.message : String(error)
    await db
      .update(drafts)
      .set({ status: verdict === 'retry' ? 'approved' : verdict, error: message })
      .where(eq(drafts.id, draftId))
    return verdict === 'retry' ? { state: 'retry' } : { state: verdict, reason: message }
  }
}

/** Approved or scheduled cards whose time came and that are not being published: their job was lost. */
export async function overdueCards(db: Database, now = new Date()) {
  return db
    .select({ id: drafts.id, version: drafts.version })
    .from(drafts)
    .where(
      or(
        eq(drafts.status, 'approved'),
        and(eq(drafts.status, 'scheduled'), lte(drafts.scheduledFor, now)),
      ),
    )
}

/**
 * Puts on the calendar a post the owner makes by hand, outside LoopGTM: planned for a date, or
 * already posted at an address. Neither status is ever handed to a publisher.
 */
export async function addOwnPost(
  db: Pick<Database, 'insert'>,
  input: {
    projectId: string
    channel: string
    title?: string | null
    body: string
    at: Date
    url?: string | null
    /** Where it goes out from, such as the owner's personal profile, shown on the card. */
    account: string
  },
) {
  const [row] = await db
    .insert(drafts)
    .values({
      projectId: input.projectId,
      agent: OWN_POST_AGENT,
      channel: input.channel,
      title: input.title ?? null,
      body: input.body,
      media: [],
      rationale: `Posted by hand from ${input.account}`,
      payload: { account: input.account },
      approvedBy: 'owner',
      ...ownPostState({ at: input.at, url: input.url }),
    })
    .returning()
  if (!row) throw new Error('Could not add the post to the calendar')
  return row
}

/** Marks a planned card of a project as posted by hand, under a row lock. */
export async function markOwnPostPosted(
  db: Database,
  projectId: string,
  draftId: string,
  input: { url: string; at: Date },
) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(drafts)
      .where(and(eq(drafts.id, draftId), eq(drafts.projectId, projectId)))
      .for('update')
    if (!current) return undefined
    const [updated] = await tx
      .update(drafts)
      .set(markPosted(asState(current), input))
      .where(eq(drafts.id, draftId))
      .returning()
    return updated
  })
}

/** Moves one card to another time, under a row lock; an approved card gets a publish job for it. */
export async function rescheduleDraft(
  db: Database,
  enqueue: EnqueuePublish,
  draftId: string,
  at: Date,
  now = new Date(),
) {
  const row = await db.transaction(async (tx) => {
    const [current] = await tx.select().from(drafts).where(eq(drafts.id, draftId)).for('update')
    if (!current) return undefined
    const next = reschedule(asState(current), at, now)
    const [updated] = await tx.update(drafts).set(next).where(eq(drafts.id, draftId)).returning()
    return updated
  })
  if (row?.status === 'scheduled') await enqueue(row.id, row.version, at)
  return row
}

/**
 * The cards of a period for the calendar: each at its publish time if it was published, else at its
 * scheduled time. Skipped cards are left out, and so are brand changes and meeting actions, which
 * are not posts.
 */
export async function calendarItems(db: Database, from: Date, to: Date) {
  const at = sql<Date>`coalesce(${drafts.publishedAt}, ${drafts.scheduledFor})`.mapWith(
    (value: string | Date) => new Date(value),
  )
  return db
    .select({
      id: drafts.id,
      projectId: drafts.projectId,
      agent: drafts.agent,
      channel: drafts.channel,
      title: drafts.title,
      body: drafts.body,
      status: drafts.status,
      externalUrl: drafts.externalUrl,
      at,
    })
    .from(drafts)
    .where(
      and(
        sql`${drafts.status} <> 'skipped'`,
        notInArray(drafts.channel, [...NOT_PUBLISHED_CHANNELS]),
        gte(sql`coalesce(${drafts.publishedAt}, ${drafts.scheduledFor})`, from),
        lt(sql`coalesce(${drafts.publishedAt}, ${drafts.scheduledFor})`, to),
      ),
    )
    .orderBy(asc(sql`coalesce(${drafts.publishedAt}, ${drafts.scheduledFor})`))
}
