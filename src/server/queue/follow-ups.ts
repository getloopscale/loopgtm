/** A job an approved card starts once it is published. */
export type FollowUp = { name: 'x-article-summary'; input: { articleId: string } }

/**
 * What a published card leads to. A blog article gets its X summary, so the article goes on the
 * site first and X points to it (owner decision, 2026-12-11).
 */
export function followUps(
  card: { channel: string; payload?: Record<string, unknown> | null },
  state: string,
): FollowUp[] {
  if (state !== 'published' || card.channel !== 'blog') return []
  const articleId = card.payload?.articleId
  return typeof articleId === 'string' ? [{ name: 'x-article-summary', input: { articleId } }] : []
}
