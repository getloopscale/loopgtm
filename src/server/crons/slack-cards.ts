import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { articlesToAnnounce, cardsToRefresh, cardsToRemind, cardsToSend } from '../slack/cards'
import { pageIsLive } from '../social/live'
import { slackOwnerIdFrom } from '../team-chat/inbox'

/** A card is sent once per version, and reminded once; the keys outlive any retry. */
const KEY_SECONDS = 7 * 86_400

/**
 * Every minute, sends the owner in Slack each social card of a project on autopilot that is ready
 * (a summary only once its article is live), and once more each card still waiting after the
 * reminder delay. It also updates the message of each card that was decided since, and announces in
 * the publishing channel the articles that went online. Without an owner set there is nobody to send to, and the cards wait in the queue.
 */
export default defineCron('slack-cards', {
  schedule: '* * * * *',
  async handler({ queue }) {
    if (slackOwnerIdFrom() === null) return
    const db = getDb()
    for (const card of await cardsToSend(db, (url) => pageIsLive(url))) {
      queue.enqueue(
        'slack-card',
        { cardId: card.id, reminder: false },
        {
          idempotencyKey: `slack-card:${card.id}:v${card.version}`,
          keepKeyForSeconds: KEY_SECONDS,
        },
      )
    }
    for (const card of await cardsToRemind(db)) {
      queue.enqueue(
        'slack-card',
        { cardId: card.id, reminder: true },
        { idempotencyKey: `slack-card:${card.id}:reminder`, keepKeyForSeconds: KEY_SECONDS },
      )
    }
    for (const card of await cardsToRefresh(db)) {
      queue.enqueue(
        'slack-card-refresh',
        { cardId: card.id },
        {
          idempotencyKey: `slack-card-refresh:${card.id}:${card.shown}`,
          keepKeyForSeconds: KEY_SECONDS,
        },
      )
    }
    for (const article of await articlesToAnnounce(db, (url) => pageIsLive(url))) {
      queue.enqueue(
        'slack-article-live',
        { draftId: article.draftId },
        {
          idempotencyKey: `slack-article-live:${article.draftId}`,
          keepKeyForSeconds: KEY_SECONDS,
        },
      )
    }
  },
})
