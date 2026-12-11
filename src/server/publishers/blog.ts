import { eq } from 'drizzle-orm'

import { getDb } from '../db'
import { articles } from '../db/schema'
import { blogCover } from '../images/cover'
import { readImage } from '../images/library'
import { PublishError, type Publisher } from '../queue/publish'
import { translateArticle } from '../writer/translate'
import { publishedVersions } from './article-versions'
import { GitHubAppError } from '../github/app'
import { openArticlePullRequest } from './github-blog'
import { projectSiteRepo } from './project-repo'

/**
 * Publishes a blog card as a pull request on the repository of the article's project. The English text is the card's,
 * so an edit made in the queue is what goes out, and an edit makes the Portuguese version translated
 * again from it (`publishedVersions`).
 */
export const blogPublisher: Publisher = async (card) => {
  const articleId = card.payload?.articleId
  if (typeof articleId !== 'string') {
    throw new PublishError('The card names no article', { created: false, retryable: false })
  }
  const db = getDb()
  const [article] = await db.select().from(articles).where(eq(articles.id, articleId))
  if (!article) {
    throw new PublishError(`Article ${articleId} does not exist`, {
      created: false,
      retryable: false,
    })
  }
  const repo = await projectSiteRepo(db, article.projectId).catch((error: unknown) => {
    throw new PublishError(
      `Could not reach the GitHub repository of article ${articleId}: ${error instanceof Error ? error.message : String(error)}`,
      { created: false, retryable: !(error instanceof GitHubAppError) || error.retryable },
    )
  })
  if ('missing' in repo) throw new PublishError(repo.missing, { created: false, retryable: false })
  if (!article.slug || !article.versions || !article.coverImageId) {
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
  const pt = article.versions['pt-br']
  if (!en || !pt) {
    throw new PublishError(`Article ${articleId} lacks its English or Portuguese version`, {
      created: false,
      retryable: false,
    })
  }
  const projectId = article.projectId
  const versions = await publishedVersions(card, { en, 'pt-br': pt }, (draft) =>
    translateArticle(draft, { projectId }),
  ).catch((error: unknown) => {
    throw new PublishError(
      `Could not translate the edited article ${articleId} into Portuguese: ${error instanceof Error ? error.message : String(error)}`,
      { created: false, retryable: true },
    )
  })
  return {
    externalUrl: await openArticlePullRequest(
      repo,
      {
        slug: article.slug,
        date: new Date().toISOString().slice(0, 10),
        versions,
        sources: article.sources,
        topics: article.topics,
      },
      await blogCover(new Uint8Array(cover.file)),
      figures,
    ),
  }
}
