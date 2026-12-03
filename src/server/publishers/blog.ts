import { eq } from 'drizzle-orm'

import { getDb } from '../db'
import { articles } from '../db/schema'
import { readImage } from '../images/library'
import { PublishError, type Publisher } from '../queue/publish'
import { openArticlePullRequest } from './github-blog'

const DEFAULT_REPO = 'getloopscale/website'
const DEFAULT_BASE = 'workspace'

/**
 * Publishes a blog card as a pull request on the site's repository. The English text is the card's,
 * so an edit made in the queue is what goes out; the other language comes from the article.
 */
export const blogPublisher: Publisher = async (card) => {
  const token = process.env.GITHUB_TOKEN
  if (!token) {
    throw new PublishError('Set GITHUB_TOKEN to publish blog articles (docs/ACCOUNTS.md)', {
      created: false,
      retryable: false,
    })
  }
  const [owner, name] = (process.env.BLOG_GITHUB_REPO ?? DEFAULT_REPO).split('/')
  const articleId = card.payload?.articleId
  if (typeof articleId !== 'string') {
    throw new PublishError('The card names no article', { created: false, retryable: false })
  }
  const db = getDb()
  const [article] = await db.select().from(articles).where(eq(articles.id, articleId))
  if (!article?.slug || !article.versions || !article.coverImageId) {
    throw new PublishError(`Article ${articleId} is not ready`, {
      created: false,
      retryable: false,
    })
  }
  const cover = await readImage(db, article.coverImageId)
  if (!cover)
    throw new PublishError('The cover image is gone', { created: false, retryable: false })
  const en = article.versions.en
  return {
    externalUrl: await openArticlePullRequest(
      { owner: owner!, name: name!, base: process.env.BLOG_GITHUB_BASE ?? DEFAULT_BASE, token },
      {
        slug: article.slug,
        date: new Date().toISOString().slice(0, 10),
        versions: {
          ...article.versions,
          ...(en ? { en: { ...en, title: card.title ?? en.title, body: card.body } } : {}),
        },
        sources: article.sources,
      },
      new Uint8Array(cover.file),
    ),
  }
}
