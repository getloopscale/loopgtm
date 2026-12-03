export type EngineAnswer = { answer: string; citations: string[] }

export type BrandProfile = {
  /** The site's registrable domain, such as `getloopscale.com`. */
  siteDomain: string
  /** Names a reader would use for the product, matched as whole words, ignoring case. */
  brandTerms: string[]
  competitors: { name: string; domain: string }[]
}

export type AnswerAnalysis = {
  domainCited: boolean
  brandMentioned: boolean
  /** Competitors whose domain is among the citations. */
  competitorsCited: string[]
  /** Competitors named in the answer text. */
  competitorsMentioned: string[]
  /** Cited domains that are neither the site nor a known competitor. */
  otherDomains: string[]
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return url.toLowerCase()
  }
}

/** True when `host` is `domain` or one of its subdomains. */
const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const mentions = (text: string, term: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escape(term)}($|[^\\p{L}\\p{N}])`, 'iu').test(text)

export function analyzeAnswer(answer: EngineAnswer, brand: BrandProfile): AnswerAnalysis {
  const hosts = answer.citations.map(domainOf)
  const site = brand.siteDomain.replace(/^www\./, '')
  const competitorsCited = brand.competitors
    .filter((c) => hosts.some((h) => within(h, c.domain)))
    .map((c) => c.name)
  const otherDomains = [
    ...new Set(
      hosts.filter((h) => !within(h, site) && !brand.competitors.some((c) => within(h, c.domain))),
    ),
  ]
  return {
    domainCited: hosts.some((h) => within(h, site)),
    brandMentioned: brand.brandTerms.some((t) => mentions(answer.answer, t)),
    competitorsCited,
    competitorsMentioned: brand.competitors
      .filter((c) => mentions(answer.answer, c.name))
      .map((c) => c.name),
    otherDomains,
  }
}

/**
 * The competitors a competitors document names: the bold name opening each list item. A note in
 * brackets after the name, such as a domain, is dropped.
 */
export function competitorNames(markdown: string): string[] {
  const names: string[] = []
  for (const line of markdown.split('\n')) {
    const match = /^\s*[-*]\s+\*\*([^*]+)\*\*/.exec(line)
    if (!match) continue
    const name = match[1]!.replace(/\s*\([^)]*\)\s*$/, '').trim()
    if (name && !names.includes(name)) names.push(name)
  }
  return names
}
