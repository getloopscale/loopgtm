import { eq } from 'drizzle-orm'

import { getDb } from '../db'
import { articles } from '../db/schema'
import { blogCover } from '../images/cover'
import { readImage } from '../images/library'
import { PublishError, type Publisher } from '../queue/publish'
import { siteRepo } from './github'
import { openArticlePullRequest } from './github-blog'

/**
 * Publishes a blog card as a pull request on the site's repository. The English text is the card's,
 * so an edit made in the queue is what goes out; the other language comes from the article.
 */
export const blogPublisher: Publisher = async (card) => {
  const repo = siteRepo()
  if ('missing' in repo) throw new PublishError(repo.missing, { created: false, retryable: false })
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
  if (article.sources.length === 0) {
    throw new PublishError('The article cites no source, and the site refuses one without', {
      created: false,
      retryable: false,
    })
  }
  const cover = await readImage(db, article.coverImageId)
  if (!cover)
    throw new PublishError('The cover image is gone', { created: false, retryable: false })
  const figures: Uint8Array[] = []
  for (const id of article.figureImageIds) {
    const figure = await readImage(db, id)
    if (!figure) {
      throw new PublishError(`Figure image ${id} is gone`, { created: false, retryable: false })
    }
    figures.push(new Uint8Array(figure.file))
  }
  const en = article.versions.en
  return {
    externalUrl: await openArticlePullRequest(
      repo,
      {
        slug: article.slug,
        date: new Date().toISOString().slice(0, 10),
        versions: {
          ...article.versions,
          ...(en ? { en: { ...en, title: card.title ?? en.title, body: card.body } } : {}),
        },
        sources: article.sources,
      },
      await blogCover(new Uint8Array(cover.file)),
      figures,
    ),
  }
}
