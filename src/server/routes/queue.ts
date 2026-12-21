import { route } from 'loopzero/server/define'

import { BRAND_CHANNEL } from '../../shared/brand'
import { blogArticleUrls } from '../../shared/brave'
import { MEETING_CHANNEL } from '../../shared/meetings'
import { storyOf } from '../../shared/story'
import { brandProposalViews } from '../brand/queue-view'
import { getDb } from '../db'
import { meetingActionViews } from '../meetings/store'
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
    const of = (channel: string) =>
      shown.filter((r) => r.draft.channel === channel).map((r) => r.draft.id)
    const [brand, meeting] = await Promise.all([
      brandProposalViews(db, of(BRAND_CHANNEL)),
      meetingActionViews(db, of(MEETING_CHANNEL)),
    ])
    return shown.map(({ draft, projectName, siteUrl, articleSlug }) => {
      const proposal = brand.get(draft.id)
      const action = meeting.get(draft.id)
      const comment = draft.channel === 'linkedin' ? draft.payload?.comment : undefined
      const replyTo = draft.channel === 'x-reply' ? draft.payload?.replyTo : undefined
      const repostOf = draft.channel === 'x-repost' ? draft.payload?.repostOf : undefined
      const afterCard =
        draft.channel === 'x-reply' || draft.channel === 'x-repost'
          ? draft.payload?.afterCard
          : undefined
      const story = storyOf(draft.payload?.story)
      return {
        draft,
        projectName,
        ...(articleSlug ? { articleUrls: blogArticleUrls(siteUrl, articleSlug) } : {}),
        ...(proposal ? { brand: proposal } : {}),
        ...(action ? { meeting: action } : {}),
        ...(typeof comment === 'string' ? { firstComment: comment } : {}),
        ...(typeof replyTo === 'string' ? { replyTo } : {}),
        ...(typeof repostOf === 'string' ? { repostOf } : {}),
        ...(typeof afterCard === 'string' ? { afterCard } : {}),
        ...(story ? { story } : {}),
      }
    })
  })
  .build()
