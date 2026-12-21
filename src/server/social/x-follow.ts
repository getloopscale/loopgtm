import { and, eq } from 'drizzle-orm'

import type { Database } from '../db'
import { drafts } from '../db/schema'

/**
 * The card a reply or a repost follows: an X post of the same project that is not skipped, so its
 * post will have an address once it goes out.
 */
export async function followedCard(
  db: Database,
  projectId: string,
  cardId: string,
  Failure: new (message: string) => Error,
): Promise<{ field: 'afterCard'; value: string; label: string }> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!uuid.test(cardId)) throw new Failure(`${cardId} is not a card id`)
  const [card] = await db
    .select({ channel: drafts.channel, status: drafts.status, agent: drafts.agent })
    .from(drafts)
    .where(and(eq(drafts.id, cardId), eq(drafts.projectId, projectId)))
  if (!card) throw new Failure(`The card ${cardId} is not in this project's queue`)
  if (card.channel !== 'x') {
    throw new Failure(
      `The card ${cardId} goes out on ${card.channel}, and only an X post can be followed`,
    )
  }
  if (card.status === 'skipped' || card.status === 'failed') {
    throw new Failure(`The card ${cardId} was ${card.status}, so it will publish no post`)
  }
  return {
    field: 'afterCard',
    value: cardId,
    label: `the X post of @${card.agent}'s card ${cardId}`,
  }
}
