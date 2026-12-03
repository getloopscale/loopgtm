/** Lighthouse scores of one page from the PageSpeed Insights API, each 0 to 100. */
export type PageSpeedResult = {
  performance: number | null
  accessibility: number | null
  bestPractices: number | null
  seo: number | null
  lcpMs: number | null
  cls: number | null
  tbtMs: number | null
}

export class PageSpeedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PageSpeedError'
  }
}

const ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed'
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'] as const

type Lighthouse = {
  categories?: Record<string, { score: number | null } | undefined>
  audits?: Record<string, { numericValue?: number } | undefined>
}

const score = (lh: Lighthouse, name: string) => {
  const s = lh.categories?.[name]?.score
  return typeof s === 'number' ? Math.round(s * 100) : null
}
const value = (lh: Lighthouse, name: string) => lh.audits?.[name]?.numericValue ?? null

/** Runs PageSpeed Insights on one page, on the mobile profile Google ranks with. */
export async function pageSpeed(
  pageUrl: string,
  opts: { key: string; fetch: (url: string) => Promise<Response>; strategy?: 'mobile' | 'desktop' },
): Promise<PageSpeedResult> {
  const url = new URL(ENDPOINT)
  url.searchParams.set('url', pageUrl)
  url.searchParams.set('strategy', opts.strategy ?? 'mobile')
  for (const c of CATEGORIES) url.searchParams.append('category', c)
  url.searchParams.set('key', opts.key)
  const res = await opts.fetch(url.href)
  const json = (await res.json().catch(() => ({}))) as {
    lighthouseResult?: Lighthouse
    error?: { code?: number; message?: string }
  }
  if (!res.ok || !json.lighthouseResult) {
    throw new PageSpeedError(
      `PageSpeed Insights answered ${json.error?.code ?? res.status}: ${json.error?.message ?? 'no Lighthouse result'}`,
    )
  }
  const lh = json.lighthouseResult
  const lcp = value(lh, 'largest-contentful-paint')
  const tbt = value(lh, 'total-blocking-time')
  return {
    performance: score(lh, 'performance'),
    accessibility: score(lh, 'accessibility'),
    bestPractices: score(lh, 'best-practices'),
    seo: score(lh, 'seo'),
    lcpMs: lcp === null ? null : Math.round(lcp),
    cls: value(lh, 'cumulative-layout-shift'),
    tbtMs: tbt === null ? null : Math.round(tbt),
  }
}
