import { runAudit } from '../audit/run'
import { runGeo } from '../geo/store'
import { runNews } from '../news/store'
import { runReleasePosts } from '../github/releases'
import { runFindCreators } from '../influencers/find'
import { runCommunity } from '../reddit/community'
import { runSocialDrafts } from '../social/drafts'
import { queueVideoVersions, runMakeVideo } from '../video/make'
import { runNextArticle } from '../writer/run'
import { runCrawl, runWriteDocuments, type AgentTask } from './tasks'

/** The channel of an agent whose work is not a post: it reads, writes documents or stores data. */
export const NO_CHANNEL = 'none'

export type AgentSpec = {
  /** Shown in the interface. */
  label: string
  /** Where its drafts go; empty for an agent that publishes nothing. */
  channels: readonly string[]
  /** The task an automation runs. */
  run: AgentTask
}

/** Every agent an automation can run. Each module that adds an agent adds it here. */
export const AGENTS: Record<string, AgentSpec> = {
  crawler: { label: 'Site crawl', channels: [], run: runCrawl },
  strategy: { label: 'Strategy documents', channels: [], run: runWriteDocuments },
  'seo-audit': { label: 'SEO audit and speed', channels: [], run: runAudit },
  geo: { label: 'GEO tracking', channels: [], run: (id, ctx) => runGeo(id, ctx) },
  news: { label: 'News on your topics', channels: [], run: (id, ctx) => runNews(id, ctx) },
  writer: { label: 'Blog writer', channels: ['blog'], run: runNextArticle },
  x: { label: 'X posts', channels: ['x'], run: (id, ctx) => runSocialDrafts(id, 'x', ctx) },
  linkedin: {
    label: 'LinkedIn posts',
    channels: ['linkedin'],
    run: (id, ctx) => runSocialDrafts(id, 'linkedin', ctx),
  },
  releases: {
    label: 'Release posts',
    // Writes for X and LinkedIn in one run, one post each per release; not one channel's agent.
    channels: [],
    run: (id, ctx) => runReleasePosts(id, ctx),
  },
  influencers: { label: 'Creator list', channels: [], run: (id, ctx) => runFindCreators(id, ctx) },
  reddit: {
    label: 'Reddit replies',
    channels: ['reddit'],
    run: (id, ctx) => runCommunity(id, ctx),
  },
  video: {
    label: 'Short video',
    channels: [],
    run: async (id, ctx) => {
      const made = await queueVideoVersions(ctx.db, { projectId: id }, async () => {})
      const results = []
      for (const video of made)
        results.push(`${video.language}: ${await runMakeVideo(video.id, ctx)}`)
      return results.join('\n')
    },
  },
}

/** Why this agent and channel cannot be automated, or null. */
export function checkAgentChannel(agent: string, channel: string): string | null {
  const spec = AGENTS[agent]
  if (!spec) return `There is no agent called "${agent}"`
  if (channel === NO_CHANNEL ? spec.channels.length > 0 : !spec.channels.includes(channel)) {
    return `The ${agent} agent does not post to "${channel}"`
  }
  return null
}
