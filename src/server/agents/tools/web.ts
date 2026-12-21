import {
  createFirecrawlCrawlTool,
  createFirecrawlScrapeTool,
  createWebSearchTool,
  resolveWebSearchAdapter,
} from 'loopzero-agents/tools'

/**
 * Pages one crawl may read. Firecrawl charges one credit per page and the key in production has no
 * credit limit of its own, so this is the ceiling a looping agent can spend per call. The SDK
 * allows up to 100; a site audit rarely needs more than this, and a bigger crawl can run twice.
 */
export const CRAWL_PAGE_LIMIT = 25

/**
 * The web tools the chat agent gets from its environment: `web_search` from whatever provider
 * `LOOPZERO_SEARCH` or the provider keys select, and Firecrawl page reading and crawling when
 * `FIRECRAWL_API_KEY` is set. A missing provider leaves its tools out, so the agent still runs in
 * development with no keys; production sets both (`ops/deploy/compose.yaml`).
 */
export function webTools(env: Record<string, string | undefined> = process.env) {
  const tools = []
  const search = resolveWebSearchAdapter(env)
  if (search.adapter) tools.push(createWebSearchTool({ search: search.adapter }))
  if (env.FIRECRAWL_API_KEY) {
    const apiKey = env.FIRECRAWL_API_KEY
    tools.push(createFirecrawlScrapeTool({ apiKey }))
    tools.push(createFirecrawlCrawlTool({ apiKey, defaultLimit: 10, maxLimit: CRAWL_PAGE_LIMIT }))
  }
  return tools
}
