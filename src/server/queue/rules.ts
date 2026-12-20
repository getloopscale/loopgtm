import { BRAND_CHANNEL } from '../../shared/brand'
import { postIssues } from '../../shared/limits'
import { MEETING_CHANNEL } from '../../shared/meetings'

/**
 * Cards that are approved or skipped as they are, with why an edit is refused: a brand proposal's
 * text is its change list, and a meeting action's is the action the meeting agreed on.
 */
const NOT_EDITABLE: ReadonlyMap<string, string> = new Map([
  [BRAND_CHANNEL, 'A brand kit proposal cannot be edited; skip it and ask the bot for another'],
  [MEETING_CHANNEL, 'An action card cannot be edited; skip it and call another meeting'],
])

/** Where a card is. `needs_check` means a publish may or may not have reached the platform. */
export type DraftStatus =
  | 'draft'
  | 'approved'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'skipped'
  | 'failed'
  | 'needs_check'
  /** The owner posts it outside LoopGTM, on a date: shown on the calendar, never published from here. */
  | 'planned'
  /** The owner posted it outside LoopGTM; the card records where and when. */
  | 'posted'

export type DraftState = {
  status: DraftStatus
  agent: string
  channel: string
  scheduledFor: Date | null
  /**
   * Who approved the card: a person (`owner`), or for a blog card of a project on autopilot
   * `autopilot:<agent>`. Older cards may say `automation:<rule id>`.
   */
  approvedBy: string | null
  version: number
}

export type Decision =
  | { action: 'approve' }
  | { action: 'edit'; body: string }
  | { action: 'skip'; reason: string }
  /** After checking the channel: the post is there, at this address. */
  | { action: 'confirm-published'; url: string }
  /** After checking the channel: the post is not there, so it can go out again. */
  | { action: 'confirm-not-published' }
  /** Sends a card again after its publish failed with nothing on the channel. */
  | { action: 'try-again' }

export type DecisionResult =
  | { status: 'approved' | 'scheduled'; approvedBy: 'owner'; publishAt: Date }
  | { status: 'draft'; body: string; version: number }
  | { status: 'skipped'; skipReason: string }
  | { status: 'published'; externalUrl: string; publishedAt: Date }
  | { status: 'approved'; approvedBy: string; publishAt: Date; version: number }

/** Thrown for an edit whose text no longer fits the card's channel; the message says what is over. */
export class DoesNotFitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DoesNotFitError'
  }
}

/**
 * The least time between two posts on one channel. Approving a batch of cards then spreads them
 * over the day instead of posting them in the same minute. A product choice, not a measured best.
 */
export const POST_GAP_MS = 4 * 3_600_000

/**
 * The first time from `now` that is at least `gap` away from every time in `taken`. A wide enough
 * hole between two posts is used; otherwise the time moves past each post in the way.
 */
export function nextFreeSlot(taken: readonly Date[], now: Date, gap = POST_GAP_MS): Date {
  let at = now.getTime()
  for (const time of [...taken].map((d) => d.getTime()).sort((a, b) => a - b)) {
    if (time > at - gap && time < at + gap) at = time + gap
  }
  return new Date(at)
}

const CHECKS = new Set<Decision['action']>(['confirm-published', 'confirm-not-published'])

/** Thrown for a decision the card cannot take in its current state. */
export class DecisionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DecisionError'
  }
}

/**
 * What the owner's decision on a card changes. A waiting card can be approved, edited or skipped;
 * approved without a time of its own, it goes out at the first free time on its channel. A
 * card in `needs_check` takes only what the owner found on the channel: published, with the post
 * address, or not published, which sends it again under a new version so the earlier publish job
 * can never run a second time. A `failed` card left nothing on the channel, so it can be sent
 * again the same way.
 */
export function decide(
  draft: DraftState,
  decision: Decision,
  now: Date,
  /** When the other posts of the card's channel go out or went out, near `now`. */
  taken: readonly Date[] = [],
): DecisionResult {
  if (CHECKS.has(decision.action)) {
    if (draft.status !== 'needs_check') {
      throw new DecisionError(`The card is ${draft.status}, not waiting for a check of the channel`)
    }
  } else if (decision.action === 'try-again') {
    if (draft.status !== 'failed') {
      throw new DecisionError(
        `The card is ${draft.status}; only a failed publish can be tried again`,
      )
    }
  } else if (draft.status !== 'draft') {
    throw new DecisionError(`The card is ${draft.status}, not waiting for a decision`)
  }
  switch (decision.action) {
    case 'confirm-published': {
      if (!isWebAddress(decision.url)) {
        throw new DecisionError(`The post address must be a web address, got ${decision.url}`)
      }
      return { status: 'published', externalUrl: decision.url, publishedAt: now }
    }
    case 'confirm-not-published':
    case 'try-again':
      return {
        status: 'approved',
        approvedBy: draft.approvedBy ?? 'owner',
        publishAt: now,
        version: draft.version + 1,
      }
    case 'approve': {
      // A time the owner set is kept; otherwise the card takes the first free time on its channel.
      const at =
        draft.scheduledFor && draft.scheduledFor > now
          ? draft.scheduledFor
          : nextFreeSlot(taken, now)
      return {
        status: at > now ? 'scheduled' : 'approved',
        approvedBy: 'owner',
        publishAt: at,
      }
    }
    case 'edit': {
      const refusal = NOT_EDITABLE.get(draft.channel)
      if (refusal) throw new DecisionError(refusal)
      const issues = postIssues(draft.channel, decision.body)
      if (issues.length) {
        throw new DoesNotFitError(`The edit does not fit ${draft.channel}: ${issues.join('; ')}`)
      }
      return { status: 'draft', body: decision.body, version: draft.version + 1 }
    }
    case 'skip': {
      const reason = decision.reason.trim()
      if (!reason) throw new DecisionError('Skipping a card needs a reason, which is kept with it')
      return { status: 'skipped', skipReason: reason }
    }
  }
}

function isWebAddress(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/** How an approval by the autopilot is recorded: `autopilot:<agent>`. */
export const AUTOPILOT_PREFIX = 'autopilot:'

/** The channels the autopilot may approve. Every social post waits for a person. */
export const AUTOPILOT_CHANNELS: ReadonlySet<string> = new Set(['blog'])

/**
 * The autopilot's approval of a waiting card, which goes out at once. Only a blog card qualifies:
 * the owner chose to read every social post before it goes out.
 */
export function autopilotApproval(
  draft: DraftState,
  now: Date,
): { status: 'approved'; approvedBy: string; publishAt: Date } {
  if (!AUTOPILOT_CHANNELS.has(draft.channel)) {
    throw new DecisionError(`The autopilot cannot approve a ${draft.channel} card`)
  }
  if (draft.status !== 'draft') {
    throw new DecisionError(`The autopilot cannot approve a card that is ${draft.status}`)
  }
  return { status: 'approved', approvedBy: `${AUTOPILOT_PREFIX}${draft.agent}`, publishAt: now }
}

/**
 * The one check before anything reaches an external service: a person approved the card, or the
 * autopilot approved a blog card. A card
 * waiting for a decision, skipped, published or failed never passes.
 */
export function publishGate(
  draft: DraftState,
): { allowed: true; by: string } | { allowed: false; reason: string } {
  if (draft.approvedBy?.startsWith(AUTOPILOT_PREFIX) && !AUTOPILOT_CHANNELS.has(draft.channel)) {
    return { allowed: false, reason: `only a person can approve a ${draft.channel} card` }
  }
  if (['approved', 'scheduled', 'publishing'].includes(draft.status) && draft.approvedBy) {
    return { allowed: true, by: draft.approvedBy }
  }
  if (draft.status === 'draft') {
    return { allowed: false, reason: 'the card is waiting for a person to approve it' }
  }
  return { allowed: false, reason: `the card is ${draft.status}` }
}

/**
 * Moves a card to another time. A waiting card stays waiting; an approved one becomes scheduled at
 * the new time. The version goes up either way, so a publish job queued for the old time finds a
 * newer card and does nothing.
 */
export function reschedule(
  draft: DraftState,
  at: Date,
  now: Date,
): { status: 'draft' | 'scheduled' | 'planned'; scheduledFor: Date; version: number } {
  if (!['draft', 'approved', 'scheduled', 'planned'].includes(draft.status)) {
    throw new DecisionError(`A ${draft.status} card cannot move`)
  }
  if (at <= now) throw new DecisionError('A card cannot move to the past')
  return {
    // The owner posts a planned card by hand, so a new date never hands it to the publisher.
    status: draft.status === 'draft' || draft.status === 'planned' ? draft.status : 'scheduled',
    scheduledFor: at,
    version: draft.version + 1,
  }
}

/** Where a post the owner makes by hand stands: planned for its date, or posted at an address. */
export function ownPostState(input: { at: Date; url?: string | null }): {
  status: 'planned' | 'posted'
  scheduledFor: Date
  publishedAt: Date | null
  externalUrl: string | null
} {
  if (input.url) {
    return {
      status: 'posted',
      scheduledFor: input.at,
      publishedAt: input.at,
      externalUrl: input.url,
    }
  }
  return { status: 'planned', scheduledFor: input.at, publishedAt: null, externalUrl: null }
}

/** Records that a planned card was posted by hand, at an address and a time. */
export function markPosted(
  draft: DraftState,
  input: { url: string; at: Date },
): { status: 'posted'; publishedAt: Date; externalUrl: string; version: number } {
  if (draft.status !== 'planned') {
    throw new DecisionError(`Only a planned card can be marked posted; this one is ${draft.status}`)
  }
  return {
    status: 'posted',
    publishedAt: input.at,
    externalUrl: input.url,
    version: draft.version + 1,
  }
}
