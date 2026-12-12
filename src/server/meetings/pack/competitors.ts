import type { Column, MetricResult, Row, Stat } from '../../../shared/analysis'
import { MetricUnavailableError } from '../../analysis/catalog'

/** The project's competitors, as `geo_profiles` names them, and the AI answers read so far. */
export type CompetitorsSnapshot = {
  /** The site's own domain, the row the meeting can follow. */
  site: string
  competitors: readonly { name: string; domain: string }[]
  /** Every answer of every prompt, in any order. */
  answers: readonly {
    prompt: string
    engine: string
    askedAt: Date
    domainCited: boolean | null
    brandMentioned: boolean | null
    /** Competitor names whose domain the answer cited. */
    competitorsCited: readonly string[]
    /** Competitor names the answer's text named. */
    competitorsMentioned: readonly string[]
    error: string | null
  }[]
}

/**
 * Who the AI assistants cite and name: one row for the site, then one per competitor, counting the
 * latest answer of each prompt and assistant. The site's own counts are the figures `site.cited`
 * and `site.mentioned`, read again later to follow a target; the competitors' are rows.
 */
export function competitorsResult(snapshot: CompetitorsSnapshot): MetricResult {
  const latest = new Map<string, CompetitorsSnapshot['answers'][number]>()
  for (const a of [...snapshot.answers].sort((x, y) => y.askedAt.getTime() - x.askedAt.getTime())) {
    if (a.error) continue
    const key = `${a.prompt}\n${a.engine}`
    if (!latest.has(key)) latest.set(key, a)
  }
  const answers = [...latest.values()]
  if (answers.length === 0) {
    throw new MetricUnavailableError(
      'No assistant has answered the GEO prompts yet, so there is nothing to compare with the competitors.',
    )
  }
  const count = (test: (a: (typeof answers)[number]) => boolean) => answers.filter(test).length
  const site = {
    name: `${snapshot.site} (this site)`,
    cited: count((a) => a.domainCited === true),
    mentioned: count((a) => a.brandMentioned === true),
  }
  const rivals = snapshot.competitors
    .map((c) => ({
      name: c.name,
      cited: count((a) => a.competitorsCited.includes(c.name)),
      mentioned: count((a) => a.competitorsMentioned.includes(c.name)),
    }))
    .sort((a, b) => b.cited - a.cited || b.mentioned - a.mentioned)
  const rows: Row[] = [site, ...rivals]
  const columns: Column[] = [
    { key: 'name', label: 'who', role: 'dimension', unit: 'text' },
    { key: 'cited', label: 'latest AI answers citing it', role: 'measure', unit: 'count' },
    { key: 'mentioned', label: 'latest AI answers naming it', role: 'measure', unit: 'count' },
  ]
  const stats: Stat[] = [
    {
      key: 'site',
      column: 'cited',
      label: 'latest AI answers citing the site',
      value: site.cited,
      unit: 'count',
      signed: false,
    },
    {
      key: 'site',
      column: 'mentioned',
      label: 'latest AI answers naming the brand',
      value: site.mentioned,
      unit: 'count',
      signed: false,
    },
  ]
  const days = answers.map((a) => a.askedAt.toISOString().slice(0, 10)).sort()
  return {
    metric: 'competitors',
    title: 'The site and its competitors in AI answers',
    definition: `The latest answer of each tracked prompt and assistant (${answers.length} answers). Citing: the answer linked the domain. Naming: its text named the brand.`,
    source: 'GEO runs, with the competitors of the GEO profile',
    from: days[0]!,
    to: days[days.length - 1]!,
    columns,
    rows,
    stats,
    notes: [],
  }
}
