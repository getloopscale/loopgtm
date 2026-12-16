/**
 * Brave Search's form that asks its crawler to read one address. Claude searches the web with Brave
 * (Anthropic lists Brave Search as its web search subprocessor), and Brave reads no sitemap and has
 * no webmaster console, so a new page reaches it through this form or by being linked from a page it
 * already read. The form is behind a captcha: a person sends it, never LoopGTM's server.
 */
export const BRAVE_SUBMIT_URL = 'https://search.brave.com/submit-url'

/**
 * Where the site serves a blog article in each language, following the blog contract of the site's
 * repository: `content/blog/en/<slug>.md` at `/blog/<slug>/` and `content/blog/pt-br/<slug>.md` at
 * `/pt-br/blog/<slug>/`. The blog lives at the root of the host, also for a product whose site is a
 * path under it, since the articles go to the one repository of the site.
 */
export function blogArticleUrls(siteUrl: string, slug: string): string[] {
  const site = new URL(siteUrl).origin
  return [`${site}/blog/${slug}/`, `${site}/pt-br/blog/${slug}/`]
}
