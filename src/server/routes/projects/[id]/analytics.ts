import { eq } from 'drizzle-orm'
import { route } from 'loopzero/server/define'
import { z } from 'zod'

import { cloudflareConfig, fetchSignups, fetchVisits } from '../../../analytics/cloudflare'
import { publishedByWeek } from '../../../analytics/published'
import { analyticsReport } from '../../../analytics/report'
import { getDb } from '../../../db'
import { projects } from '../../../db/schema'
import { searchConsoleState } from '../../../google/search-console'
import { ownerOnly } from '../../../panel/policy'

/** Visits, sign ups by source and what was published, per week (module 20). */
export const GET = route()
  .policy(ownerOnly)
  .params(z.object({ id: z.uuid() }))
  .query(z.object({ weeks: z.coerce.number().int().min(1).max(52).default(8) }))
  .handler(async ({ params, query }) => {
    const cloudflare = cloudflareConfig()
    return analyticsReport({
      weeks: query.weeks,
      today: new Date().toISOString().slice(0, 10),
      cloudflare,
      visits: ({ from, to }) => {
        if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
        return fetchVisits({ ...cloudflare.config, from, to })
      },
      signups: ({ from }) => {
        if (!('config' in cloudflare)) throw new Error('Cloudflare is not configured')
        return fetchSignups({ ...cloudflare.config, from })
      },
      published: (from) => publishedByWeek(getDb(), params.id, from),
      searchConsole: async ({ from, to }) => {
        const [project] = await getDb()
          .select({ siteUrl: projects.siteUrl })
          .from(projects)
          .where(eq(projects.id, params.id))
        if (!project) return { state: 'no_property' }
        return searchConsoleState({ siteUrl: project.siteUrl, from, to })
      },
    })
  })
  .build()
