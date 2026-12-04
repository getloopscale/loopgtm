import type { ArticleDraft, ArticleLanguage } from '../writer/write-article'

/**
 * The versions a blog card publishes. The queue edits only the English text, so when the owner
 * changed its title or body, the Portuguese version is translated again from the edited English;
 * otherwise the article's own translation goes out unchanged.
 */
export async function publishedVersions(
  card: { title: string | null; body: string },
  versions: Record<ArticleLanguage, ArticleDraft>,
  translate: (draft: ArticleDraft) => Promise<ArticleDraft>,
): Promise<Record<ArticleLanguage, ArticleDraft>> {
  const en = { ...versions.en, title: card.title ?? versions.en.title, body: card.body }
  if (en.title === versions.en.title && en.body === versions.en.body) return versions
  return { ...versions, en, 'pt-br': await translate(en) }
}
