/**
 * The outreach agent's search (module 19 of docs/SPEC.md): creators on X and LinkedIn who reach the
 * project's personas, each kept with the search result it came from. Contact details are not looked
 * up here, and nothing is sent: a person writes every message.
 */
import { and, eq } from 'drizzle-orm'
import { resolveWebSearchAdapter } from 'loopzero-agents/tools'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { creators, documents } from '../db/schema'
import { runForResult } from '../models/run'
import { profileOf, type CreatorProfile } from './rules'

const RESULTS_PER_QUERY = 10
const MAX_PICKS = 10

type SearchResult = { title: string; url: string; snippet: string }
export type CreatorCandidate = CreatorProfile & {
  ref: string
  sourceUrl: string
  title: string
  snippet: string
}

type Deps = {
  queries?: (prompt: { system: string; message: string }) => Promise<string[]>
  search?: (query: string, count: number) => Promise<SearchResult[]>
  pick?: (
    prompt: { system: string; message: string },
    candidates: CreatorCandidate[],
  ) => Promise<{ ref: string; fit: string; name?: string }[]>
}

async function readyDocument(db: Database, projectId: string, kind: string) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, kind)))
  return row?.state === 'ready' ? row.content : null
}

export async function runFindCreators(
  projectId: string,
  { db, signal, extendLease }: TaskContext,
  deps: Deps = {},
): Promise<string> {
  const strategy = await readyDocument(db, projectId, 'marketing-strategy')
  if (!strategy) {
    throw new Error(
      'The marketing strategy, with its personas, is not written yet: run the strategy agent first',
    )
  }
  const search =
    deps.search ??
    (() => {
      const found = resolveWebSearchAdapter(process.env)
      if (!found.adapter) throw new Error(`Web search is off: ${found.offReason}`)
      return found.adapter
    })()
  const queries =
    deps.queries ??
    (async ({ system, message }) => {
      const run = await runForResult({
        name: 'creator-queries',
        ledger: { agent: 'influencers', projectId },
        system,
        message,
        schema: z.object({ queries: z.array(z.string().min(3).max(80)).min(1).max(4) }),
        signal,
      })
      return run.result.queries
    })
  const phrases = await queries({
    system:
      'You choose web search phrases that find people who post on X or LinkedIn about the topics the personas care about. Topics, never the brand. Finish by calling submit_result with "queries" (1 to 4 phrases).',
    message: strategy,
  })

  const known = new Set(
    (await db.select().from(creators).where(eq(creators.projectId, projectId))).map(
      (c) => `${c.platform}:${c.handle}`,
    ),
  )
  const found = new Map<string, CreatorCandidate>()
  for (const phrase of phrases) {
    for (const site of ['site:x.com', 'site:linkedin.com/in']) {
      await extendLease()
      for (const result of await search(`${site} ${phrase}`, RESULTS_PER_QUERY)) {
        const profile = profileOf(result.url)
        if (!profile) continue
        const key = `${profile.platform}:${profile.handle}`
        if (known.has(key) || found.has(key)) continue
        found.set(key, {
          ...profile,
          ref: `C${found.size + 1}`,
          sourceUrl: result.url,
          title: result.title,
          snippet: result.snippet,
        })
      }
    }
  }
  const candidates = [...found.values()]
  if (candidates.length === 0) return 'No new creator in the search results.'

  const system = [
    'You are the outreach agent of LoopGTM. From the candidates found by web search, keep the people whose posts reach the personas.',
    `Keep at most ${MAX_PICKS}. Judge only from the title and snippet given; never invent followers, reach or prices.`,
    'Leave out companies, news outlets and anyone the snippet does not show posting on the topic.',
    'Finish by calling submit_result with "creators": each has the candidate "ref", "fit" (which persona and why, one sentence) and "name" when the title shows it.',
  ].join('\n')
  const message = [
    '## Marketing strategy',
    strategy,
    '',
    '## Candidates',
    ...candidates.map((c) => `${c.ref} ${c.platform} @${c.handle}: ${c.title} | ${c.snippet}`),
  ].join('\n')
  const pick =
    deps.pick ??
    (async (prompt, list) => {
      const refs = new Set(list.map((c) => c.ref))
      const run = await runForResult({
        name: 'creator-pick',
        ledger: { agent: 'influencers', projectId },
        ...prompt,
        schema: z.object({
          creators: z
            .array(
              z.object({
                ref: z.string().refine((r) => refs.has(r), 'Use a ref from the candidates'),
                fit: z.string().min(10).max(300),
                name: z.string().max(120).optional(),
              }),
            )
            .max(MAX_PICKS),
        }),
        signal,
      })
      return run.result.creators
    })
  const picked = await pick({ system, message }, candidates)

  let added = 0
  for (const choice of picked) {
    const c = candidates.find((x) => x.ref === choice.ref)
    if (!c) continue
    const rows = await db
      .insert(creators)
      .values({
        projectId,
        platform: c.platform,
        handle: c.handle,
        name: choice.name ?? null,
        profileUrl: c.profileUrl,
        fit: choice.fit,
        sourceUrl: c.sourceUrl,
      })
      .onConflictDoNothing()
      .returning({ id: creators.id })
    added += rows.length
  }
  return `Found ${candidates.length} creators in the search results and added ${added} to the list.`
}
