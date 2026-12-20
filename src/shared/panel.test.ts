import { describe, expect, it } from 'vitest'

import type { FindingKind as ServerFindingKind } from '../server/audit/audit'
import { DOCUMENT_KINDS as SERVER_KINDS } from '../server/strategy/kinds'

import { DOCUMENT_KINDS, FINDING_KINDS, MOVABLE, type FindingKind } from './panel'

describe('the document kinds the interface knows', () => {
  it('are the server kinds, in the same order', () => {
    expect([...DOCUMENT_KINDS]).toEqual(SERVER_KINDS.map((k) => k.kind))
  })
})

describe('the statuses a card can move from', () => {
  it('are the ones the server reschedules', async () => {
    const { reschedule, DecisionError } = await import('../server/queue/rules')
    const now = new Date('2026-12-03T10:00:00Z')
    const later = new Date('2026-12-04T10:00:00Z')
    const all = [
      'draft',
      'approved',
      'scheduled',
      'publishing',
      'published',
      'skipped',
      'failed',
      'needs_check',
      'planned',
      'posted',
    ] as const
    const movable = all.filter((status) => {
      try {
        reschedule(
          { status, agent: 'x', channel: 'x', scheduledFor: null, approvedBy: null, version: 1 },
          later,
          now,
        )
        return true
      } catch (error) {
        if (error instanceof DecisionError) return false
        throw error
      }
    })
    expect(movable).toEqual([...MOVABLE])
  })
})

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

describe('the audit findings the interface knows', () => {
  it('are the kinds the server finds, no more and no fewer', () => {
    // A kind the server adds and the interface misses turns this into `false`, which fails to compile.
    const same: Same<FindingKind, ServerFindingKind> = true
    expect(same).toBe(true)
    expect(new Set(FINDING_KINDS).size).toBe(FINDING_KINDS.length)
  })
})
