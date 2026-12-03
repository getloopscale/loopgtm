import type { QueueEntry } from '../../shared/panel'

/**
 * The event a page sends after it changed a card, so the status bar and the tab title count again at once
 * instead of at their next read.
 */
export const QUEUE_CHANGED = 'loopgtm:queue-changed'

export const announceQueueChange = () => window.dispatchEvent(new Event(QUEUE_CHANGED))

/** How many cards of the queue wait for the owner's decision. */
export function waitingCards(entries: QueueEntry[] | undefined): number {
  return (entries ?? []).filter((entry) => entry.draft.status === 'draft').length
}
