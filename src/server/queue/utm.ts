/**
 * UTM tags for the links a published post carries to the project's own site, so a sign up that
 * came from the post is counted under its channel (`utm_source` is what the waiting list keeps).
 * Links elsewhere, and links the owner already tagged, stay as written.
 */

const LINK = /https?:\/\/[^\s<>()[\]"']+/g
/** Punctuation that ends a sentence rather than the link. */
const TRAILING = /[.,;:!?]+$/

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '')

export function tagLinks(
  body: string,
  opts: { site: string; channel: string; cardId: string },
): string {
  const siteHost = bareHost(new URL(opts.site).hostname)
  return body.replace(LINK, (match) => {
    const tail = TRAILING.exec(match)?.[0] ?? ''
    const link = tail ? match.slice(0, -tail.length) : match
    let url: URL
    try {
      url = new URL(link)
    } catch {
      return match
    }
    if (bareHost(url.hostname) !== siteHost || url.searchParams.has('utm_source')) return match
    url.searchParams.append('utm_source', opts.channel)
    url.searchParams.append('utm_medium', 'social')
    url.searchParams.append('utm_campaign', 'loopgtm')
    url.searchParams.append('utm_content', opts.cardId)
    return `${url.toString()}${tail}`
  })
}
