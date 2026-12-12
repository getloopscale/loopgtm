import { route } from 'loopzero/server/define'

import { BRAND_CHANNEL } from '../../shared/brand'
import { blogArticleUrls } from '../../shared/brave'
import { brandProposalViews } from '../brand/queue-view'
import { getDb } from '../db'
import { signedIn, visibleProjects } from '../panel/policy'
import { listQueue } from '../queue/store'

const DAY_MS = 24 * 3600 * 1000

/** The approval queue: every card waiting, failed or needing a check, and what was decided in a day. */
export const GET = route()
  .policy(signedIn)
  .handler(async ({ ctx }) => {
    const db = getDb()
    const rows = await listQueue(db, new Date(Date.now() - DAY_MS))
    const visible = await visibleProjects(ctx.subject)
    const shown = rows.filter((r) => !visible || visible.includes(r.draft.projectId))
    const brand = await brandProposalViews(
      db,
      shown.filter((r) => r.draft.channel === BRAND_CHANNEL).map((r) => r.draft.id),
    )
    return shown.map(({ draft, projectName, siteUrl, articleSlug }) => {
      const proposal = brand.get(draft.id)
      return {
        draft,
        projectName,
        ...(articleSlug ? { articleUrls: blogArticleUrls(siteUrl, articleSlug) } : {}),
        ...(proposal ? { brand: proposal } : {}),
      }
    })
  })
  .build()
