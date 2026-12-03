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

export type DraftState = {
  status: DraftStatus
  agent: string
  channel: string
  scheduledFor: Date | null
  /** `owner`, or `automation:<rule id>` when a rule published it without a person. */
  approvedBy: string | null
  version: number
}

export type AutomationRule = {
  id: string
  agent: string
  channel: string
  publishWithoutApproval: boolean
  enabled: boolean
}

export type Decision =
  { action: 'approve' } | { action: 'edit'; body: string } | { action: 'skip'; reason: string }

export type DecisionResult =
  | { status: 'approved' | 'scheduled'; approvedBy: 'owner'; publishAt: Date }
  | { status: 'draft'; body: string; version: number }
  | { status: 'skipped'; skipReason: string }

/** Thrown for a decision the card cannot take in its current state. */
export class DecisionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DecisionError'
  }
}

/** What the owner's decision on a waiting card changes. Only a card still in the queue can be decided. */
export function decide(draft: DraftState, decision: Decision, now: Date): DecisionResult {
  if (draft.status !== 'draft') {
    throw new DecisionError(`The card is ${draft.status}, not waiting for a decision`)
  }
  switch (decision.action) {
    case 'approve': {
      const later = draft.scheduledFor && draft.scheduledFor > now
      return {
        status: later ? 'scheduled' : 'approved',
        approvedBy: 'owner',
        publishAt: later ? draft.scheduledFor! : now,
      }
    }
    case 'edit':
      return { status: 'draft', body: decision.body, version: draft.version + 1 }
    case 'skip': {
      const reason = decision.reason.trim()
      if (!reason) throw new DecisionError('Skipping a card needs a reason, which is kept with it')
      return { status: 'skipped', skipReason: reason }
    }
  }
}

/** The enabled rule that lets this agent publish on this channel without a person, if any. */
export function coveringRule(
  draft: Pick<DraftState, 'agent' | 'channel'>,
  rules: readonly AutomationRule[],
): AutomationRule | undefined {
  return rules.find(
    (r) =>
      r.enabled &&
      r.publishWithoutApproval &&
      r.agent === draft.agent &&
      r.channel === draft.channel,
  )
}

/**
 * The one check before anything reaches an external service: the card was approved, or an enabled
 * rule covers its agent and channel. A skipped, published or failed card never passes.
 */
export function publishGate(
  draft: DraftState,
  rules: readonly AutomationRule[],
): { allowed: true; by: string } | { allowed: false; reason: string } {
  if (['approved', 'scheduled', 'publishing'].includes(draft.status) && draft.approvedBy) {
    return { allowed: true, by: draft.approvedBy }
  }
  if (draft.status === 'draft') {
    const rule = coveringRule(draft, rules)
    if (rule) return { allowed: true, by: `automation:${rule.id}` }
    return { allowed: false, reason: 'the card is not approved and no automation rule covers it' }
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
): { status: 'draft' | 'scheduled'; scheduledFor: Date; version: number } {
  if (!['draft', 'approved', 'scheduled'].includes(draft.status)) {
    throw new DecisionError(`A ${draft.status} card cannot move`)
  }
  if (at <= now) throw new DecisionError('A card cannot move to the past')
  return {
    status: draft.status === 'draft' ? 'draft' : 'scheduled',
    scheduledFor: at,
    version: draft.version + 1,
  }
}
