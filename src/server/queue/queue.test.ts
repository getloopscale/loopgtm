import { describe, expect, it } from 'vitest'

import {
  decide,
  DoesNotFitError,
  nextFreeSlot,
  POST_GAP_MS,
  autopilotApproval,
  DecisionError,
  markPosted,
  ownPostState,
  publishGate,
  reschedule,
  type DraftState,
} from './rules'
import { classifyPublishError, PublishError } from './publish'

const now = new Date('2026-12-03T12:00:00Z')
const draft = (over: Partial<DraftState> = {}): DraftState => ({
  status: 'draft',
  agent: 'x',
  channel: 'x',
  scheduledFor: null,
  approvedBy: null,
  version: 1,
  ...over,
})

describe('decide', () => {
  it('approving a draft publishes it now, or schedules it when its time is in the future', () => {
    expect(decide(draft(), { action: 'approve' }, now)).toEqual({
      status: 'approved',
      approvedBy: 'owner',
      publishAt: now,
    })
    const later = new Date('2026-12-04T09:00:00Z')
    expect(decide(draft({ scheduledFor: later }), { action: 'approve' }, now)).toEqual({
      status: 'scheduled',
      approvedBy: 'owner',
      publishAt: later,
    })
  })

  it('approving a draft without a date waits for the first free time on its channel', () => {
    const hour = 3_600_000
    const taken = [new Date(now.getTime() - hour)]
    expect(decide(draft(), { action: 'approve' }, now, taken)).toEqual({
      status: 'scheduled',
      approvedBy: 'owner',
      publishAt: new Date(now.getTime() + 3 * hour),
    })
  })

  it('an edit keeps the card in the queue with a new version; skipping needs a reason and keeps it', () => {
    expect(decide(draft(), { action: 'edit', body: 'New text' }, now)).toEqual({
      status: 'draft',
      body: 'New text',
      version: 2,
    })
    expect(() => decide(draft(), { action: 'skip', reason: ' ' }, now)).toThrow(/reason/)
    expect(decide(draft(), { action: 'skip', reason: 'Off brand' }, now)).toEqual({
      status: 'skipped',
      skipReason: 'Off brand',
    })
  })

  it('refuses an edit that no longer fits the channel, saying what is over', () => {
    expect(() => decide(draft(), { action: 'edit', body: 'a'.repeat(281) }, now)).toThrow(
      DoesNotFitError,
    )
    expect(() => decide(draft(), { action: 'edit', body: 'a'.repeat(281) }, now)).toThrow(
      'The edit does not fit x: Post 1 of the X thread has 281 of 280 characters, as X counts them',
    )
    expect(() =>
      decide(draft({ channel: 'linkedin' }), { action: 'edit', body: 'One\n---\nTwo' }, now),
    ).toThrow(/one post, not a thread/)
  })

  it('refuses to decide a card that is no longer waiting', () => {
    for (const status of ['skipped', 'published', 'approved'] as const) {
      expect(() => decide(draft({ status }), { action: 'approve' }, now)).toThrow(/not waiting/)
    }
  })

  it('records what the owner found on the channel for a card that may have been published', () => {
    const unsure = draft({ status: 'needs_check', approvedBy: 'owner', version: 3 })
    expect(
      decide(
        unsure,
        { action: 'confirm-published', url: 'https://x.com/getloopscale/status/1' },
        now,
      ),
    ).toEqual({
      status: 'published',
      externalUrl: 'https://x.com/getloopscale/status/1',
      publishedAt: now,
    })
    expect(decide(unsure, { action: 'confirm-not-published' }, now)).toEqual({
      status: 'approved',
      approvedBy: 'owner',
      publishAt: now,
      version: 4,
    })
  })

  it('sends a failed card again under a new version, and no card in any other state', () => {
    const failed = draft({ status: 'failed', approvedBy: 'owner', version: 2 })
    expect(decide(failed, { action: 'try-again' }, now)).toEqual({
      status: 'approved',
      approvedBy: 'owner',
      publishAt: now,
      version: 3,
    })
    for (const status of ['draft', 'published', 'needs_check', 'skipped'] as const) {
      expect(() => decide(draft({ status }), { action: 'try-again' }, now)).toThrow(/failed/)
    }
  })

  it('takes a channel check only for a card that is waiting for one, and only a web address', () => {
    expect(() => decide(draft(), { action: 'confirm-not-published' }, now)).toThrow(
      /not waiting for a check/,
    )
    expect(() =>
      decide(
        draft({ status: 'needs_check', approvedBy: 'owner' }),
        { action: 'confirm-published', url: 'javascript:alert(1)' },
        now,
      ),
    ).toThrow(/web address/)
    expect(() =>
      decide(draft({ status: 'needs_check', approvedBy: 'owner' }), { action: 'approve' }, now),
    ).toThrow(/not waiting for a decision/)
  })

  it('refuses to edit a brand kit proposal, whose text is the list of its changes', () => {
    const proposal = draft({ channel: 'brand', agent: 'pixel' })
    expect(() =>
      decide(proposal, { action: 'edit', body: 'Accent (light): #556B00 → #000000' }, now),
    ).toThrow(DecisionError)
  })
})

describe('the publish gate', () => {
  it('lets an approved card through and records who approved it', () => {
    expect(publishGate(draft({ status: 'approved', approvedBy: 'owner' }))).toEqual({
      allowed: true,
      by: 'owner',
    })
  })

  it('keeps a card no person approved out of every channel', () => {
    expect(publishGate(draft())).toEqual({
      allowed: false,
      reason: 'the card is waiting for a person to approve it',
    })
  })

  it('lets the autopilot publish a blog card and nothing else', () => {
    expect(
      publishGate(draft({ status: 'approved', channel: 'blog', approvedBy: 'autopilot:talon' })),
    ).toEqual({ allowed: true, by: 'autopilot:talon' })
    expect(
      publishGate(draft({ status: 'approved', channel: 'x', approvedBy: 'autopilot:talon' })),
    ).toEqual({ allowed: false, reason: 'only a person can approve a x card' })
  })

  it('approves a waiting blog card for the autopilot, and refuses any other channel', () => {
    expect(autopilotApproval(draft({ channel: 'blog', agent: 'talon' }), now)).toEqual({
      status: 'approved',
      approvedBy: 'autopilot:talon',
      publishAt: now,
    })
    expect(() => autopilotApproval(draft({ channel: 'linkedin' }), now)).toThrow(DecisionError)
    expect(() => autopilotApproval(draft({ channel: 'blog', status: 'skipped' }), now)).toThrow(
      DecisionError,
    )
  })

  it('never lets the autopilot activate a brand kit, even when it approved the card', () => {
    expect(() => autopilotApproval(draft({ channel: 'brand', agent: 'pixel' }), now)).toThrow(
      DecisionError,
    )
    expect(
      publishGate(draft({ status: 'approved', channel: 'brand', approvedBy: 'autopilot:pixel' })),
    ).toEqual({ allowed: false, reason: 'only a person can approve a brand card' })
  })

  it('never lets a skipped or published card through', () => {
    expect(publishGate(draft({ status: 'skipped' })).allowed).toBe(false)
    expect(publishGate(draft({ status: 'published' })).allowed).toBe(false)
  })
})

describe('classifyPublishError', () => {
  it('retries once only when the platform proves nothing was created', () => {
    expect(classifyPublishError(new PublishError('rate limited', { created: false }), 1)).toBe(
      'retry',
    )
    expect(classifyPublishError(new PublishError('rate limited', { created: false }), 2)).toBe(
      'failed',
    )
  })

  it('fails at once, without a retry, when nothing was sent and sending again cannot help', () => {
    const noPublisher = new PublishError('No publisher for the x channel yet', {
      created: false,
      retryable: false,
    })
    expect(classifyPublishError(noPublisher, 1)).toBe('failed')
  })

  it('asks a person to check when the outcome is unknown', () => {
    expect(classifyPublishError(new Error('socket hang up'), 1)).toBe('needs_check')
    expect(classifyPublishError(new PublishError('timeout', { created: 'unknown' }), 1)).toBe(
      'needs_check',
    )
  })
})

describe('reschedule', () => {
  const at = new Date('2026-12-05T15:00:00Z')

  it('moves a waiting card without approving it', () => {
    expect(reschedule(draft(), at, now)).toEqual({ status: 'draft', scheduledFor: at, version: 2 })
  })

  it('moves an approved card to its new time with a new version, so the old publish job does nothing', () => {
    expect(reschedule(draft({ status: 'scheduled', approvedBy: 'owner' }), at, now)).toEqual({
      status: 'scheduled',
      scheduledFor: at,
      version: 2,
    })
    expect(reschedule(draft({ status: 'approved', approvedBy: 'owner' }), at, now).status).toBe(
      'scheduled',
    )
  })

  it('refuses a time in the past, and a card that is published, publishing or skipped', () => {
    expect(() => reschedule(draft(), new Date('2026-12-01T00:00:00Z'), now)).toThrow(/past/)
    for (const status of ['published', 'publishing', 'skipped'] as const) {
      expect(() => reschedule(draft({ status }), at, now)).toThrow(/cannot move/)
    }
  })
})

describe('a post the owner makes by hand', () => {
  const at = new Date('2027-01-06T13:00:00Z')

  it('is planned for its date when it has no address yet', () => {
    expect(ownPostState({ at })).toEqual({
      status: 'planned',
      scheduledFor: at,
      publishedAt: null,
      externalUrl: null,
    })
  })

  it('is posted at its date when its address is given', () => {
    const url = 'https://medium.com/@someone/a-post'
    expect(ownPostState({ at, url })).toMatchObject({
      status: 'posted',
      publishedAt: at,
      externalUrl: url,
    })
  })

  it('is never handed to a publisher, planned or posted', () => {
    for (const status of ['planned', 'posted'] as const) {
      expect(publishGate(draft({ status, approvedBy: 'owner' })).allowed).toBe(false)
    }
  })

  it('stays planned when moved to another date, so moving it never queues a publish', () => {
    expect(reschedule(draft({ status: 'planned', approvedBy: 'owner' }), at, now)).toEqual({
      status: 'planned',
      scheduledFor: at,
      version: 2,
    })
  })

  it('can be marked posted only while it is planned', () => {
    const url = 'https://x.com/someone/status/1'
    expect(markPosted(draft({ status: 'planned' }), { url, at })).toEqual({
      status: 'posted',
      publishedAt: at,
      externalUrl: url,
      version: 2,
    })
    expect(() => markPosted(draft({ status: 'scheduled' }), { url, at })).toThrow(DecisionError)
  })
})

describe('the next free time on a channel', () => {
  const at = (hours: number) => new Date(now.getTime() + hours * 3_600_000)

  it('is now when no post of the channel is near', () => {
    expect(POST_GAP_MS).toBe(4 * 3_600_000)
    expect(nextFreeSlot([at(-4), at(4)], now)).toEqual(now)
  })

  it('is the gap after the post that is too close, and skips every post in the way', () => {
    expect(nextFreeSlot([at(5), at(-1), at(2)], now)).toEqual(at(9))
  })

  it('takes a hole between two posts when the hole is wide enough', () => {
    expect(nextFreeSlot([at(-1), at(7)], now)).toEqual(at(3))
  })
})
