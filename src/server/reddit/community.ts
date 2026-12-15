/**
 * The community agent (module 16): finds recent Reddit threads on the content
 * strategy's topics and drafts one reply per thread that is worth answering. Each reply respects the
 * subreddit's rules and ends with the author's tie to the product, added here and never left to the
 * model. Replies wait in the approval queue; nothing is posted from this agent.
 */
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'

import type { TaskContext } from '../automations/tasks'
import type { Database } from '../db'
import { documents, drafts, projects } from '../db/schema'
import { runForResult } from '../models/run'
import { retryOnNoResult } from '../models/settle'
import { addDraft } from '../queue/store'
import { languageName } from '../team/language'
import { withTeamRules } from '../team/rules'
import type { ProjectLanguage } from '../team/store'
import { redditClient, type RedditClient, type RedditThread } from './client'

/** Threads read per run, and replies drafted at most. */
const THREADS_PER_QUERY = 10
const MAX_CANDIDATES = 8
const MAX_REPLIES = 3

const DISCLOSURE: Record<ProjectLanguage, (brand: string) => string> = {
  en: (brand) => `Disclosure: I'm the founder of ${brand}.`,
  'pt-BR': (brand) => `Aviso: sou o fundador da ${brand}.`,
}

export function withDisclosure(
  reply: string,
  opts: { brand: string; language: ProjectLanguage },
): string {
  return `${reply.trim()}\n\n${DISCLOSURE[opts.language](opts.brand)}`
}

const PROMOTION = /self[- ]?promo|promot|advertis|\bspam\b|\bads?\b/i

export const forbidsPromotion = (rules: string[]) => rules.some((r) => PROMOTION.test(r))

/** What a drafted reply breaks, as messages the model can act on. Empty when it is fine. */
export function replyIssues(reply: string, opts: { site: string; rules: string[] }): string[] {
  const issues: string[] = []
  const host = new URL(opts.site).hostname
  const bare = host.replace(/^www\./, '')
  if (forbidsPromotion(opts.rules) && reply.toLowerCase().includes(bare)) {
    issues.push(`This subreddit forbids self promotion: remove the link to ${host}`)
  }
  if (/^(disclosure|aviso):/im.test(reply)) {
    issues.push('Leave out the disclosure line: it is added to every reply')
  }
  return issues
}

type Candidate = RedditThread & { rules: string[] }

type Deps = {
  client?: RedditClient
  /** Search phrases from the strategy. */
  queries?: (prompt: { system: string; message: string }) => Promise<string[]>
  /** One decision per candidate thread. */
  replies?: (
    prompt: { system: string; message: string },
    candidates: Candidate[],
  ) => Promise<{ threadId: string; reply: string; why: string }[]>
}

async function readyDocument(db: Database, projectId: string, kind: string) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.kind, kind)))
  return row?.state === 'ready' ? row.content : null
}

/** One run: new Reddit replies in the approval queue, and a sentence for the run list. */
export async function runCommunity(
  projectId: string,
  { db, signal, extendLease }: TaskContext,
  deps: Deps = {},
): Promise<string> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
  if (!project) throw new Error(`Project ${projectId} does not exist`)
  const strategy = await readyDocument(db, projectId, 'content-strategy')
  if (!strategy) {
    throw new Error('The content strategy is not written yet: run the strategy agent first')
  }
  const voice = await readyDocument(db, projectId, 'brand-voice')
  const language: ProjectLanguage = project.language === 'pt-BR' ? 'pt-BR' : 'en'
  const client = deps.client ?? redditClient()

  const queries =
    deps.queries ??
    (async ({ system, message }) => {
      const run = await retryOnNoResult(
        () =>
          runForResult({
            name: 'reddit-queries',
            ledger: { agent: 'reddit', projectId },
            system,
            message,
            schema: z.object({ queries: z.array(z.string().min(3).max(80)).min(1).max(4) }),
            signal,
          }),
        { signal },
      )
      return run.result.queries
    })
  const phrases = await queries({
    system:
      'You choose Reddit search phrases: the words a buyer of this product would use when asking for help, never the brand name. Finish by calling submit_result with "queries" (1 to 4 phrases).',
    message: strategy,
  })

  const seen = new Set(
    (
      await db
        .select({ payload: drafts.payload })
        .from(drafts)
        .where(and(eq(drafts.projectId, projectId), eq(drafts.channel, 'reddit')))
    ).map((d) => (d.payload as { threadId?: string } | null)?.threadId),
  )
  const threads = new Map<string, RedditThread>()
  for (const phrase of phrases) {
    await extendLease()
    for (const t of await client.search(phrase, THREADS_PER_QUERY)) {
      if (t.open && !seen.has(t.id)) threads.set(t.id, t)
    }
  }
  const picked = [...threads.values()].slice(0, MAX_CANDIDATES)
  if (picked.length === 0) return 'No new open Reddit thread on the strategy topics this week.'
  // A subreddit whose rules could not be read is left out: answering it as if it had no rules would
  // let a link through where self promotion is forbidden.
  const rulesBySub = new Map<string, string[]>()
  const unread: { subreddit: string; reason: string }[] = []
  for (const sub of new Set(picked.map((t) => t.subreddit))) {
    try {
      rulesBySub.set(sub, await client.rules(sub))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      console.error(
        JSON.stringify({ level: 'error', msg: 'reddit.rules', projectId, subreddit: sub, reason }),
      )
      unread.push({ subreddit: sub, reason })
    }
  }
  const candidates: Candidate[] = picked.flatMap((t) => {
    const rules = rulesBySub.get(t.subreddit)
    return rules ? [{ ...t, rules }] : []
  })
  if (candidates.length === 0) {
    throw new Error(
      `No Reddit thread can be answered: ${unread.map((u) => `the rules of r/${u.subreddit} could not be read (${u.reason})`).join('; ')}`,
    )
  }

  const system = [
    `You are the community agent of LoopGTM, replying on Reddit as the founder of ${project.name}.`,
    `Pick at most ${MAX_REPLIES} threads where an honest, useful answer helps the asker, and write the reply in ${languageName(language)}, or in the thread's language when it differs.`,
    'Rules:',
    '- Answer the question first. Mention the product only when it truly answers it, and say what it does plainly.',
    '- Follow every rule of the subreddit; where self promotion is forbidden, do not link the site.',
    '- State only what the strategy says about the product. Never invent a number, a customer or a result.',
    '- Do not add a disclosure line; it is added to every reply.',
    '- No em dashes. Plain words.',
    'Finish by calling submit_result with "replies": for each chosen thread, its "threadId", the "reply" and "why" it is worth answering.',
  ].join('\n')
  const message = [
    '## Content strategy',
    strategy,
    '',
    '## Brand voice',
    voice ?? 'Not written yet: use plain, direct words.',
    '',
    '## Threads',
    ...candidates.map((c) =>
      [
        `### ${c.id} in r/${c.subreddit}: ${c.title}`,
        c.text.slice(0, 1500),
        `Rules of r/${c.subreddit}:`,
        ...(c.rules.length ? c.rules.map((r) => `- ${r}`) : ['- none published']),
      ].join('\n'),
    ),
  ].join('\n')

  const replies =
    deps.replies ??
    (async (prompt, list) => {
      const ids = new Map(list.map((c) => [c.id, c]))
      const schema = z
        .object({
          replies: z
            .array(
              z.object({
                threadId: z.string(),
                reply: z.string().min(20).max(4000),
                why: z.string(),
              }),
            )
            .max(MAX_REPLIES),
        })
        .superRefine((value, ctx) => {
          value.replies.forEach((r, i) => {
            const thread = ids.get(r.threadId)
            if (!thread) {
              ctx.addIssue({
                code: 'custom',
                path: ['replies', i, 'threadId'],
                message: 'Unknown thread id',
              })
              return
            }
            for (const issue of replyIssues(r.reply, {
              site: project.siteUrl,
              rules: thread.rules,
            })) {
              ctx.addIssue({ code: 'custom', path: ['replies', i, 'reply'], message: issue })
            }
          })
        })
      const run = await retryOnNoResult(
        () =>
          runForResult({
            name: 'reddit-replies',
            ledger: { agent: 'reddit', projectId },
            ...prompt,
            schema,
            signal,
            maxIterations: 8,
          }),
        { signal },
      )
      return run.result.replies
    })
  const chosen = await replies(
    { system: await withTeamRules(db, projectId, system), message },
    candidates,
  )

  let queued = 0
  for (const r of chosen) {
    const thread = candidates.find((c) => c.id === r.threadId)
    if (!thread) continue
    const issues = replyIssues(r.reply, { site: project.siteUrl, rules: thread.rules })
    if (issues.length)
      throw new Error(`A reply for ${thread.url} breaks a rule: ${issues.join('; ')}`)
    await addDraft(db, {
      projectId,
      agent: 'reddit',
      channel: 'reddit',
      title: `r/${thread.subreddit}: ${thread.title}`.slice(0, 300),
      body: withDisclosure(r.reply, { brand: project.name, language }),
      rationale: r.why,
      payload: {
        threadId: thread.id,
        threadUrl: thread.url,
        subreddit: thread.subreddit,
        rules: thread.rules,
      },
    })
    queued++
  }
  const read = `Read ${candidates.length} Reddit ${candidates.length === 1 ? 'thread' : 'threads'} and queued ${queued} ${queued === 1 ? 'reply' : 'replies'} for approval.`
  if (unread.length === 0) return read
  return `${read} Left out ${unread.map((u) => `r/${u.subreddit}: its rules could not be read (${u.reason})`).join('; ')}.`
}
