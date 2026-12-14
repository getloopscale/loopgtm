import { projectAnalytics } from '../analytics/project'
import { latestAudit } from '../audit/run'
import { getDb } from '../db'
import { geoHistory } from '../geo/store'
import { rankHistory } from '../ranks/store'
import { postsWithMetrics } from '../social/metrics'
import type { AnalysisSources } from './catalog'

/** Where the catalog reads one project's data in production: Postgres and the analytics APIs. */
export function projectSources(projectId: string): AnalysisSources {
  return {
    today: () => new Date().toISOString().slice(0, 10),
    analytics: (weeks) => projectAnalytics(projectId, weeks),
    ranks: () => rankHistory(getDb(), projectId),
    geo: () => geoHistory(getDb(), projectId),
    posts: async () =>
      (await postsWithMetrics(getDb(), projectId)).map((p) => ({
        draftId: p.draftId,
        channel: p.channel,
        body: p.body,
        url: p.url,
        publishedAt: p.publishedAt,
        impressions: p.impressions,
        engagements: p.engagements,
        followers: p.followers,
      })),
    audit: async () => {
      const audit = await latestAudit(getDb(), projectId)
      if (!audit) return null
      return { finishedAt: audit.run.finishedAt, findings: audit.findings }
    },
  }
}
