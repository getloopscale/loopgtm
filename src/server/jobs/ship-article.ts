import { asc, eq } from 'drizzle-orm'
import { defineJob } from 'loopzero/server/jobs'
import { z } from 'zod'

import { getDb, type Database } from '../db'
import { drafts, projects, slackWorkspaces } from '../db/schema'
import { projectSiteRepo } from '../publishers/project-repo'
import { promotionBranches, shipArticle, SiteHoldsCodeError } from '../publishers/site-release'
import { leadBotName } from '../slack/cards'
import { postToOwner } from '../slack/owner'

/** Raised when a published blog card cannot be put on the live site at all. */
export class ShipArticleError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ShipArticleError'
  }
}

/**
 * Puts a published blog card on the live site, for a project on autopilot: merges the article's
 * pull request and promotes it to the branch the site deploys from, on the project's own
 * repository. When a branch on the way holds code the owner has not released, the article stops
 * there and the lead bot tells the owner in Slack.
 */
export async function shipPublishedArticle(db: Database, draftId: string) {
  const [card] = await db
    .select({
      channel: drafts.channel,
      title: drafts.title,
      externalUrl: drafts.externalUrl,
      projectId: drafts.projectId,
      autopilot: projects.autopilot,
    })
    .from(drafts)
    .innerJoin(projects, eq(projects.id, drafts.projectId))
    .where(eq(drafts.id, draftId))
  if (!card) throw new ShipArticleError(`Card ${draftId} no longer exists`)
  // Off autopilot, the owner merges the article's pull request.
  if (!card.autopilot || card.channel !== 'blog') return
  if (!card.externalUrl) {
    throw new ShipArticleError(`Blog card ${draftId} has no pull request address`)
  }
  const repo = await projectSiteRepo(db, card.projectId)
  if ('missing' in repo) throw new ShipArticleError(repo.missing)
  try {
    await shipArticle(repo, card.externalUrl, promotionBranches())
  } catch (error) {
    if (!(error instanceof SiteHoldsCodeError)) throw error
    const [workspace] = await db
      .select({ teamId: slackWorkspaces.teamId })
      .from(slackWorkspaces)
      .where(eq(slackWorkspaces.projectId, card.projectId))
      .orderBy(asc(slackWorkspaces.installedAt))
      .limit(1)
    if (!workspace) throw error
    const sender = await leadBotName(db, card.projectId)
    await postToOwner(workspace.teamId, {
      text: `*${sender}*: the article ${card.title ? `"${card.title}" ` : ''}is merged (${card.externalUrl}) but not online. ${error.from} holds code you have not released (${error.files.join(', ')}), so I did not promote it to ${error.to}. Release the site and the article goes online with it.`,
    })
  }
}

/** GitHub may need a moment before it can merge, so a failure is tried again. */
export default defineJob('ship-article', {
  input: z.object({ draftId: z.uuid() }),
  maxAttempts: 5,
  async handler({ input }) {
    await shipPublishedArticle(getDb(), input.draftId)
  },
})
