import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb } from '../db'
import { announceArticle, articlesToAnnounce } from '../slack/cards'
import { postToChannel } from '../slack/owner'
import { pageIsLive } from '../social/live'

/** Announces an article that went online in the publishing channel. */
export default defineJob('slack-article-live', {
  input: z.object({ draftId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input }) {
    const db = getDb()
    const article = (await articlesToAnnounce(db, pageIsLive)).find(
      (a) => a.draftId === input.draftId,
    )
    if (article) await announceArticle(db, article, postToChannel)
  },
})
