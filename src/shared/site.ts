/**
 * A project's site is an origin, or a path under a host it shares with other products
 * (`https://www.getloopscale.com/loopgtm/`). It is kept with one trailing slash, so a prefix test
 * never takes `/loopgtm-old` for `/loopgtm`.
 */
export function projectSite(url: string): string {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`A project site must be an http(s) URL, got ${parsed.protocol}`)
  }
  const path = parsed.pathname.endsWith('/') ? parsed.pathname : `${parsed.pathname}/`
  return `${parsed.origin}${path}`
}

/** The root of the site's host, where robots.txt and the sitemaps live. */
export function siteRoot(siteUrl: string): string {
  return `${new URL(siteUrl).origin}/`
}

const bareHost = (host: string) => host.toLowerCase().replace(/^www\./, '')

/** Whether a page belongs to the site: the same host, with or without www, under the site's path. */
export function inSite(siteUrl: string, url: string): boolean {
  let page: URL
  try {
    page = new URL(url)
  } catch {
    return false
  }
  const site = new URL(projectSite(siteUrl))
  if (bareHost(page.hostname) !== bareHost(site.hostname)) return false
  const path = page.pathname.endsWith('/') ? page.pathname : `${page.pathname}/`
  return path.startsWith(site.pathname)
}

/** The site as people read it: the host without www, and the path when there is one. */
export function siteLabel(siteUrl: string): string {
  const url = new URL(siteUrl)
  const path = url.pathname.replace(/\/+$/, '')
  return `${bareHost(url.hostname)}${path}`
}

/**
 * The name the address gives the product: the last segment of its path, or the first label of the
 * host (`getloopscale.com/loopgtm/` is loopgtm, `getloopscale.com` is getloopscale).
 */
export function siteName(siteUrl: string): string {
  const url = new URL(siteUrl)
  const segment = url.pathname.split('/').filter(Boolean).at(-1)
  return (segment ?? bareHost(url.hostname).split('.')[0]!).toLowerCase()
}
