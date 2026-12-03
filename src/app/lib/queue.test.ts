import { describe, expect, it } from 'vitest'

import type { DraftStatus, QueueEntry } from '../../shared/panel'

import { waitingCards } from './queue'

const entry = (status: DraftStatus) => ({ draft: { status }, projectName: 'p' }) as QueueEntry

describe('the cards that wait for the owner', () => {
  it('are only the drafts: a failed or checked card is not a decision', () => {
    expect(
      waitingCards(
        (['draft', 'failed', 'needs_check', 'draft', 'scheduled', 'published'] as const).map(entry),
      ),
    ).toBe(2)
    expect(waitingCards(undefined)).toBe(0)
  })
})
