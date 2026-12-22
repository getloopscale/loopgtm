import { defineCron } from 'loopzero/server/cron'

import { getDb } from '../db'
import { articlesToCheck, articlesToSubmit } from '../indexing/articles'
import { pageIsLive } from '../social/live'

/** A submission or a check runs once per article; the key outlives every retry. */
const KEY_SECONDS = 14 * 86_400

/**
 * Every 10 minutes, tells Google about each published article that went online, and checks in
 * Google's index each article submitted long enough ago (`indexing/articles.ts`).
 */
export default defineCron('index-articles', {
  schedule: '*/10 * * * *',
  async handler({ queue }) {
    const db = getDb()
    for (const articleId of await articlesToSubmit(db, (url) => pageIsLive(url))) {
      queue.enqueue(
        'submit-article-index',
        { articleId },
        { idempotencyKey: `submit-article-index:${articleId}`, keepKeyForSeconds: KEY_SECONDS },
      )
    }
    for (const articleId of await articlesToCheck(db)) {
      queue.enqueue(
        'check-article-index',
        { articleId },
        { idempotencyKey: `check-article-index:${articleId}`, keepKeyForSeconds: KEY_SECONDS },
      )
    }
  },
})
