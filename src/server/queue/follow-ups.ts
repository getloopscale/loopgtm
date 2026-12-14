/** A job a card starts once it is published, with the key that keeps it from running twice. */
export type FollowUp =
  | { name: 'ship-article'; input: { draftId: string }; key: string }
  | {
      name: 'x-article-summary' | 'linkedin-article-summary'
      input: { articleId: string }
      key: string
    }
  | { name: 'linkedin-first-comment'; input: { draftId: string }; key: string }

/**
 * What a published card leads to. A blog article goes to the live site (when its project is on
 * autopilot; the job checks) and gets its X and LinkedIn summaries, so the article goes on the site first and X
 * points to it (owner decisions, 2026-12-11). A LinkedIn post that carries a link gets it as its
 * first comment.
 */
export function followUps(
  card: { id: string; channel: string; payload?: Record<string, unknown> | null },
  state: string,
): FollowUp[] {
  if (state !== 'published') return []
  // The link of a LinkedIn post goes in its first comment, never in the body (owner rule).
  if (card.channel === 'linkedin' && typeof card.payload?.comment === 'string') {
    return [
      {
        name: 'linkedin-first-comment',
        input: { draftId: card.id },
        key: `linkedin-first-comment:${card.id}`,
      },
    ]
  }
  if (card.channel !== 'blog') return []
  const articleId = card.payload?.articleId
  if (typeof articleId !== 'string') return []
  return [
    { name: 'ship-article', input: { draftId: card.id }, key: `ship-article:${card.id}` },
    {
      name: 'x-article-summary',
      input: { articleId },
      key: `x-article-summary:${articleId}`,
    },
    {
      name: 'linkedin-article-summary',
      input: { articleId },
      key: `linkedin-article-summary:${articleId}`,
    },
  ]
}
