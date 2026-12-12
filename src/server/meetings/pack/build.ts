import { MetricUnavailableError } from '../../analysis/catalog'
import type { CitationBench } from '../../analysis/citations'
import { packFacts, type PackEntry, type PackFact } from './facts'
import { rebuild, sourceName, type PackDeps, type PackOrigin } from './sources'

export type { PackDeps, PackEntry, PackFact, PackOrigin }

/** The numbers every bot of a meeting reads, fixed before any model call. */
export type Pack = {
  entries: PackEntry[]
  facts: PackFact[]
  /** Sources that could not be read, with the reason the catalog gave. */
  missing: { source: string; reason: string }[]
}

/**
 * Reads an agenda's sources in order. Each keeps the ref of its place (`q1` for the first), so a
 * missing one leaves a gap and the others keep the refs the agenda's domains name. A source that is
 * not there is recorded with its reason and the pack goes on; any other error fails it.
 */
export async function buildPack(
  sources: readonly PackOrigin[],
  deps: PackDeps,
  opts: { maxAgeDays?: Partial<Record<string, number>> } = {},
): Promise<Pack> {
  const today = deps.today()
  const read = await Promise.all(
    sources.map(async (origin, i): Promise<PackEntry | { source: string; reason: string }> => {
      const ref = `q${i + 1}`
      try {
        return { ref, origin, result: await rebuild(origin, deps), readAt: new Date() }
      } catch (error) {
        if (error instanceof MetricUnavailableError) {
          return { source: sourceName(origin), reason: error.message }
        }
        throw error
      }
    }),
  )
  const entries: PackEntry[] = []
  const missing: Pack['missing'] = []
  for (const r of read) {
    if ('reason' in r) missing.push(r)
    else entries.push(r)
  }
  const facts = entries.flatMap((entry) =>
    packFacts(entry, { today, maxAgeDays: opts.maxAgeDays?.[sourceName(entry.origin)] }),
  )
  return { entries, facts, missing }
}

/** The pack as a citation bench: a token finds its value in the pack's results. */
export function packBench(entries: readonly Pick<PackEntry, 'ref' | 'result'>[]): CitationBench {
  return { result: (ref) => entries.find((e) => e.ref === ref), charts: [] }
}
