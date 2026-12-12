import type { MeetingDocument } from '../../../shared/meetings'
import { MetricUnavailableError } from '../../analysis/catalog'
import type { CitationBench } from '../../analysis/citations'
import { DOCUMENT_KINDS, type DocumentKind } from '../../strategy/kinds'
import { packFacts, type PackEntry, type PackFact } from './facts'
import { rebuild, sourceName, type PackDeps, type PackOrigin, type PublishedItem } from './sources'

export type { PackDeps, PackEntry, PackFact, PackOrigin }

/**
 * The characters of one strategy document a meeting reads at most. Every prompt of the meeting
 * carries it, about 14 calls; 4000 characters is about 1000 tokens, enough for the plan's headings
 * and its "Plan:" lines, which come first.
 */
export const DOCUMENT_CHARS_MAX = 4000

/** Unmeasured published items a pack lists one by one; past it, one line counts the rest. */
export const UNMEASURED_LISTED = 10

/** The numbers every bot of a meeting reads, fixed before any model call. */
export type Pack = {
  entries: PackEntry[]
  facts: PackFact[]
  /** Sources that could not be read, with the reason the catalog gave. */
  missing: { source: string; reason: string }[]
  /** The strategy documents the agenda reads: context, never facts. */
  documents: MeetingDocument[]
}

export type PackOptions = {
  maxAgeDays?: Partial<Record<string, number>>
  /** The strategy documents to read as context. */
  documents?: readonly DocumentKind[]
  /** List the items published in this many days that have no metrics, under missing. */
  unmeasuredDays?: number
}

/** A document cut at the last paragraph that fits the cap, or at the cap. */
function cut(text: string): { text: string; cut: boolean } {
  if (text.length <= DOCUMENT_CHARS_MAX) return { text, cut: false }
  const head = text.slice(0, DOCUMENT_CHARS_MAX)
  const paragraph = head.lastIndexOf('\n\n')
  return {
    text: (paragraph > DOCUMENT_CHARS_MAX / 2 ? head.slice(0, paragraph) : head).trimEnd(),
    cut: true,
  }
}

async function readDocuments(kinds: readonly DocumentKind[], deps: PackDeps) {
  const documents: MeetingDocument[] = []
  const missing: Pack['missing'] = []
  for (const kind of kinds) {
    const stored = await deps.document(kind)
    const source = `${kind} document`
    if (!stored) {
      missing.push({ source, reason: `There is no ${kind} document yet.` })
    } else if (stored.state !== 'ready') {
      missing.push({
        source,
        reason: `The ${kind} document is ${stored.state}${stored.error ? `: ${stored.error}` : ''}.`,
      })
    } else {
      const title = DOCUMENT_KINDS.find((k) => k.kind === kind)?.title ?? kind
      documents.push({ kind, title, ...cut(stored.content) })
    }
  }
  return { documents, missing }
}

const NO_METRICS: Record<string, string> = {
  x: 'its X metrics were not read yet',
}

/** Published items with no measured impressions, each with why it has none. */
async function unmeasured(days: number, deps: PackDeps): Promise<Pack['missing']> {
  const [items, posts] = await Promise.all([deps.publishedItems(days), deps.metrics.posts()])
  const measured = new Set(posts.filter((p) => p.impressions !== null).map((p) => p.draftId))
  const left = items.filter((i: PublishedItem) => !measured.has(i.draftId))
  const listed = left.slice(0, UNMEASURED_LISTED).map((i) => ({
    source: 'unmeasured',
    reason: `${i.channel} "${i.body.replace(/\s+/g, ' ').slice(0, 60)}" published on ${i.publishedAt
      .toISOString()
      .slice(0, 10)}: ${NO_METRICS[i.channel] ?? `LoopGTM reads no metrics for ${i.channel}`}.`,
  }))
  const more = left.length - listed.length
  return more > 0
    ? [...listed, { source: 'unmeasured', reason: `${more} more published items have no metrics.` }]
    : listed
}

/**
 * Reads an agenda's sources in order. Each keeps the ref of its place (`q1` for the first), so a
 * missing one leaves a gap and the others keep the refs the agenda's domains name. A source that is
 * not there is recorded with its reason and the pack goes on; any other error fails it.
 */
export async function buildPack(
  sources: readonly PackOrigin[],
  deps: PackDeps,
  opts: PackOptions = {},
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
  const docs = await readDocuments(opts.documents ?? [], deps)
  missing.push(...docs.missing)
  if (opts.unmeasuredDays !== undefined)
    missing.push(...(await unmeasured(opts.unmeasuredDays, deps)))
  return { entries, facts, missing, documents: docs.documents }
}

/** The pack as a citation bench: a token finds its value in the pack's results. */
export function packBench(entries: readonly Pick<PackEntry, 'ref' | 'result'>[]): CitationBench {
  return { result: (ref) => entries.find((e) => e.ref === ref), charts: [] }
}
