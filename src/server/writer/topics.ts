import { z } from 'zod'

import { readFile, type GitHubRepo } from '../publishers/github'

/** Where the site keeps the topics its articles may carry. */
export const TOPICS_PATH = 'content/blog/topics.json'

/** The most topics one article carries; the site refuses more. */
export const MAX_ARTICLE_TOPICS = 3

/** One topic the site lists, with the English label the writer reads and its cover colour, if any. */
export type SiteTopic = { slug: string; label: string; color?: string }

/** A colour as the site writes it: `#` and six hex digits. */
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

/** Raised when the site's topics file is not JSON or breaks the shape the site validates. */
export class SiteTopicsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SiteTopicsError'
  }
}

const topicsFileSchema = z.object({
  topics: z.array(
    z.object({
      slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      en: z.string().min(1),
      'pt-br': z.string().min(1),
      color: z.string().regex(HEX_COLOR).optional(),
    }),
  ),
})

/**
 * The topics the site lists in `content/blog/topics.json`. A site without the file, or no site
 * repository at all, lists none, and then articles carry no topics.
 */
export async function siteTopics(repo: GitHubRepo | { missing: string }): Promise<SiteTopic[]> {
  if ('missing' in repo) return []
  const text = await readFile(repo, TOPICS_PATH)
  if (text === null) return []
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (error) {
    throw new SiteTopicsError(
      `${repo.owner}/${repo.name} ${TOPICS_PATH} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const parsed = topicsFileSchema.safeParse(json)
  if (!parsed.success) {
    throw new SiteTopicsError(
      `${repo.owner}/${repo.name} ${TOPICS_PATH} does not have the expected shape: ${z.prettifyError(parsed.error)}`,
    )
  }
  return parsed.data.topics.map((t) => ({
    slug: t.slug,
    label: t.en,
    ...(t.color ? { color: t.color } : {}),
  }))
}

/** The topics of one article: 1 to 3 different slugs, each one the site lists. */
export function articleTopicsSchema(topics: readonly SiteTopic[]) {
  return z
    .array(z.enum(topics.map((t) => t.slug)))
    .min(1)
    .max(MAX_ARTICLE_TOPICS)
    .refine((chosen) => new Set(chosen).size === chosen.length, {
      message: 'Each topic may appear only once',
    })
}
